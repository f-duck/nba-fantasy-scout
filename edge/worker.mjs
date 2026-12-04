const FRONTEND = 'https://f-duck.github.io';
const SORARE = 'https://api.sorare.com/graphql';
const NBA_INJURIES = 'https://www.nba.com/players/injury-report';
const routes = {
  gallery: `query($slug:String!,$cursor:String) {
    user(slug:$slug) {
      slug cards(sport:NBA,first:30,after:$cursor) {
        nodes { slug ... on NBACard {
          rarityTyped gameplayTierStars cardEditionName power anyPositions inSeasonEligible
          basketballPlayer { slug displayName nextDailyFixtureProjectedScore nextClassicFixtureProjectedScore nextGame { date } rawPlayerGameScores(last:5) }
        } }
        pageInfo { hasNextPage endCursor }
      }
    }
  }`,
  competitions: `query { so5 {
    so5Competitions(sport:NBA) { slug displayName }
    futureLeaderboardsPaginated(first:25) {
      nodes { slug displayName gameWeek startDate endDate cutOffDate }
    }
  } }`,
  rules: `query($slug:String!) { so5 { so5Leaderboard(slug:$slug) {
    slug format { title } displayName gameWeek startDate endDate cutOffDate
    displayedRules { rarities lockType sport sumOfAverageScores noClassicCommon appearances { positions sub } }
  } } }`,
};

function response(data, status = 200) {
  return Response.json(data, {status, headers: {
    'access-control-allow-origin': FRONTEND,
    'x-content-type-options': 'nosniff',
    'cache-control': status === 200 ? 'public, max-age=300' : 'no-store',
  }});
}

export async function handle(request, context, fetcher = fetch, cache = globalThis.caches?.default) {
  const url = new URL(request.url);
  const route = url.pathname.slice(1);
  if (request.method !== 'GET') return response({error:'Méthode refusée'}, 405);
  if (route === 'health') return response({service:'NBA Fantasy Scout', version:1});
  if (!Object.hasOwn(routes, route) && route !== 'injury-source') return response({error:'Route inconnue'}, 404);
  const slug = url.searchParams.get('slug');
  const cursor = url.searchParams.get('cursor') ?? null;
  if (['gallery','rules'].includes(route) && !/^[a-z0-9][a-z0-9_-]{0,130}$/.test(slug ?? '')) {
    return response({error:'Identifiant invalide'}, 400);
  }
  if (cursor && (route !== 'gallery' || !/^[a-zA-Z0-9_+/=-]{1,256}$/.test(cursor))) {
    return response({error:'Curseur invalide'}, 400);
  }
  const key = new URL(url.origin + '/' + route);
  if (slug && ['gallery','rules'].includes(route)) key.searchParams.set('slug', slug);
  if (cursor) key.searchParams.set('cursor', cursor);
  const cached = await cache?.match(key);
  if (cached) return cached;
  try {
    let data;
    if (route === 'injury-source') {
      const upstream = await fetcher(NBA_INJURIES, {signal:AbortSignal.timeout(8000)});
      if (!upstream.ok) return response({error:'Rapport officiel inaccessible'}, 502);
      const page = await upstream.text();
      const entries = [...new Set(page.match(/https:\/\/ak-static\.cms\.nba\.com\/referee\/injury\/Injury-Report_[\w.-]+\.pdf/gi) ?? [])];
      entries.sort();
      data = {url:entries.at(-1) ?? NBA_INJURIES, officialPDF:entries.length > 0};
    } else {
      const variables = route === 'gallery' ? {slug,cursor} : route === 'rules' ? {slug} : {};
      const upstream = await fetcher(SORARE, {
        method:'POST', headers:{'content-type':'application/json','accept':'application/json','user-agent':'NBA-Fantasy-Scout/1.0'},
        body:JSON.stringify({query:routes[route],variables}),
        redirect:'manual', signal:AbortSignal.timeout(12000),
      });
      if (upstream.status === 429) return response({error:'Limite de débit Sorare. Réessayez plus tard.'},429);
      if (!upstream.ok) return response({error:'Réponse HTTP Sorare indisponible', upstreamStatus:upstream.status},502);
      const payload = await upstream.json();
      if (!upstream.ok || payload.errors?.length || !payload.data) {
        const code = payload.errors?.[0]?.extensions?.code;
        return response({error:'Données Sorare indisponibles pour cette requête', upstreamCode:typeof code==='string'?code:undefined}, 502);
      }
      data = payload.data;
    }
    const result = response({data, retrievedAt:new Date().toISOString()});
    if (cache && context) context.waitUntil(cache.put(key, result.clone()));
    return result;
  } catch (error) {
    const category=error instanceof SyntaxError?'JSON':error?.name==='TimeoutError'?'TIMEOUT':'TRANSPORT';
    console.error(JSON.stringify({route,category}));
    return response({error:'Source temporairement inaccessible',category}, 502);
  }
}

export default { fetch(request, _env, context) { return handle(request, context); } };
