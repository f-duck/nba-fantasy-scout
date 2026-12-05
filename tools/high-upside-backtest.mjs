/* Chronological ESPN backtest.  Every feature for a target game is derived
 * only from completed games whose start time is earlier than the target. */
import { parseGame, parseBox, fantasy, keyName, teamCode } from '../docs/engines.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const TEAMS = ['atl','bos','bkn','cha','chi','cle','dal','den','det','gs','hou','ind','lac','lal','mem','mia','mil','min','no','ny','okc','orl','phi','pho','por','sa','sac','tor','utah','wsh'];
const TEAM_NAMES = Object.freeze({ATL:'ATL',BOS:'BOS',BKN:'BKN',CHA:'CHA',CHI:'CHI',CLE:'CLE',DAL:'DAL',DEN:'DEN',DET:'DET',GS:'GSW',HOU:'HOU',IND:'IND',LAC:'LAC',LAL:'LAL',MEM:'MEM',MIA:'MIA',MIL:'MIL',MIN:'MIN',NO:'NOP',NY:'NYK',OKC:'OKC',ORL:'ORL',PHI:'PHI',PHX:'PHX',POR:'POR',SA:'SAS',SAC:'SAC',UTAH:'UTA',WSH:'WAS'});
export const DEFAULT_SCORING = Object.freeze({
  ast:1.5,blk:3,bonus_ast_15p:2,bonus_pt_40p:2,bonus_pt_50p:2,bonus_reb_20p:2,
  dd:1,dreb:0,ff:-2,fga:0,fgm:0,fgmi:0,fta:0,ftm:0,ftmi:0,oreb:0,pf:0,
  plus_minus:0,pts:1,reb:1.2,sp:0,stl:3,td:1,tf:-1,to:-2,tpa:0,tpm:1,tpmi:0,
});

const execFileAsync=promisify(execFile);
let espnIpPromise;
async function espnIp(){
  if(!espnIpPromise)espnIpPromise=(async()=>{
    const {stdout}=await execFileAsync('curl',['--max-time','10','-sS','-H','accept: application/dns-json','https://1.1.1.1/dns-query?name=site.api.espn.com&type=A']);
    const parsed=JSON.parse(stdout);const ip=parsed.Answer?.find(x=>x.type===1)?.data;
    if(!ip)throw new Error('ESPN DNS lookup unavailable');return ip;
  })();
  return espnIpPromise;
}
async function json(url) {
  const {stdout}=await execFileAsync('curl',['--resolve',`site.api.espn.com:443:${await espnIp()}`,'--max-time','25','-fsS',url],{maxBuffer:24*1024*1024});
  return JSON.parse(stdout);
}
async function pooled(items, limit, fn) {
  const out=Array(items.length); let cursor=0;
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    while(cursor<items.length){const i=cursor++;try{out[i]={ok:true,value:await fn(items[i])};}catch(error){out[i]={ok:false,error:String(error)};}}
  }));
  return out;
}
const avg=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
const quantile=(xs,q)=>xs.length?[...xs].sort((a,b)=>a-b)[Math.round((xs.length-1)*q)]:null;
const dateKey=iso=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(iso));
const possessions=side=>side?.possessions;
const points=(game,team)=>game.home.code===team?game.home.points:game.away.points;
const opposite=(game,team)=>game.teams.find(x=>x.code!==team);

