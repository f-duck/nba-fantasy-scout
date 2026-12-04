const FRONTEND = 'https://f-duck.github.io';
const SORARE = 'https://api.sorare.com/graphql';
const NBA_INJURIES = 'https://www.nba.com/players/injury-report';
const NBA_PDF_ROOT = 'https://ak-static.cms.nba.com/referee/injury/';
const REPORT = /^Injury-Report_(\d{4}-\d{2}-\d{2})_(\d{1,2})_(\d{2})(AM|PM)\.pdf$/i;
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
  player: `query($name:String!) { searchPlayers(query:$name,pageSize:8) {
    commonPlayerHits { anyPlayer { ... on NBAPlayer {
      slug displayName nextClassicFixtureProjectedScore nextDailyFixtureProjectedScore
      gameplayTierStars(gameMode:SET) nextGame { date } rawPlayerGameScores(last:5)
    } } }
  } }`,
};

function response(data, status = 200) {
  return Response.json(data, {status, headers: {
    'access-control-allow-origin': FRONTEND,
    'x-content-type-options': 'nosniff',
    'cache-control': status === 200 ? 'public, max-age=300' : 'no-store',
  }});
}

export function reportDate(filename) {
  const found=REPORT.exec(filename);
  if(!found || +found[2]<1 || +found[2]>12 || +found[3]>59) return null;
  const [,day,hour,minute,half]=found;
  const h=String(+hour%12+(half.toUpperCase()==='PM'?12:0)).padStart(2,'0');
  const local=`${day}T${h}:${minute}`;
  const et=new Intl.DateTimeFormat('sv-SE',{
    timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23',
  });
  const matches=['-04:00','-05:00'].map(offset=>new Date(local+offset)).filter(d=>
    Number.isFinite(+d)&&et.format(d).replace(' ','T')===local);
  return matches.length===1 ? matches[0].toISOString() : null;
}

export async function handle(request, context, fetcher = fetch, cache = globalThis.caches?.default) {
  const url = new URL(request.url);
  const route = url.pathname.slice(1);
  if (request.method !== 'GET') return response({error:'Méthode refusée'}, 405);
  if (route === 'health') return response({service:'NBA Fantasy Scout', version:1});
  if (!Object.hasOwn(routes, route) && !['injury-source','injury-pdf'].includes(route)) return response({error:'Route inconnue'}, 404);
  const slug = url.searchParams.get('slug');
  const name = url.searchParams.get('name');
  const cursor = url.searchParams.get('cursor') ?? null;
  const filename = url.searchParams.get('report');
  if (['gallery','rules'].includes(route) && !/^[a-z0-9][a-z0-9_-]{0,130}$/.test(slug ?? '')) {
    return response({error:'Identifiant invalide'}, 400);
  }
  if (cursor && (route !== 'gallery' || !/^[a-zA-Z0-9_+/=-]{1,256}$/.test(cursor))) {
    return response({error:'Curseur invalide'}, 400);
  }
  if (route==='injury-pdf' && (!filename || !reportDate(filename))) return response({error:'Nom de rapport invalide'},400);
  if(route==='player' && (!name||!/^[\p{L}\p{M} .’'-]{2,80}$/u.test(name))) return response({error:'Nom invalide'},400);
  const key = new URL(url.origin + '/' + route);
  if (slug && ['gallery','rules'].includes(route)) key.searchParams.set('slug', slug);
  if (cursor) key.searchParams.set('cursor', cursor);
  if (route==='injury-pdf') key.searchParams.set('report',filename);
  if (route==='player') key.searchParams.set('name',name);
  const cached = await cache?.match(key);
  if (cached) return cached;
  try {
    let data;
    if(route==='injury-pdf') {
      const official=await fetcher(NBA_PDF_ROOT+filename,{signal:AbortSignal.timeout(8000),redirect:'manual'});
      if(!official.ok || !official.headers.get('content-type')?.includes('application/pdf')) return response({error:'PDF officiel indisponible'},502);
      const pdf=new Response(official.body,{headers:{'content-type':'application/pdf','cache-control':'public, max-age=86400',
        'access-control-allow-origin':FRONTEND,'x-content-type-options':'nosniff'}});
      if(cache&&context) context.waitUntil(cache.put(key,pdf.clone()));
      return pdf;
    } else if (route === 'injury-source') {
      const upstream = await fetcher(NBA_INJURIES, {signal:AbortSignal.timeout(8000)});
      if (!upstream.ok) return response({error:'Rapport officiel inaccessible'}, 502);
      const page = await upstream.text();
      const entries = [...new Set(page.match(/https:\/\/ak-static\.cms\.nba\.com\/referee\/injury\/Injury-Report_[\w.-]+\.pdf/gi) ?? [])]
        .map(url=>({url,filename:url.split('/').at(-1)})).map(entry=>({...entry,publishedAt:reportDate(entry.filename)}))
        .filter(entry=>entry.publishedAt && Date.parse(entry.publishedAt)<=Date.now()+5*60000)
        .sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt));
      data = entries[0] ?? {url:NBA_INJURIES};
    } else {
      const variables = route === 'gallery' ? {slug,cursor} : route === 'rules' ? {slug} : route==='player'?{name}:{};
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
