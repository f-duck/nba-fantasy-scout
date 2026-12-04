import { dayInNBA, keyName, parseBox, parseGame, teamCode } from './engines.mjs';
import { officialReport } from './official-injuries.mjs';

export const DEFAULT_PROFILE=Object.freeze({
  league:'1411794876525207552',
  manager:'Yanby',
  sorare:'fduck',
});

export function resolveProfile(stored={}) {
  const {league,manager,sorare}=stored??{};
  const hasSleeper=typeof league==='string' && /^\d{10,25}$/.test(league) && typeof manager==='string' && manager.trim();
  return {
    league:hasSleeper?league:DEFAULT_PROFILE.league,
    manager:hasSleeper?manager.trim():DEFAULT_PROFILE.manager,
    sorare:typeof sorare==='string' && /^[a-z0-9][a-z0-9_-]{0,130}$/i.test(sorare)?sorare.toLowerCase():DEFAULT_PROFILE.sorare,
  };
}

export const SOURCE = {
  sleeper:'https://api.sleeper.app/v1',
  espn:'https://site.api.espn.com/apis/site/v2/sports/basketball/nba',
  standings:'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings',
  injuries:'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries',
  officialInjuries:'https://www.nba.com/players/injury-report',
  edge:'https://nba-fantasy-scout-api.yann-negre.workers.dev',
};
const DAY=864e5;
const memory=new Map();
let database;
function db() {
  database??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('nba-fantasy-scout',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('records');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  return database;
}
async function transact(action,mode='readonly') {
  const instance=await db();
  return new Promise((resolve,reject)=>{
    const tx=instance.transaction('records',mode);
    const request=action(tx.objectStore('records'));
    tx.oncomplete=()=>resolve(request?.result);
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error);
  });
}
export async function saved(key) {
  if (memory.has(key)) return memory.get(key);
  try {return await transact(s=>s.get(key));} catch {return undefined;}
}
export async function save(key,value) {
  memory.set(key,value);
  try {await transact(s=>s.put(value,key),'readwrite');} catch { /* cache in this session */ }
}
export async function clearCache() {
  memory.clear();
  try {await transact(s=>s.clear(),'readwrite');} catch { /* no persistent storage */ }
}

export async function json(url) {
  const response=await fetch(url,{headers:{accept:'application/json'},cache:'no-store',
    signal:AbortSignal.timeout(16000),credentials:'omit'});
  const body=await response.json().catch(()=>null);
  if (!response.ok || body==null) throw new Error(body?.error || `Source indisponible (HTTP ${response.status})`);
  return body;
}
const edge=async(path,params)=> {
  const search=new URLSearchParams(Object.entries(params??{}).filter(([,v])=>v!=null));
  const payload=await json(`${SOURCE.edge}/${path}?${search}`);
  if (!payload.data) throw new Error('Données indisponibles');
  return payload;
};

export async function inputs(profile) {
  const leagueBase=`${SOURCE.sleeper}/league/${profile.league}`;
  const [league,rosters,users]=await Promise.all([json(leagueBase),json(leagueBase+'/rosters'),json(leagueBase+'/users')]);
  if (!Array.isArray(users)||!Array.isArray(rosters)||league.sport!=='nba'||!Object.keys(league.scoring_settings??{}).length) {
    throw new Error('Ligue NBA ou scoring introuvable');
  }
  const manager=users.find(u=>keyName(u.display_name)===keyName(profile.manager));
  const mine=rosters.find(r=>r.owner_id===manager?.user_id);
  if (!mine) throw new Error('Manager introuvable dans cette ligue');
  const period=Number(league.settings?.leg);
  const matchups=period>=1?await json(leagueBase+'/matchups/'+period):[];
  if (!Array.isArray(matchups)) throw new Error('Matchups indisponibles');
  const current=matchups.find(m=>m.roster_id===mine.roster_id);
  const opponent=current?.matchup_id!=null ? matchups.find(m=>m.matchup_id===current.matchup_id&&m!==current) : null;
  const rosterSummary=rosters.map(r=>{
    const user=users.find(u=>u.user_id===r.owner_id);
    return {id:r.roster_id, name:user?.metadata?.team_name || user?.display_name || `Équipe ${r.roster_id}`,
      players:r.players??[],starters:r.starters??[],reserve:r.reserve??[]};
  });
  return {name:league.name, period, season:league.season, scoring:league.scoring_settings, slots:league.roster_positions,
    myId:mine.roster_id, current, opponent, rosters:rosterSummary, retrievedAt:new Date().toISOString()};
}