export async function collectSeason({cutoff='2026-12-05T00:00:00Z', onProgress=()=>{}}={}) {
  const schedules=await pooled(TEAMS,10,async slug=>{
    const data=await json(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${slug}/schedule?limit=100`);
    return (data.events??[]).map(parseGame).filter(game=>game?.completed&&!game.inactive&&Date.parse(game.date)<Date.parse(cutoff));
  });
  const games=new Map();
  for(const entry of schedules) if(entry.ok) for(const game of entry.value) games.set(game.id,game);
  const targets=[...games.values()].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
  let completed=0;
  const fetched=await pooled(targets,8,async game=>{
    const data=await json(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${game.id}`);
    const box=parseBox(game,data);
    if(box.teams.length!==2) throw new Error('incomplete team boxscore');
    return {...box,teams:box.teams.map(side=>({...side,code:teamCode(side.code),rows:side.rows.map(row=>({...row,key:keyName(row.name)}))}))};
  });
  const boxes=fetched.filter(x=>x.ok).map(x=>x.value);
  for(const _ of fetched){completed++;if(completed%50===0)onProgress({completed,total:fetched.length,boxes:boxes.length});}
  return {cutoff,team_schedules_ok:schedules.filter(x=>x.ok).length,team_schedules_failed:schedules.filter(x=>!x.ok).map(x=>x.error),
    games_requested:targets.length,boxes,boxscore_failures:fetched.filter(x=>!x.ok).map((x,i)=>({game_id:targets[i]?.id,error:x.error}))};
}

function teamContext(boxes, team, opponent, before) {
  const prior=boxes.filter(b=>Date.parse(b.date)<before&&(b.home.code===team||b.away.code===team))
    .sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,12);
  const rows=[];
  for(const game of prior){
    const side=game.teams.find(x=>x.code===team),opp=opposite(game,team);
    const pace=(possessions(side)+possessions(opp))/2;
    if(!Number.isFinite(pace)||pace<60)continue;
    const regulation=side.rows.reduce((sum,r)=>sum+(r.played?r.minutes:0),0)/5;
    const own=points(game,team), against=points(game,team===game.home.code?game.away.code:game.home.code);
    rows.push({pace:pace*(regulation>=47?48/regulation:1),off:100*own/pace,def:100*against/pace,margin:own-against});
  }
  const oppRows=boxes.filter(b=>Date.parse(b.date)<before&&(b.home.code===opponent||b.away.code===opponent))
    .sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,12);
  return {n:rows.length,pace:avg(rows.map(x=>x.pace)),def:avg(rows.map(x=>x.def)),margin:avg(rows.map(x=>x.margin)),oppN:oppRows.length};
}

export function projectionFor(boxes, game, side, row, scoring=DEFAULT_SCORING) {
  const before=Date.parse(game.date), id=row.key;
  const prior=[];
  for(const box of boxes){
    if(Date.parse(box.date)>=before||!box.completed)continue;
    const team=box.teams.find(x=>x.code===side.code), candidate=team?.rows.find(x=>x.key===id);
    if(candidate?.played&&candidate.minutes>0){const result=fantasy(candidate.stats,scoring);if(!result.missing.length)prior.push({date:Date.parse(box.date),score:result.score,minutes:candidate.minutes});}
  }
  prior.sort((a,b)=>b.date-a.date);
  if(prior.length<5)return null;
  const l5=prior.slice(0,5), baseline=prior.slice(5,15), last20=prior.slice(0,20);
  const recentMin=avg(l5.map(x=>x.minutes));
  const oldMin=baseline.length>=3?avg(baseline.map(x=>x.minutes)):null;
  const minutes=recentMin==null?null:oldMin==null?recentMin:.7*recentMin+.3*oldMin;
  const rpm=.6*(l5.reduce((s,x)=>s+x.score,0)/l5.reduce((s,x)=>s+x.minutes,0))+
    .4*(last20.reduce((s,x)=>s+x.score,0)/last20.reduce((s,x)=>s+x.minutes,0));
  const centralBase=avg(l5.map(x=>x.score));
  const recentTeam=teamContext(boxes,side.code,game.home.code===side.code?game.away.code:game.home.code,before);
  const opponent=teamContext(boxes,game.home.code===side.code?game.away.code:game.home.code,side.code,before);
  const pace=recentTeam.n>=3&&opponent.n>=3?avg([recentTeam.pace,opponent.pace]):null;
  const paceFactor=pace==null?1:Math.max(.94,Math.min(1.06,1+.45*(pace/100-1)));
  const efficiencyFactor=opponent.n>=4&&opponent.def!=null?Math.max(.93,Math.min(1.07,1+.4*(opponent.def/114-1))):1;
  const central=minutes*rpm*paceFactor*efficiencyFactor;
  const rates=prior.slice(0,10).map(x=>x.score/x.minutes);
  const upperRate=.6*quantile(rates,.85)+.4*rpm;
  const high=Math.max(central,minutes*upperRate*paceFactor*efficiencyFactor);
  return {central_l5:centralBase,central_contextual:central,high,minutes,recent_minutes:recentMin,
    games_prior:prior.length,pace_factor:paceFactor,efficiency_factor:efficiencyFactor};
}

