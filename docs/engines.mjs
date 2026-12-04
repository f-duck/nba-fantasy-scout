export const mean = numbers => numbers.length ? numbers.reduce((a,b) => a+b, 0) / numbers.length : null;
export const keyName = name => (name ?? '').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
export const teamCode = code => ({WSH:'WAS', UTAH:'UTA', NY:'NYK', GS:'GSW', NO:'NOP', SA:'SAS', PHO:'PHX', BKN:'BKN', BRK:'BKN', NJ:'BKN'}[code] ?? code);
export const clamp = (x,low,high) => Math.min(high,Math.max(low,x));
export const editionBonuses = Object.freeze({divination_standard_base:0,divination_shiny_base:.05,divination_holo_base:.10,divination_shiny_variant_1:.15});
const DAY = 864e5;
const parisDate = new Intl.DateTimeFormat('fr-CA',{timeZone:'Europe/Paris', year:'numeric', month:'2-digit', day:'2-digit'});
export const dayInParis = date => parisDate.format(new Date(date));
export const dayInNBA = date => new Intl.DateTimeFormat('fr-CA',{timeZone:'America/New_York', year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(date));
export function nightKey(date) {
  const timestamp = new Date(date);
  const hour = Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',hour:'2-digit',hourCycle:'h23'}).format(timestamp));
  return dayInParis(hour < 7 ? +timestamp-12*3600e3 : timestamp);
}

export function parseGame(event) {
  const competition = event.competitions?.[0];
  const teams = competition?.competitors ?? [];
  const side = homeAway => {
    const row = teams.find(t => t.homeAway === homeAway);
    if (!row?.team?.abbreviation) return null;
    const value = row.score?.value ?? row.score;
    return {code:teamCode(row.team.abbreviation), id:String(row.team.id), points:value == null ? null : Number(value)};
  };
  const home=side('home'), away=side('away');
  if (!home || !away || !Number.isFinite(Date.parse(event.date))) return null;
  const status=competition.status?.type ?? event.status?.type;
  return {id:String(event.id),date:event.date,home,away, state:status?.state, completed:status?.completed === true,
    inactive:/postpon|cancel|suspend/i.test(status?.name ?? ''), seasonType:event.season?.type ?? competition.season?.type};
}

const numeric = s => /^[-+]?\d+(?:\.\d+)?$/.test(String(s??'')) ? Number(s) : null;
const shot = s => String(s ?? '').split('-').map(numeric);
const duration = s => {
  const [m,sec]=String(s??'').split(':').map(numeric);
  return m == null ? null : m + (sec ?? 0)/60;
};
export function parseBox(game, payload) {
  const entries = payload.boxscore?.players ?? [];
  const teams = entries.map(({team,statistics}) => {
    const rows = new Map();
    for (const section of statistics ?? []) {
      for (const entry of section.athletes ?? []) {
        const athlete=entry.athlete;
        if (!athlete?.displayName) continue;
        const cells = Object.fromEntries((section.names ?? section.labels ?? []).map((name,i)=>[name,entry.stats?.[i]]));
        const minutes = duration(cells.MIN);
        const st = {};
        for (const [label, key] of Object.entries({PTS:'pts',REB:'reb',AST:'ast',TO:'to',STL:'stl',BLK:'blk',OREB:'oreb',DREB:'dreb',PF:'pf','+/-':'plus_minus'})) {
          if (numeric(cells[label]) != null) st[key]=numeric(cells[label]);
        }
        for (const [label,made,attempts,miss] of [['FG','fgm','fga','fgmi'],['3PT','tpm','tpa','tpmi'],['FT','ftm','fta','ftmi']]) {
          const [m,a]=shot(cells[label]);
          if (m!=null && a!=null) {st[made]=m;st[attempts]=a;st[miss]=a-m;}
        }
        if (['pts','reb','ast','stl','blk'].every(k=>Number.isFinite(st[k]))) {
          const doubles=['pts','reb','ast','stl','blk'].filter(k=>st[k]>=10).length;
          Object.assign(st,{dd:+(doubles>=2),td:+(doubles>=3),bonus_pt_40p:+(st.pts>=40),bonus_pt_50p:+(st.pts>=50),
            bonus_ast_15p:+(st.ast>=15),bonus_reb_20p:+(st.reb>=20)});
        }
        const key=keyName(athlete.displayName);
        const row={key,name:athlete.displayName,id:String(athlete.id), minutes,
          played:entry.didNotPlay!==true && minutes!=null && minutes>0, starter:entry.starter===true,
          stats:st, position:athlete.position?.abbreviation ?? null};
        if (!rows.has(key) || row.played) rows.set(key,row);
      }
    }
    const totals = payload.boxscore?.teams?.find(x=>teamCode(x.team?.abbreviation)===teamCode(team.abbreviation))?.statistics ?? [];
    const stats=Object.fromEntries(totals.map(x=>[x.name,x.displayValue]));
    const poss=[shot(stats['fieldGoalsMade-fieldGoalsAttempted'])[1],shot(stats['freeThrowsMade-freeThrowsAttempted'])[1],
      numeric(stats.offensiveRebounds),numeric(stats.totalTurnovers ?? stats.turnovers)];
    return {code:teamCode(team.abbreviation), rows:[...rows.values()],
      possessions:poss.every(Number.isFinite) ? poss[0]+.44*poss[1]-poss[2]+poss[3] : null};
  });
  return {...game,teams};
}

export function fantasy(stats, scoring) {
  let score=0;
  const missing=[];
  for (const [key,weight] of Object.entries(scoring ?? {})) {
    if (!Number.isFinite(Number(weight))) continue;
    if (Number.isFinite(stats[key])) score+=stats[key]*Number(weight);
    else if (Number(weight)!==0) missing.push(key);
  }
  return {score,missing};
}

const rowsFor = (boxes,team,name) => boxes.flatMap(box => {
  const side=box.teams.find(x=>x.code===team);
  const player=side?.rows.find(r=>r.key===name);
  return player ? [{...player,box,side,date:box.date}] : [];
}).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
const rate = rows => {
  const minutes=rows.reduce((sum,row)=>sum+row.minutes,0);
  return minutes ? rows.reduce((sum,row)=>sum+row.score,0)/minutes : null;
};
const freshInjury = (entry,now) => entry?.date && Date.parse(entry.date)<=now && now-Date.parse(entry.date)<3*DAY;
const eventTeam=(game,code)=>game.home.code===code || game.away.code===code;

export function teamMetrics(boxes, team, priorTo, scoring, position=null) {
  const matched=boxes.filter(b=>Date.parse(b.date)<priorTo && b.completed && eventTeam(b,team))
    .sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,12);
  const metrics=[];
  for (const game of matched) {
    const side=game.teams.find(x=>x.code===team), opp=game.teams.find(x=>x.code!==team);
    if (!Number.isFinite(side?.possessions) || !Number.isFinite(opp?.possessions)) continue;
    const possessions=(side.possessions+opp.possessions)/2;
    if (possessions<60 || !Number.isFinite(game.home.points) || !Number.isFinite(game.away.points)) continue;
    const home=game.home.code===team;
    const points=(home?game.home:game.away).points, against=(home?game.away:game.home).points;
    const played=opp.rows.filter(r=>r.played && position && r.position===position);
    const regulation=side.rows.reduce((a,r)=>a+(r.played?r.minutes:0),0)/5;
    metrics.push({pace:possessions*(regulation>=47?48/regulation:1),off:100*points/possessions,def:100*against/possessions,
      margin:points-against,home,allowed:played.map(p=>fantasy(p.stats,scoring).score/p.minutes)});
  }
  return {n:metrics.length,pace:mean(metrics.map(x=>x.pace)),off:mean(metrics.map(x=>x.off)),
    def:mean(metrics.map(x=>x.def)),margin:mean(metrics.map(x=>x.margin)),homeN:metrics.filter(x=>x.home).length,
    awayN:metrics.filter(x=>!x.home).length,profile:position,
    allowedPerMinute:mean(metrics.flatMap(x=>x.allowed)),profileN:metrics.reduce((a,x)=>a+x.allowed.length,0)};
}