export async function catalog(force=false) {
  const key='catalog';
  const previous=await saved(key);
  if (previous && !force && Date.now()-Date.parse(previous.retrievedAt)<DAY) return previous;
  const response=await json(`${SOURCE.sleeper}/players/nba`);
  const players=Object.entries(response).filter(([,p])=>p?.full_name).map(([id,p])=>({
    id, full_name:p.full_name, team:teamCode(p.team), fantasy_positions:p.fantasy_positions, position:p.position,
    active:p.active===true || p.status==='ACT', injury:p.injury_status??null, injuryNotes:p.injury_notes??null,
    espn:p.espn_id??null, changedAt:p.team_changed_at??null,
  }));
  if (players.length<300) throw new Error('Catalogue Sleeper incomplet');
  const value={players,retrievedAt:new Date().toISOString()};
  await save(key,value);
  return value;
}

export const mergeGames = (...lists) => [...new Map(lists.flat().map(game=>[game.id,game])).values()]
  .sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
export async function datesAround(now=Date.now(),days=8) {
  const dates=[...new Set(Array.from({length:days+1},(_,i)=>dayInNBA(now+(i-1)*DAY).replaceAll('-','')))];
  const results=await Promise.allSettled(dates.map(date=>json(`${SOURCE.espn}/scoreboard?dates=${date}`)));
  const games=[];const missing=[];
  results.forEach((result,i)=>{
    if(result.status==='fulfilled' && Array.isArray(result.value.events)) games.push(...result.value.events.map(parseGame).filter(Boolean));
    else missing.push(dates[i]);
  });
  if (missing.length===dates.length) throw new Error('Calendrier inaccessible');
  return {games:mergeGames(games),missing,retrievedAt:new Date().toISOString()};
}

export async function nbaContext() {
  const [injury,ranking,official]=await Promise.allSettled([json(SOURCE.injuries),json(SOURCE.standings),edge('injury-source')]);
  const report=await officialReport(official.value?.data,SOURCE.edge).catch(()=>null);
  const injuries={}, byId={}, standings={};
  const root=ranking.value?.children??[];
  for (const conference of root) for (const entry of conference.standings?.entries??[]) {
    const code=teamCode(entry.team.abbreviation);
    const values=Object.fromEntries(entry.stats.map(s=>[s.name,s.value]));
    standings[code]={wins:values.wins,losses:values.losses,winPct:values.winPercent,seed:values.playoffSeed,
      pointsFor:values.avgPointsFor,pointsAgainst:values.avgPointsAgainst,id:String(entry.team.id),name:entry.team.displayName};
    byId[String(entry.team.id)]=code;
  }
  const league=Object.values(standings);
  const withScoring=league.filter(v=>Number.isFinite(v.pointsFor)&&Number.isFinite(v.pointsAgainst));
  for (const entry of withScoring) {
    entry.offRank=1+withScoring.filter(v=>v.pointsFor>entry.pointsFor).length;
    entry.defRank=1+withScoring.filter(v=>v.pointsAgainst<entry.pointsAgainst).length;
    entry.ranked=withScoring.length;
  }
  for (const team of injury.value?.injuries??[]) {
    const code=byId[String(team.id)]??teamCode(team.abbreviation);
    if (!code) continue;
    injuries[code]={};
    for (const item of team.injuries??[]) {
      const name=item.athlete?.displayName;
      if (name) injuries[code][keyName(name)]={name,status:item.status,date:item.date,reason:item.shortComment,
        team:code,source:SOURCE.injuries};
    }
  }
  const officialByGame={};
  for(const item of report?.entries??[]) {
    const bucket=(officialByGame[item.gameDay]??={});
    const team=(bucket[item.team]??={});
    team[keyName(item.name)]=item;
  }
  return {injuries,standings,official:official.value?.data?.url??SOURCE.officialInjuries,
    officialByGame,officialPublishedAt:report?.publishedAt??null,officialCount:report?.entries.length??0,
    officialPending:report?.pending??[],
    injuryAt:injury.value?.timestamp??null, incomplete:[injury,ranking].some(x=>x.status==='rejected'),
    retrievedAt:new Date().toISOString()};
}