export function summarize(strategyRows, byDate, thresholds=[45,50,60]) {
  const results={};
  for(const top of [1,3,5,10]){
    const rows=strategyRows.flatMap(day=>day.rows.slice(0,top));
    const entry={top_n:top,picks:rows.length,mean_realized:avg(rows.map(x=>x.actual)),thresholds:{}};
    for(const threshold of thresholds){
      const hits=rows.filter(x=>x.actual>=threshold).length;
      const daily=strategyRows.map(day=>day.rows.slice(0,top).some(x=>x.actual>=threshold));
      const allTargets=byDate.reduce((sum,day)=>sum+day.rows.filter(x=>x.actual>=threshold).length,0);
      entry.thresholds[threshold]={hits,precision:rows.length?hits/rows.length:null,days_hit:daily.filter(Boolean).length,
        daily_hit_rate:daily.length?daily.filter(Boolean).length/daily.length:null,
        false_positives:Math.max(0,rows.length-hits),actual_targets:allTargets,
        missed:Math.max(0,allTargets-hits),recall:allTargets?hits/allTargets:null};
    }
    results[top]=entry;
  }
  return results;
}

export function backtestSeason({boxes,scoring=DEFAULT_SCORING,cutoff='2026-12-05T00:00:00Z',trainFraction=.7}) {
  const eligible=[];
  for(const game of boxes){
    const key=dateKey(game.date); if(Date.parse(game.date)>=Date.parse(cutoff))continue;
    for(const side of game.teams)for(const row of side.rows){
      if(!row.played||row.minutes<=0)continue;
      const score=fantasy(row.stats,scoring); if(score.missing.length)continue;
      const projection=projectionFor(boxes,game,side,row,scoring); if(!projection)continue;
      eligible.push({date:key,game_id:game.id,tip:game.date,player:row.name,team:side.code,actual:score.score,...projection,
        opportunity_pre_match:'UNAVAILABLE_NO_HISTORICAL_INJURY_OR_ROTATION_SNAPSHOTS'});
    }
  }
  const dates=[...new Set(eligible.map(x=>x.date))].sort();
  const split=Math.floor(dates.length*trainFraction), developmentDates=new Set(dates.slice(0,split)),holdoutDates=new Set(dates.slice(split));
  const build=dateSet=>{
    const days=[];
    for(const date of dates.filter(x=>dateSet.has(x))){
      const rows=eligible.filter(x=>x.date===date);
      const metrics={
        l5:[...rows].sort((a,b)=>b.central_l5-a.central_l5),
        contextualized:[...rows].sort((a,b)=>b.central_contextual-a.central_contextual),
        high_upside:[...rows].sort((a,b)=>b.high-a.high),
      };
      for(const [name,sorted] of Object.entries(metrics))metrics[name]=sorted;
      days.push({date,rows,strategies:metrics});
    }
    const strategyNames=['l5','contextualized','high_upside'];
    return {days,strategies:Object.fromEntries(strategyNames.map(name=>[name,summarize(days.map(day=>({rows:day.strategies[name]})),days)]))};
  };
  const development=build(developmentDates),holdout=build(holdoutDates),all=build(new Set(dates));
  const unavailable={status:'NOT_TESTABLE',reason:'No dated pre-match injury, availability, starter or rotation snapshots exist in the source data.'};
  for(const period of [all,development,holdout])period.strategies.absences_rotations=unavailable;
  const examples=holdout.days.flatMap(day=>day.strategies.high_upside.slice(0,3).map(x=>({date:day.date,game_id:x.game_id,player:x.player,team:x.team,
    projection:x.central_contextual,high:x.high,actual:x.actual,verdict:x.actual>=45?'45+ HIT':x.high>=45?'HIGH SCENARIO FALSE POSITIVE':'BELOW 45',games_prior:x.games_prior})))
    .sort((a,b)=>b.actual-a.actual).slice(0,30);
  const missed=holdout.days.flatMap(day=>day.rows.filter(x=>x.actual>=45&&!day.strategies.high_upside.slice(0,10).some(p=>p.player===x.player&&p.team===x.team))
    .map(x=>({date:day.date,player:x.player,team:x.team,actual:x.actual,rank_high_upside:1+day.rows.filter(y=>y.high>x.high).length,projection:x.central_contextual,high:x.high})));
  const falsePositives=holdout.days.flatMap(day=>day.strategies.high_upside.slice(0,10).filter(x=>x.high>=45&&x.actual<45)
    .map(x=>({date:day.date,player:x.player,team:x.team,projection:x.central_contextual,high:x.high,actual:x.actual})));
  return {generated_at:new Date().toISOString(),cutoff,scoring_source:'current Sleeper league scoring map; historical scoring snapshots unavailable',
    source:'ESPN completed schedules and per-game summaries',pit_method:'for each target event, features include only completed games with tip strictly earlier than target tip',
    universe:'players appearing in ESPN boxscores for games on each NBA Eastern date; historical Sleeper roster, FA/waiver and lock snapshots unavailable',
    counts:{teams:TEAMS.length,boxes:boxes.length,eligible_player_games:eligible.length,dates:dates.length,development_dates:development.days.length,holdout_dates:holdout.days.length,
      scoring_incomplete_rows:boxes.reduce((n,g)=>n+g.teams.reduce((m,t)=>m+t.rows.filter(r=>r.played&&fantasy(r.stats,scoring).missing.length).length,0),0)},
    strategies:{l5:'arithmetic average of the last five fully scored appearances',contextualized:'engine central estimate: prior minutes blend x prior fantasy/minute rate x prior pace/defense factors; injury inputs absent',
      high_upside:'engine highContext: central or minutes x blended 85th percentile per-minute output x prior pace/defense factors',
      absences_rotations:'NOT TESTABLE: no date-stamped pre-match injury/rotation snapshots in repository or free per-game Sleeper reference'},
    all:all.strategies,development:development.strategies,holdout:holdout.strategies,examples,missed_45plus:missed.slice(0,100),false_positives_45plus:falsePositives.slice(0,100),
    caveats:['Scoring is recalculated from ESPN boxscores using current league settings; historical scoring snapshots are unavailable.',
      'Universe includes all players appearing on the slate, not historically verified Sleeper free agents.',
      'High scenario is a deterministic historical quantile scenario, not a probability.',
      'Injury and rotation strategy cannot be evaluated without point-in-time reports and role snapshots.']};
}

if(import.meta.url===`file://${process.argv[1]}`){
  const output=process.argv[2]??'reports/high-upside-backtest-2026-12-05.json';
  const {mkdir,writeFile}=await import('node:fs/promises');
  const season=await collectSeason({onProgress:x=>process.stderr.write(`Boxscores ${x.completed}/${x.total}\r`)});
  const report=backtestSeason({boxes:season.boxes,cutoff:season.cutoff});
  report.collection={games_requested:season.games_requested,boxes_retrieved:season.boxes.length,failures:season.boxscore_failures.length,
    schedule_teams_ok:season.team_schedules_ok,schedule_teams_failed:season.team_schedules_failed};
  await mkdir(output.split('/').slice(0,-1).join('/')||'.',{recursive:true});
  await writeFile(output,`${JSON.stringify(report,null,2)}\n`);
  console.log(JSON.stringify({output,collection:report.collection,counts:report.counts,holdout:report.holdout},null,2));
}