export function evaluatePlayer({player, game, boxes=[], scoring={}, injuries={}, games=[], ranks={}, now=Date.now()}) {
  const team=teamCode(player.team);
  const identity=keyName(player.full_name ?? player.name);
  const playerRows=rowsFor(boxes,team,identity);
  const past=playerRows.filter(x=>Date.parse(x.date)<now && x.box.completed);
  const scoreAvailable=Object.keys(scoring).length>0;
  const played=past.filter(x=>x.played).map(x=>({...x,...(scoreAvailable?fantasy(x.stats,scoring):{score:null,missing:[]})}));
  const last5=played.slice(0,5), last10=played.slice(0,10), baseline=played.slice(5,15);
  const l5=mean(last5.map(x=>x.score).filter(Number.isFinite)), l10=mean(last10.map(x=>x.score).filter(Number.isFinite));
  const changes=[], absences=[], scenarios=[];
  const recentMin=mean(last5.map(x=>x.minutes));
  const oldMin=mean(baseline.map(x=>x.minutes));
  const delta=recentMin!=null && baseline.length>=3 ? recentMin-oldMin : null;
  const started=last5.filter(x=>x.starter).length;
  const role=last5.length>=3 && started/last5.length>=.6 ? 'Titulaire récent' :
    last5.length>=3 ? 'Rotation récente' : 'Rôle incertain';
  const promoted=last5.length>=3 && baseline.length>=3 && started/last5.length>=.6 && baseline.filter(x=>x.starter).length/baseline.length<=.3;
  if (promoted) changes.push('Promu dans les cinq de départ récents');
  if (delta>=3) changes.push(`+${delta.toFixed(1)} min depuis la période précédente`);
  const usage = row => {
    const actions = s => Number.isFinite(s.fga) && Number.isFinite(s.fta) && Number.isFinite(s.to) ? s.fga+.44*s.fta+s.to : null;
    const playerActions=actions(row.stats), teamActions=row.side.rows.map(r=>actions(r.stats)).filter(Number.isFinite);
    const total=teamActions.reduce((a,b)=>a+b,0);
    return total>0 && playerActions!=null ? playerActions/total : null;
  };
  const currentUsage=last5.map(usage).filter(Number.isFinite), previousUsage=baseline.map(usage).filter(Number.isFinite);
  const usageDelta=currentUsage.length>=3 && previousUsage.length>=3 ? mean(currentUsage)-mean(previousUsage) : null;
  if (usageDelta>=.025) changes.push(`+${(100*usageDelta).toFixed(1)} pts de part des tirs, lancers et pertes`);
  const selfInjury=injuries[team]?.[identity];
  const verifiedOut=freshInjury(selfInjury,now) && /^out$/i.test(selfInjury.status);
  const recentTeam = boxes.filter(b=>b.completed && Date.parse(b.date)<now && eventTeam(b,team)).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
  const starters = {};
  for (const b of recentTeam.slice(0,12)) for (const r of b.teams.find(s=>s.code===team)?.rows ?? []) {
    if (r.starter && r.played && r.key!==identity) starters[r.key]=(starters[r.key]??0)+1;
  }
  let minutes=recentMin==null ? null : (oldMin==null ? recentMin : .7*recentMin+.3*oldMin);
  const rpm = !scoreAvailable || rate(last5)==null ? null : .6*rate(last5)+.4*rate(played.slice(0,20));
  for (const [other,count] of Object.entries(starters)) {
    const injury=injuries[team]?.[other];
    if (count<3 || !freshInjury(injury,now) || !/out|doubtful|questionable|day.to.day|game.time/i.test(injury.status)) continue;
    const withPlayer=[], without=[];
    for (const row of played) {
      const teammate=row.side.rows.find(r=>r.key===other);
      if (!teammate) continue;
      (teammate.played?withPlayer:without).push(row);
    }
    const withMean=mean(withPlayer.map(x=>x.minutes)), withoutMean=mean(without.map(x=>x.minutes));
    const confirmedSample=withPlayer.length>=2 && without.length>=2;
    const gain=confirmedSample ? withoutMean-withMean : null;
    const scenario={name:injury.name,status:injury.status,reason:injury.reason,date:injury.date,withN:withPlayer.length,
      withoutN:without.length,withMinutes:withMean,withoutMinutes:withoutMean,gain,
      withRate:scoreAvailable?rate(withPlayer):null,withoutRate:scoreAvailable?rate(without):null,
      evidence:confirmedSample?'Split observé, association':'Échantillon insuffisant'};
    scenarios.push(scenario);
    if (gain>=2 && confirmedSample) absences.push(scenario);
  }
  const strongest=absences.filter(x=>/^out$/i.test(x.status)).sort((a,b)=>b.gain-a.gain)[0];
  if (strongest && minutes!=null) minutes = clamp(minutes + .45*(strongest.withoutMinutes-minutes),0,44);
  const available=!verifiedOut;
  const opponent=game ? (game.home.code===team ? game.away.code : game.home.code) : null;
  const own=game ? teamMetrics(boxes,team,now,scoring) : null;
  const versus=game ? teamMetrics(boxes,opponent,now,scoring,player.position) : null;
  const pace=own?.n>=3 && versus?.n>=3 ? mean([own.pace,versus.pace]) : null;
  const paceFactor=pace==null?1:clamp(1+.45*(pace/100-1),.94,1.06);
  const efficiencyFactor=versus?.n>=4 ? clamp(1+.4*(versus.def/114-1),.93,1.07) : 1;
  const strengthGap=own?.n>=4 && versus?.n>=4 ? Math.abs(own.margin-versus.margin) : null;
  const previous=game ? games.filter(g=>eventTeam(g,team)&&!g.inactive&&Date.parse(g.date)<Date.parse(game.date))
    .sort((a,b)=>Date.parse(b.date)-Date.parse(a.date))[0] : null;
  const restHours=previous ? (Date.parse(game.date)-Date.parse(previous.date))/3600e3 : null;
  const backToBack=restHours!=null && restHours<29;
  const central = played.length>=3 && minutes!=null && rpm!=null && available && Object.keys(scoring).length
    ? minutes*rpm*paceFactor*efficiencyFactor : null;
  const history=played.map(r=>r.score).filter(Number.isFinite);
  const upside=Object.fromEntries([40,50,60].map(t=>[t,scoreAvailable?history.filter(value=>value>=t).length:null]));
  const missing=[...new Set(played.flatMap(r=>r.missing))];
  return {id:player.id,name:player.full_name??player.name,team,positions:player.fantasy_positions??[player.position].filter(Boolean),
    game,opponent,home:game?.home.code===team, injury:selfInjury??null, injuryFresh:freshInjury(selfInjury,now),
    available,role,started,played:played.length,recentMin,minutes,delta,usageDelta,l5,l10,sampleMean:mean(history),upside,
    history:played.slice(0,10).map(r=>({score:r.score,minutes:r.minutes,date:r.date,id:r.box.id,starter:r.starter})),
    changes,absences,scenarios,central,rpm,pace,paceFactor,efficiencyFactor,
    quality:central==null?'Projection indisponible':missing.length?'Estimation · scoring partiel':'Estimation · minutes observées',
    missing,own,versus,rank:ranks[opponent],strengthGap,backToBack,restHours};
}