export async function teamSchedule(id) {
  const key='team-'+id;
  const previous=await saved(key);
  if (previous && Date.now()-Date.parse(previous.retrievedAt)<6*3600e3) return previous.games;
  try {
    const data=await json(`${SOURCE.espn}/teams/${id}/schedule`);
    if (!Array.isArray(data.events)||!data.events.length) throw new Error('Calendrier équipe vide');
    const games=data.events.map(parseGame).filter(g=>g && g.seasonType!==1);
    await save(key,{games,retrievedAt:new Date().toISOString()});
    return games;
  } catch(error) {
    if(previous) return previous.games;
    throw error;
  }
}

export async function settledPool(items,limit,visit) {
  const results=Array(items.length);
  let index=0;
  await Promise.all(Array.from({length:Math.min(items.length,limit)},async()=>{
    while(index<items.length) {
      const i=index++;
      try {results[i]={status:'fulfilled',value:await visit(items[i])};}
      catch(error) {results[i]={status:'rejected',reason:error};}
    }
  }));
  return results;
}
async function oneBox(game) {
  const key='box-'+game.id;
  const previous=await saved(key);
  if (previous?.foulStatsAvailable===true) return previous;
  if (previous?.fetchedAt&&Date.now()-Date.parse(previous.fetchedAt)<12*3600e3) return previous;
  const data=await json(SOURCE.espn+'/summary?event='+game.id);
  const box=parseBox(game,data);
  if (box.teams.length!==2 || box.teams.some(s=>!s.rows.some(r=>r.played))) throw new Error('Boxscore incomplet');
  const value={...box,fetchedAt:new Date().toISOString()};
  await save(key,value);
  return value;
}

export async function history(teamIds, {limit=10, now=Date.now()}={}) {
  const ids=[...new Set(teamIds)].filter(x=>/^\d+$/.test(String(x)));
  const schedules=await settledPool(ids,6,teamSchedule);
  const complete=schedules.filter(s=>s.status==='fulfilled').map(s=>s.value);
  const idsGames=mergeGames(...complete.map(games=>games.filter(g=>g.completed&&Date.parse(g.date)<now).slice(-limit)));
  const results=await settledPool(idsGames.reverse(),7,oneBox);
  return {games:mergeGames(...complete),boxes:results.filter(x=>x.status==='fulfilled').map(x=>x.value),
    gamesRequested:idsGames.length,errors:results.filter(x=>x.status==='rejected').length,
    schedulesMissing:ids.length-complete.length,retrievedAt:new Date().toISOString()};
}

export async function sorareGallery(slug,onProgress=()=>{}) {
  let cursor=null;
  const cards=new Map(), cursors=new Set();
  for (let page=0;page<45;page++) {
    const result=await edge('gallery',{slug,cursor});
    const user=result.data.user, list=user?.cards;
    if(user?.slug!==slug||!Array.isArray(list?.nodes)||typeof list.pageInfo?.hasNextPage!=='boolean') {
      throw new Error('Galerie publique introuvable');
    }
    for (const card of list.nodes) if (card?.basketballPlayer?.slug) cards.set(card.slug,card);
    onProgress(cards.size);
    if (list.pageInfo.hasNextPage===false) {
      return {cards:[...cards.values()],pages:page+1,retrievedAt:result.retrievedAt};
    }
    cursor=list.pageInfo.endCursor;
    if(!cursor||cursors.has(cursor)) throw new Error('Pagination Sorare interrompue');
    cursors.add(cursor);
  }
  throw new Error('Galerie trop grande pour une seule actualisation');
}
export async function competitions() {
  const data=await edge('competitions');
  return {boards:data.data.so5?.futureLeaderboardsPaginated?.nodes??[],
    competitions:data.data.so5?.so5Competitions??[],retrievedAt:data.retrievedAt};
}
export async function boardRules(slug) {
  const data=await edge('rules',{slug});
  return data.data.so5?.so5Leaderboard;
}
export async function sorarePlayer(name) {
  const data=await edge('player',{name});
  const matches=(data.data.searchPlayers?.commonPlayerHits??[]).map(hit=>hit.anyPlayer)
    .filter(player=>player?.slug&&keyName(player.displayName)===keyName(name));
  const unique=[...new Map(matches.map(p=>[p.slug,p])).values()];
  return unique.length===1 ? unique[0] : null;
}