export function chooseOpportunities(players) {
  const signal = player => (player.absences.some(a=>/^out$/i.test(a.status))?10:player.absences.length?6:0)
    + 2.5*player.changes.length + (player.efficiencyFactor>1.015?2:0) + (player.paceFactor>1.015?1:0);
  return players.filter(p=>p.available && signal(p)>0 && p.central!=null)
    .map(p=>({...p,signal:signal(p)})).sort((a,b)=>b.signal-a.signal || b.central-a.central);
}

export function cardBonus(card, overrides={}) {
  const bySlug=overrides[card.slug], byPlayer=overrides[keyName(card.basketballPlayer?.displayName)];
  const edition=card.cardEditionName;
  const divination=card.rarityTyped==='common' ? (Number.isFinite(bySlug)?bySlug:Number.isFinite(byPlayer)?byPlayer:editionBonuses[edition]??null) : null;
  const power=numeric(card.power);
  return {divination,classic:card.rarityTyped!=='common' && power!=null && power>=1 ? power-1 : null};
}

export function resolveCardOverrides(cards, overrides) {
  const result=Object.create(null);
  for(const [key,value] of Object.entries(overrides??{})) {
    if(!Number.isFinite(value)) continue;
    const direct=cards.find(c=>c.slug===key && c.rarityTyped==='common');
    if(direct) {result[direct.slug]=value;continue;}
    const variants=cards.filter(c=>c.rarityTyped==='common'&&keyName(c.basketballPlayer?.displayName)===key);
    if(!variants.length) continue;
    const highest=Math.max(...variants.map(c=>editionBonuses[c.cardEditionName]??-1));
    const targets=variants.length===1 ? variants : highest>0 ? variants.filter(c=>editionBonuses[c.cardEditionName]===highest) : [];
    for(const card of targets) if(!Object.hasOwn(overrides,card.slug)) result[card.slug]=value;
  }
  return result;
}

export function aggregate(scores, mode) {
  if (!scores.length || scores.some(x=>!Number.isFinite(x))) return null;
  if (mode==='best') return Math.max(...scores);
  if (mode==='sum') return scores.reduce((a,b)=>a+b,0);
  if (mode==='average') return mean(scores);
  return scores.length===1 ? scores[0] : null;
}

const quantile=(values,q)=>values.length ? [...values].sort((a,b)=>a-b)[Math.round((values.length-1)*q)] : null;
export function cardProjection(card, rules, games=[], player=null, overrides={}) {
  const info=card.basketballPlayer;
  const recent=(info?.rawPlayerGameScores??[]).filter(Number.isFinite);
  const official=info?.nextDailyFixtureProjectedScore;
  if (!info?.slug || !info.nextGame?.date || player?.available===false) return null;
  const first=Date.parse(info.nextGame.date);
  const start=Date.parse(rules.start),end=Date.parse(rules.end);
  const matches=player?.team ? games.filter(g=>eventTeam(g,player.team) && !g.inactive && Date.parse(g.date)>=start && Date.parse(g.date)<=end) : [];
  const firstInWindow=first>=start && first<=end;
  const dates=[...new Set([...(firstInWindow?[first]:[]),...matches.map(g=>Date.parse(g.date))])].sort((a,b)=>a-b);
  if(!dates.length) return null;
  const projection=Number.isFinite(official)?official:mean(recent);
  const other=mean(recent);
  const useDates=rules.mode==='single'?[dates[0]]:dates;
  const contextFactor=player?.central!=null && player.l10>=8 ? clamp(1+.25*(player.central/player.l10-1),.85,1.15) : 1;
  const central=aggregate(useDates.map(d=>d===first?projection:other==null?null:other*contextFactor),rules.mode);
  const floor=aggregate(useDates.map(()=>quantile(recent,.25)??projection),rules.mode);
  const high=aggregate(useDates.map(()=>quantile(recent,.85)??projection),rules.mode);
  const bonuses=cardBonus(card,overrides);
  const bonus=rules.bonus==='divination' ? bonuses.divination : rules.bonus==='classic' ? bonuses.classic : 0;
  if (central==null || bonus==null) return null;
  return {central:central*(1+bonus),safe:(.65*central+.35*floor)*(1+bonus),upside:Math.max(high,central)*(1+bonus),
    bonuses,gameCount:useDates.length,official:firstInWindow&&Number.isFinite(official),
    classicSource:info.nextClassicFixtureProjectedScore??null,coverage:rules.mode==='single'||Boolean(player?.team)};
}

// Exact multiple-choice knapsack for each objective. A group represents one player.
export function optimize(cards, rules) {
  const cap=rules.budget==null ? null : rules.budget*2;
  if (!Number.isInteger(rules.slots) || rules.slots<1 || rules.slots>8 ||
      (cap!=null && (!Number.isInteger(cap)||cap<2||cap>60))) throw new Error('Vérifiez le nombre de joueurs et le budget.');
  const required=new Set((rules.required??[]).map(keyName));
  const slots=(rules.positions?.length ? rules.positions : Array(rules.slots).fill('*')).map(slot=>Array.isArray(slot)?slot:[slot]);
  if (slots.length!==rules.slots) throw new Error('Précisez une position par place (ou *).');
  const favourites=new Set((rules.favourites??[]).map(keyName)), excluded=new Set((rules.exclude??[]).map(keyName));
  const used=new Set(rules.used??[]);
  const pools=new Map();
  for (const c of cards) {
    const name=keyName(c.basketballPlayer?.displayName);
    if (!name || !c.projection || excluded.has(name) || used.has(c.slug) ||
        (rules.rarity?.length && !rules.rarity.includes(c.rarityTyped)) ||
        (rules.inSeason && !c.inSeasonEligible)) continue;
    const stars=c.gameplayTierStars;
    if (cap!=null && (!Number.isFinite(stars)||!Number.isInteger(stars*2)||stars<=0||stars*2>cap)) continue;
    if (!pools.has(name)) pools.set(name,[]);
    pools.get(name).push({...c,name,cost:cap==null?0:stars*2});
  }
  if ([...required].some(name=>!pools.has(name)) || required.size>rules.slots) return [];
  const full=(1<<slots.length)-1;
  const modes=[['Projection moyenne','central'],['Sécurité et potentiel','safe'],['Surperformance','upside'],['Favoris','favorite']];
  return modes.flatMap(([label,mode])=>{
    let states=new Map([[0,{mask:0,cost:0,value:0,lineup:[]}]]);
    for (const [name,options] of pools) {
      const next=required.has(name)?new Map():new Map(states);
      for (const old of states.values()) {
        for (const card of options) {
          const cost=old.cost+card.cost;
          if (cap!=null && cost>cap) continue;
          const seen=new Set();
          for (let i=0;i<slots.length;i++) {
            const slot=slots[i], bit=1<<i, signature=[...slot].sort().join('/');
            if (old.mask&bit || seen.has(signature) || (!slot.includes('*') && !slot.some(p=>card.anyPositions?.includes(p)))) continue;
            seen.add(signature);
            const mask=old.mask|bit, key=cost*256+mask;
            const value=old.value+(mode==='favorite'?card.projection.central+(favourites.has(name)?10000:0):card.projection[mode]);
            if (!next.has(key)||value>next.get(key).value) next.set(key,{mask,cost,value,lineup:[...old.lineup,card]});
          }
        }
      }
      states=next;
    }
    const best=[...states.values()].filter(x=>x.mask===full).sort((a,b)=>b.value-a.value||a.cost-b.cost)[0];
    if (!best) return [];
    return [{label,cards:best.lineup,stars:best.lineup.reduce((a,c)=>a+(c.gameplayTierStars??0),0),
      central:best.lineup.reduce((a,c)=>a+c.projection.central,0),
      upside:best.lineup.reduce((a,c)=>a+c.projection.upside,0),target:rules.target??null}];
  });
}
