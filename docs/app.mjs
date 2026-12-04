import { dayInParis, dayInNBA, nightKey, keyName, evaluatePlayer, chooseOpportunities, cardBonus, cardProjection,
  optimize, resolveCardOverrides } from './engines.mjs';
import { SOURCE, saved, save, clearCache, inputs, catalog, datesAround, nbaContext, history, mergeGames, sorareGallery,
  competitions, boardRules, sorarePlayer, resolveProfile } from './data.mjs';

const view=document.querySelector('#view'), status=document.querySelector('#status'), refreshButton=document.querySelector('#refresh');
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const number=(value,digits=1)=>Number.isFinite(value)?new Intl.NumberFormat('fr-FR',{maximumFractionDigits:digits,minimumFractionDigits:digits}).format(value):'—';
const date=(value,full=true)=>Number.isFinite(Date.parse(value))?new Intl.DateTimeFormat('fr-FR',{
  timeZone:'Europe/Paris',...(full?{weekday:'short',day:'2-digit',month:'short'}:{}),hour:'2-digit',minute:'2-digit',
}).format(new Date(value)):'—';
const list=(items,empty='Données indisponibles.')=>items.length?`<ul class="list">${items.map(row=>`<li>${row}</li>`).join('')}</ul>`:`<p class="muted">${empty}</p>`;
const field=(label,value)=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
const cardTitle=(title,body)=>`<article class="panel"><h2>${esc(title)}</h2>${body}</article>`;
const metrics=items=>`<dl class="metrics">${items.map(([a,b])=>field(a,b)).join('')}</dl>`;
const DAY=864e5;
const DEFAULT_RULES={budget:'17',slots:'5',target:'270',aggregation:'best',bonus:'divination',rarity:'common',manualCompetition:'',manualWeek:''};
let profile={}, league, players=[], nba={}, calendar={}, gallery, sorare={}, recent={}, searchRows=[], lineupResults=[];
let overrides={}, watch=[], rulesUI={...DEFAULT_RULES}, readRules=null, refreshRunning=false, searchRunning=false, optimizing=false, expandedHistory={};
let scouting={horizon:'tonight',position:'',sort:'highupside',minPotential:'45'};
const views=new Set(['accueil','sleeper','sorare','recherche','parametres']);
const currentView=()=>views.has(location.hash.slice(1))?location.hash.slice(1):'accueil';
const person=id=>players.find(p=>p.id===String(id));
const findPlayer=name=>players.find(p=>keyName(p.full_name)===keyName(name)&&p.active) ??
  players.find(p=>keyName(p.full_name)===keyName(name));
const teamHas=(g,team)=>g.home.code===team||g.away.code===team;
const future=(games,now=Date.now())=>games.filter(g=>!g.inactive&&!g.completed&&Date.parse(g.date)>now).sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
const gamesNow=()=>mergeGames(recent.games??[],...Object.values(expandedHistory).map(h=>h.games??[]),calendar.games??[]);
const boxesNow=()=>[...new Map([...(recent.boxes??[]),...Object.values(expandedHistory).flatMap(h=>h.boxes??[])].map(b=>[b.id,b])).values()];
const actions=id=>`<button class="text-button" type="button" data-player="${esc(id)}">${esc(person(id)?.full_name??'Joueur '+id)}</button>`;
const split=value=>String(value??'').split(/[\n,]+/).map(x=>x.trim()).filter(Boolean);
const stamp=value=>value?`<span class="pill">Récupéré ${esc(date(value))}${Date.now()-Date.parse(value)>12*3600e3?' · à actualiser':''}</span>`:'<span class="pill">Source indisponible</span>';
const formatTeam=game=>`${game.away.code} @ ${game.home.code}`;
const currentCardOverrides=()=>resolveCardOverrides(gallery?.cards??[],overrides);
const injuryText=p=>p.injury?.status ? `${p.injury.status} · ${p.injury.official?'NBA':'ESPN'}${p.injuryFresh?' · publié '+date(p.injury.date):' · signal à revérifier'}` :
  p.catalogStatus ? `${p.catalogStatus} · catalogue Sleeper` : 'Statut non confirmé';

function message(text,error=false) {
  status.textContent=text;
  status.classList.toggle('warn',error);
}
function refreshLabel() {
  refreshButton.disabled=refreshRunning;
  refreshButton.textContent=refreshRunning?'Actualisation…':'Actualiser';
}
const leagueKey=()=>profile.league&&profile.manager?`sleeper:${profile.league}:${keyName(profile.manager)}`:null;
const galleryKey=()=>profile.sorare?`sorare:${profile.sorare}`:null;
async function restore() {
  profile=resolveProfile(await saved('profile'));
  overrides=await saved('bonus-overrides')??{};
  rulesUI={...DEFAULT_RULES,...await saved('sorare-form')};
  watch=await saved('watch')??[];
  [league,gallery,nba,calendar,recent,sorare,players]=await Promise.all([
    leagueKey()?saved(leagueKey()):undefined,galleryKey()?saved(galleryKey()):undefined,
    saved('nba'),saved('calendar'),saved('recent'),saved('sorare-boards'),saved('catalog'),
  ]);
  nba??={};calendar??={};recent??={};sorare??={};players=players?.players??[];
}

async function refresh(scope=currentView()) {
  if(refreshRunning) return;
  refreshRunning=true;refreshLabel();message('Récupération des sources…');
  const errors=[];
  const update=async(label,key,promise,assign)=>{
    try {const value=await promise;await save(key,value);assign(value);return value;}
    catch(error) {errors.push(`${label} — ${error.message}`);return undefined;}
  };
  try {
    const wantSleeper=scope!=='sorare', wantSorare=scope==='accueil'||scope==='sorare';
    const sleeperCacheKey=leagueKey(), sorareCacheKey=galleryKey();
    const tasks=[
      update('Calendrier','calendar',datesAround(),v=>calendar=v),
      update('Contexte NBA','nba',nbaContext().then(v=>{if(v.incomplete&&nba.retrievedAt) throw new Error('Résultat précédent conservé');return v;}),v=>nba=v),
      update('Catalogue','catalog',catalog(),v=>players=v.players),
    ];
    if(wantSleeper&&sleeperCacheKey) tasks.push(update('Sleeper',sleeperCacheKey,inputs(profile),v=>{
      if(sleeperCacheKey===leagueKey()) league=v;
    }));
    if(wantSorare) tasks.push(update('Compétitions','sorare-boards',competitions(),v=>sorare=v));
    if(wantSorare&&sorareCacheKey) tasks.push(update('Galerie',sorareCacheKey,sorareGallery(profile.sorare,count=>message(`Sorare · ${count} cartes récupérées…`)),v=>{
      if(sorareCacheKey===galleryKey()) gallery=v;
    }));
    await Promise.all(tasks);
    if(wantSleeper&&calendar.games?.length) {
      const selected=horizonGames('tonight');
      const next=horizonGames('tomorrow');
      const ids=[...new Set([...selected,...next].flatMap(g=>[g.home.id,g.away.id]))];
      if(ids.length) {
        message('Analyse des rotations à partir des boxscores terminés…');
        await update('Historique','recent',history(ids,{limit:20}).then(v=>{
          if(!v.boxes.length || (v.errors>v.gamesRequested/3&&recent.boxes?.length)) throw new Error('Boxscores incomplets');
          return v;
        }),v=>recent=v);
      }
    }
    if(calendar.missing?.length) errors.push(`Calendrier partiel (${calendar.missing.length} dates)`);
    if(recent.errors) errors.push(`${recent.errors} boxscores indisponibles`);
    message(errors.length?errors.join(' · '):'Sources actualisées.',!!errors.length);
  } finally {
    refreshRunning=false;refreshLabel();
    if(!view.contains(document.activeElement)||!document.activeElement?.matches('input, select, textarea')) render();
  }
}

function horizonGames(horizon) {
  const games=future(horizon==='season'?gamesNow():(calendar.games??[]));
  const night=nightKey(Date.now());
  if(horizon==='tonight') return games.filter(g=>nightKey(g.date)===night);
  if(horizon==='tomorrow') return games.filter(g=>nightKey(g.date)===dayInParis(Date.parse(night+'T12:00Z')+DAY));
  if(horizon==='days') return games.filter(g=>Date.parse(g.date)<Date.now()+3*DAY);
  if(horizon==='week') {
    const weekday=new Date(night+'T12:00:00Z').getUTCDay();
    const sunday=dayInParis(Date.parse(night+'T12:00Z')+((7-weekday)%7)*DAY);
    return games.filter(g=>nightKey(g.date)<=sunday);
  }
  return games;
}

function projection(player, game, boxes=boxesNow(), games=gamesNow()) {
  const official=(game?nba.officialByGame?.[dayInNBA(game.date)]:null)??{};
  const injuries={...nba.injuries};
  const team=player.team;
  if(official[team]) {
    const valid=Object.entries(official[team]).filter(([,row])=>row.matchup===`${game.away.code}@${game.home.code}`);
    injuries[team]={...injuries[team],...Object.fromEntries(valid)};
  }
  const result=evaluatePlayer({player,game,boxes,games,scoring:league?.scoring??{},injuries,ranks:nba.standings});
  result.catalogStatus=player.injury;
  return result;
}
function availableProspects(unstable=false) {
  if(!league||!players.length) return [];
  const games=horizonGames(unstable?'tonight':scouting.horizon);
  const allGames=gamesNow(), boxes=boxesNow();
  const owned=new Set(league.rosters.flatMap(r=>r.players.map(String)));
  const byTeam={};
  for(const g of games) for(const t of [g.home,g.away]) (byTeam[t.code]??=[]).push(g);
  return players.filter(p=>p.active&&!owned.has(p.id)&&byTeam[p.team]?.length)
    .map(p=>({...projection(p,byTeam[p.team][0],boxes,allGames),scheduleCount:byTeam[p.team].length}))
    .filter(p=>p.available && p.central!=null && (unstable||!scouting.position||p.positions.includes(scouting.position))
      &&(unstable||scouting.minPotential==='all'||p.highContext>=Number(scouting.minPotential??45)))
    .sort((a,b)=>scouting.sort==='opportunities' ? ((b.signal??0)-(a.signal??0)||b.highContext-a.highContext)
      : scouting.sort==='central' ? b.central-a.central : b.highContext-a.highContext);
}
function scoreCard() {
  if(!league) return cardTitle('Matchup Sleeper','<p>Renseignez votre ligue et votre manager dans les <a href="#parametres">paramètres</a>.</p>');
  const my=league.rosters.find(r=>r.id===league.myId), opp=league.rosters.find(r=>r.id===league.opponent?.roster_id);
  const a=league.current?.points, b=league.opponent?.points;
  const difference=Number.isFinite(a)&&Number.isFinite(b)?number(a-b):'—';
  return `<article class="panel"><div class="row"><h2>Matchup Sleeper</h2>${stamp(league.retrievedAt)}</div>
    <p class="muted">${esc(league.name)} · Semaine ${esc(league.period)}</p><p class="score">${number(a)} – ${number(b)}</p>
    <p>${esc(my?.name)} · ${esc(opp?.name??'Adversaire indisponible')} · Écart ${difference}</p>
    <a href="#sleeper">Voir les effectifs et les scores</a></article>`;
}
const gameList=games=>list(games.map(g=>`<div class="row"><strong>${esc(formatTeam(g))}</strong><time datetime="${esc(g.date)}">${esc(date(g.date))}</time></div>`),'Aucun match futur dans cette période ou calendrier indisponible.');
function opportunityRow(p) {
  const why=[...p.absences.map(a=>`${a.name} · ${a.status}, +${number(a.gain)} min observées (${a.withN}/${a.withoutN})`),
    ...p.scenarios.filter(a=>/out|doubtful|questionable|day.to.day|game.time/i.test(a.status)).map(a=>{
      const repl=a.replacement?` · remplaçant modélisé par poste ${a.replacement.position}, rang ${a.replacement.rank}, +${number(a.projectedGain)} min / +${number(a.projectedFantasyGain)} pts si forfait (hypothèse)`:' · remplaçant non identifié par poste';
      const offense=a.offensiveShare?.conditionalUsageGain!=null?` · usage offensif conditionnel +${number(a.offensiveShare.conditionalUsageGain*100,1)} pts de part (proxy FGA/FTA/TO)`:'';
      const assists=a.offensiveShare?.conditionalAssists!=null?` · +${number(a.offensiveShare.conditionalAssists)} passes projetées conditionnelles`:'';
      return `${a.name} · ${a.status} · ${a.evidence}${repl}${offense}${assists} · source ${a.source}, publié ${date(a.date)}`;
    }),
    ...p.changes,p.efficiencyFactor>1.015?'Défense adverse favorable dans l’échantillon':null,p.paceFactor>1.015?'Pace favorable':null,
    ...(p.matchupSignals??[]).map(x=>`${x.reason} · ${x.evidence}`),
    p.backToBack?'Back-to-back selon calendrier':null,p.restHours!=null?`${number(p.restHours,0)} h de repos`:null,
    p.strengthGap!=null?`Marge récente adverse/propre ${number(p.strengthGap)} · proxy blowout, non probabiliste`:null].filter(Boolean);
  const kind=p.absences.length?'Confirmée · hausse démontrée + historique':p.opportunityType==='ANTICIPATED'?'Anticipée · hypothèse de rôle':'Matchup';
  return `<div class="row">${actions(p.id)} <strong class="num">haut ${number(p.highContext)} · central ${number(p.central)} pts</strong></div>
    <small>${esc(kind)} · plage ${number(p.lowContext)} / ${number(p.central)} / ${number(p.highContext)} · minutes habituelles ${number(p.recentMin)} → projetées ${number(p.minutes)} (${number(p.expectedMinutesGain)} gain) · responsabilités offensives estimées ${p.expectedOffenseGain==null?'—':number(p.expectedOffenseGain*100,1)+' pts de part'} · confiance ${esc(p.confidence)}.</small>
    <small>Records L5/L10/échantillon saison ${number(p.recordL5)} / ${number(p.recordL10)} / ${number(p.seasonRecord)} · hauts observés 45+/50+/60+/70+: ${p.frequencies[45]}/${p.frequencies[50]}/${p.frequencies[60]}/${p.frequencies[70]} sur ${p.seasonSample} matchs chargés; scoring complet ${p.exactScoreSample}/${p.seasonSample} · potentiel ≠ probabilité.</small>
    <small>${p.rotation.promotionIfOut?`Promotion possible au cinq si ${esc(p.rotation.promotionIfOut)} est forfait (hypothèse du modèle). `:''}Cinq ${p.lineup.status==='PROJECTED_FROM_RECENT_BOX'?'probable selon titularisations récentes':'non confirmé'} · ${p.lineup.startedLast5}/${p.lineup.gamesSampled} derniers matchs · ${esc(why.join(' · ')||'Aucune cause confirmée')} · boxscores ESPN récupérés ${esc(date(recent.retrievedAt))}; rapport officiel NBA actualisé ${esc(date(nba.officialPublishedAt))}.</small>`;
}
function lowCards(max=3) {
  if(!gallery) return [];
  const best=new Map();
  const corrected=currentCardOverrides();
  for(const card of gallery.cards) {
    if(!Number.isFinite(card.gameplayTierStars)||card.gameplayTierStars<1||card.gameplayTierStars>max) continue;
    const p=card.basketballPlayer, base=p.nextDailyFixtureProjectedScore??p.nextClassicFixtureProjectedScore;
    if(!Number.isFinite(base)||Date.parse(p.nextGame?.date)<=Date.now()||!p.nextGame?.date) continue;
    const bonus=cardBonus(card,corrected);
    const adjusted=base*(1+(bonus.divination??bonus.classic??0));
    const prior=best.get(p.slug);
    if(!prior||prior.adjusted<adjusted) best.set(p.slug,{card,p,base,adjusted,bonus});
  }
  return [...best.values()].sort((a,b)=>b.adjusted-a.adjusted);
}
function lowList(max=4) {
  return list(lowCards().slice(0,max).map(({card,p,adjusted})=>{
    const player=findPlayer(p.displayName);
    return `<div class="row">${player?actions(player.id):esc(p.displayName)}
      <strong>${number(card.gameplayTierStars)} ★ · ${number(adjusted)} pts</strong></div>`;
  }),'Actualisez la galerie pour trouver des cartes de 1 à 3 étoiles.');
}
function dashboard() {
  const games=horizonGames('tonight');
  const prospects=availableProspects(true);
  const opportunities=chooseOpportunities(prospects);
  const reported=games.flatMap(g=>Object.values(nba.officialByGame?.[dayInNBA(g.date)]??{}).flatMap(Object.values)
    .filter(p=>p.matchup===`${g.away.code}@${g.home.code}`));
  const fromESPN=Object.values(nba.injuries??{}).flatMap(Object.values).filter(p=>
    games.some(g=>teamHas(g,p.team))&&Date.now()-Date.parse(p.date)<=3*DAY);
  const injuries=[...new Map([...fromESPN,...reported].map(p=>[p.team+':'+keyName(p.name),p])).values()]
    .sort((a,b)=>Number(b.official??false)-Number(a.official??false)).slice(0,8);
  const board=sorare.boards?.find(b=>b.slug.startsWith('nba-')&&Date.parse(b.cutOffDate)>Date.now());
  return `<article class="panel hero"><p class="eyebrow">${esc(date(new Date().toISOString()).split(' à ')[0])}</p>
    <h1>Tableau de bord</h1><p>Préparez vos choix Sleeper et Sorare avec les matchs, les rotations et les absences.</p></article>
    <div class="grid stack">${scoreCard()}${cardTitle('Matchs NBA de la nuit',gameList(games))}
    ${cardTitle('Meilleures opportunités',list(opportunities.slice(0,5).map(opportunityRow),'Actualisez les sources pour analyser les rotations.'))}
    ${cardTitle('Candidats Sleeper à vérifier',list(prospects.slice(0,4).map(p=>`<div class="row">${actions(p.id)}<strong>${number(p.central)} pts</strong></div>`),'Aucun candidat projeté.')+'<p class="muted">Joueurs hors rosters. Vérifiez FA ou waiver dans Sleeper.</p>')}
    ${cardTitle('Prochaine Game Week Sorare',board?`<p>GW ${esc(board.gameWeek)} · clôture ${esc(date(board.cutOffDate))}</p><a href="#sorare">Ouvrir Sorare</a>`:'<p>Dates indisponibles.</p>')}
    ${cardTitle('Cartes de 1 à 3 étoiles',lowList())}
    ${cardTitle('Blessures signalées',list(injuries.map(p=>`<strong>${esc(p.name)}</strong> · ${esc(p.status)} <small>${esc(p.team)} · ${p.official?'NBA':'ESPN'} · ${esc(date(p.date))}</small>`))+`<a href="${esc(nba.official??SOURCE.officialInjuries)}" rel="noopener noreferrer" target="_blank">Rapport officiel NBA</a>`)}
    ${cardTitle('À surveiller',list(watch.filter(person).map(actions),'Ajoutez un joueur depuis sa fiche.'))}</div>`;
}

function rosterPanel() {
  if(!league) return '';
  const rosters=league.rosters, my=rosters.find(r=>r.id===league.myId);
  const aligned=new Set((league.current?.starters??my?.starters??[]).map(String));
  const nbaGames=horizonGames('week'), myRows=(my?.players??[]).map(String);
  const remaining=nbaGames.filter(g=>myRows.some(id=>teamHas(g,person(id)?.team))).length;
  const positionCounts=Object.fromEntries(['PG','SG','SF','PF','C'].map(p=>[p,myRows.filter(id=>person(id)?.fantasy_positions?.includes(p)).length]));
  const least=Math.min(...Object.values(positionCounts));
  const sc=league.current?.players_points??{};
  const rows=myRows.map(id=>{
    const p=person(id), team=p?.team;
    const injury=nba.injuries?.[team]?.[keyName(p?.full_name)];
    const game=future(gamesNow()).find(g=>teamHas(g,team));
    return `<tr><td>${actions(id)}<br><small>${esc(p?.fantasy_positions?.join('/')??'')} · ${esc(team??'')}</small></td>
      <td>${aligned.has(id)?'Aligné':'Banc'}<br><small>${esc(injury?.status??p?.injury??'Statut non confirmé')}</small></td>
      <td class="num">${number(sc[id])}</td><td>${game?esc(date(game.date)):'—'}</td></tr>`;
  });
  return `<article class="panel"><h2>Mon effectif</h2>
    <p>${remaining} matchs NBA distincts encore au calendrier cette semaine pour vos joueurs. Profondeur la plus faible · ${esc(Object.keys(positionCounts).filter(p=>positionCounts[p]===least).join(', '))} (${least}).</p>
    <div class="table-wrap"><table><thead><tr><th>Joueur</th><th>Alignement</th><th>Points enregistrés</th><th>Prochain match</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
    <details><summary>Effectifs adverses</summary>${rosters.filter(r=>r!==my).map(r=>`<h3>${esc(r.name)}</h3><div class="chips">${r.players.map(actions).join(' · ')}</div>`).join('')}</details>
    <details><summary>Scoring Sleeper · ${Object.keys(league.scoring).length} règles</summary>
    ${metrics(Object.entries(league.scoring))}</details></article>`;
}

const horizons={tonight:'Cette nuit',tomorrow:'Nuit suivante',days:'Trois prochains jours',week:'Semaine fantasy',season:'Reste de la saison'};
function sleeperPage() {
  const candidates=availableProspects();
  const opportunities=chooseOpportunities(candidates);
  const confirmedOpps=opportunities.filter(p=>p.absences.some(a=>/^out$/i.test(a.status)));
  const anticipatedOpps=opportunities.filter(p=>(p.anticipated||p.changes.length)&&!confirmedOpps.includes(p));
  const matchupOpps=opportunities.filter(p=>p.matchupSignals?.length);
  const ordered=scouting.sort==='opportunities'?[...opportunities,...candidates.filter(p=>!opportunities.some(q=>q.id===p.id))]:candidates;
  const table=ordered.slice(0,25).map(p=>`<tr><td>${actions(p.id)}<br><small>${esc(p.positions.join('/'))} · ${esc(p.team)}</small></td>
    <td class="num"><strong>${number(p.lowContext)} / ${number(p.central)} / ${number(p.highContext)}</strong><br><small>bas / central / haut · standard ${number(p.standard)}</small></td>
    <td class="num">${number(p.recentMin)} → ${number(p.minutes)} min<br><small>gain ${number(p.expectedMinutesGain)} min</small></td>
    <td>${esc(formatTeam(p.game))}<br><small>${esc(date(p.game.date))}${p.scheduleCount>1?` · ${p.scheduleCount} matchs`:''}</small></td>
    <td>${p.lineup.status==='PROJECTED_FROM_RECENT_BOX'?'Cinq probable':'Rotation'} · ${esc(p.role)}<br><small>${esc(injuryText(p))}</small></td>
    <td class="num">${number(p.recordL5)} / ${number(p.recordL10)} / ${number(p.seasonRecord)}<br><small>record L5/L10/chargé</small></td>
    <td>${p.frequencies[45]}/${p.frequencies[50]}/${p.frequencies[60]}/${p.frequencies[70]}<br><small>45+/50+/60+/70+ · ${p.seasonSample} m. · ${Math.round(p.frequencyCoverage*100)} % scoring couvert</small></td></tr>`);
  const my=league?.rosters.find(r=>r.id===league.myId);
  const owned=(my?.players??[]).map(person).filter(p=>p?.team).map(p=>projection(p,future(gamesNow()).find(g=>teamHas(g,p.team))));
  const best=candidates[0];
  const rosterBottom=[...owned].filter(p=>p.played>=6&&Number.isFinite(p.sampleMean)).sort((a,b)=>a.sampleMean-b.sampleMean)[0];
  let movement='Les chiffres actuels ne suffisent pas à comparer le banc et les joueurs hors rosters.';
  if(best&&rosterBottom) {
    movement=best.played>=6&&best.sampleMean>=rosterBottom.sampleMean+3&&best.l10>=rosterBottom.l10+3
      ? `${best.name} mérite une vérification FA/waiver. Comparez au banc avec ${rosterBottom.name} (${number(best.l10)} contre ${number(rosterBottom.l10)} L10) avant toute décision.`
      : `${best.name} est à surveiller. Conservez ${rosterBottom.name} en l’absence d’un avantage stable sur L10 et sur l’échantillon.`;
  }
  return `<h1>Sleeper</h1><p class="muted">Scoring dynamique · Candidats hors rosters · Statut FA/waiver à vérifier dans Sleeper.</p>
    <div class="stack">${scoreCard()}${rosterPanel()}
    <article class="panel"><div class="row"><h2>Scouting</h2>${stamp(recent.retrievedAt)}</div>
    <form id="filters" class="controls"><label>Période<select name="horizon">${Object.entries(horizons).map(([v,l])=>`<option value="${v}" ${v===scouting.horizon?'selected':''}>${l}</option>`).join('')}</select></label>
    <label>Poste<select name="position"><option value="">Tous</option>${['PG','SG','SF','PF','C'].map(p=>`<option ${p===scouting.position?'selected':''}>${p}</option>`).join('')}</select></label>
    <label>Classement<select name="sort"><option value="highupside" ${scouting.sort==='highupside'?'selected':''}>High Upside</option><option value="central" ${scouting.sort==='central'?'selected':''}>Projection centrale</option><option value="opportunities" ${scouting.sort==='opportunities'?'selected':''}>Opportunités</option></select></label>
    <label>Potentiel minimal<select name="minPotential">${[['45','45+'],['50','50+'],['60','60+'],['70','70+'],['all','Tous']].map(([v,l])=>`<option value="${v}" ${String(scouting.minPotential)===v?'selected':''}>${l}</option>`).join('')}</select></label>
    <button type="button" id="load-horizon">Charger l’historique de la période</button></form>
    <p class="muted">${candidates.length} joueurs filtrés par plafond projeté · classement High Upside. Les records et fréquences portent sur ${scouting.horizon==='season'?'l’historique saison chargé (jusqu’à 100 matchs par équipe)':'la fenêtre chargée (jusqu’à 20 matchs par équipe)'}; choisissez « Reste de la saison » puis chargez l’historique pour obtenir le record saisonnier. Scores exacts lorsque le play-by-play ESPN est présent; les champs manquants sont signalés. Le potentiel haut est un scénario empirique, ni le record ni une probabilité.</p>
    <div class="table-wrap"><table><thead><tr><th>Joueur</th><th>Bas / central / haut fantasy</th><th>Minutes habituelles → proj.</th><th>Match</th><th>Cinq &amp; rotation</th><th>Record L5/L10/saison*</th><th>Fréquence 45+/50+/60+/70+</th></tr></thead><tbody>${table.length?table.join(''):'<tr><td colspan="7">Aucun joueur ne dépasse le potentiel minimal sur cette fenêtre avec les données chargées. Modifiez le filtre ou chargez davantage d’historique.</td></tr>'}</tbody></table></div>
    </article>
    ${cardTitle('Opportunités confirmées',list(confirmedOpps.slice(0,6).map(opportunityRow),'Pas de split d’absence confirmé avec échantillon suffisant.'))}
    ${cardTitle('Opportunités anticipées',list(anticipatedOpps.slice(0,8).map(opportunityRow),'Aucun scénario de rotation signalé; une absence nouvelle peut rester non quantifiable.'))}
    ${cardTitle('Opportunités de matchup',list(matchupOpps.slice(0,8).map(opportunityRow),'Contexte pace/défense/repos indisponible ou neutre.'))}
    ${cardTitle('Décisions de roster',`<p>${esc(movement)}</p><p class="muted">Pour un joueur régulier à L10, évaluez sa valeur d’échange avant de le libérer. Aucune valeur de trade confirmée.</p>`)}</div>`;
}

function input(name,label,options={}) {
  const {type='text',help,value=rulesUI[name]??'',extra=''}=options;
  return `<label>${esc(label)}<input name="${esc(name)}" type="${type}" value="${esc(value)}" ${extra}>${help?`<small>${esc(help)}</small>`:''}</label>`;
}
const selected=(a,b)=>a===b?' selected':'';
const option=(v,l,x)=>`<option value="${esc(v)}"${selected(v,x)}>${esc(l)}</option>`;
const choices=(name,label,opts,value=rulesUI[name])=>`<label>${esc(label)}<select name="${esc(name)}">${Object.entries(opts).map(([v,l])=>option(v,l,value)).join('')}</select></label>`;
const rarityLabels={common:'Common / Set',limited:'Limited',rare:'Rare',super_rare:'Super Rare',unique:'Unique'};
function sorarePage() {
  const cards=gallery?.cards??[];
  const inventory=cards.reduce((a,c)=>({...a,[c.rarityTyped]:(a[c.rarityTyped]??0)+1}),{});
  const boards=(sorare.boards??[]).filter(b=>b.slug?.startsWith('nba-')&&Date.parse(b.cutOffDate)>=Date.now());
  if(rulesUI.board&&!boards.some(b=>b.slug===rulesUI.board)) rulesUI.board='';
  const choicesBoard={'':'Compétition manuelle'};
  for(const board of boards) choicesBoard[board.slug]=`GW ${board.gameWeek} · ${board.displayName} · ${board.slug.includes('in_season')?'In-Season':board.slug.split('nba-').at(-1).replaceAll('_',' ')}`;
  const boardInfo=readRules?`<p class="muted">${esc(readRules.displayName)} · GW ${esc(readRules.gameWeek)} · clôture ${esc(date(readRules.cutOffDate))} · ${esc(readRules.format?.title??'')}${readRules.displayedRules?.sumOfAverageScores!=null?' · cap de scores moyens officiel '+esc(readRules.displayedRules.sumOfAverageScores):''}</p>`:'';
  const optimized=lineupResults.map(row=>cardTitle(row.label,`
      <p class="score">${number(row.central)} pts contextualisés</p><p>${number(row.stars)} ★ · haut historique modélisé ${number(row.upside)} pts
    ${row.target==null?'':` · objectif ${number(row.target,0)} · ${row.central>=row.target?'atteint en projection':'écart '+number(row.target-row.central)+' pts'}`}</p>
    ${list(row.cards.map(c=>{const p=c.basketballPlayer,b=c.projection.bonuses, local=findPlayer(p.displayName);
      const ctx=local?projection(local,future(gamesNow()).find(g=>teamHas(g,local.team))):null;
      return `<div class="row">${local?actions(local.id):esc(p.displayName)}<strong>${number(c.projection.central)} pts · ${number(c.gameplayTierStars)} ★</strong></div>
      <small>${esc(c.cardEditionName??c.rarityTyped)} · Divination ${b.divination==null?'—':number(100*b.divination,0)+' %'} · classique ${b.classic==null?'—':number(100*b.classic,1)+' %'}
      · standard ${number(c.projection.standard)} · gain contextuel ${number(c.projection.expectedGain)} · facteur ${number(c.projection.contextFactor,2)} · ${c.projection.gameCount} match(s) modélisé(s)${c.projection.coverage?'':' · couverture partielle'}
      · projection GW Sorare source ${number(c.projection.classicSource)}${ctx?` · minutes ${number(ctx.recentMin)}→${number(ctx.minutes)} · ${ctx.lineup.status==='PROJECTED_FROM_RECENT_BOX'?'cinq probable basé boxscores':'cinq non confirmé'} · modèle Sleeper ${number(ctx.standard)}→${number(ctx.central)} · ${ctx.matchupSignals.map(x=>esc(x.reason)).join('; ')||'aucun facteur matchup étayé'} · contexte du ${esc(date(recent.retrievedAt))}`:' · catalogue Sleeper/contexte indisponible'}</small>`;}))}`)).join('');
  return `<h1>Sorare NBA</h1><p class="muted">Galerie publique · projection standard et contextualisée. Le gain relatif du modèle Sleeper est répercuté avec shrinkage exploratoire de 25 %; cette adaptation n’est pas validée par backtest Sorare et le score Sorare source reste affiché.</p><div class="stack">
    ${cardTitle('Galerie',`<div class="row"><strong>${cards.length} cartes · ${Object.entries(inventory).map(([k,v])=>v+' '+(rarityLabels[k]??k)).map(esc).join(' · ')}</strong>${stamp(gallery?.retrievedAt)}</div>${!gallery?'<p>Renseignez votre pseudo dans les <a href="#parametres">paramètres</a>, puis actualisez.</p>':''}`)}
    <article class="panel"><h2>Optimiseur</h2><form id="optimize">
    <div class="form-grid">${choices('board','Compétition publique',choicesBoard)}
    ${input('manualCompetition','Nom (compétition manuelle)')}${input('manualWeek','Game Week manuelle')}
    ${input('start','Début · heure de Paris',{type:'datetime-local'})}${input('end','Fin · heure de Paris',{type:'datetime-local'})}
    ${input('budget','Budget d’étoiles (vide = sans cap)',{type:'number',extra:'min="1" max="30" step="0.5"'})}
    ${input('slots','Nombre de joueurs',{type:'number',extra:'min="1" max="8" required'})}
    ${input('target','Objectif de points',{type:'number',extra:'min="0" step="0.1"'})}
    ${choices('rarity','Rareté',{'':'Selon la compétition',...rarityLabels})}
    ${choices('aggregation','Score en cas de plusieurs matchs',{best:'Meilleur match',single:'Un match',sum:'Somme · saisie manuelle',average:'Moyenne · saisie manuelle'})}
    ${choices('bonus','Bonus à appliquer',{divination:'Divination',classic:'Classique',none:'Aucun'})}
    ${input('positions','Places · guard, forward, center ou *')}
    ${input('required','Joueurs obligatoires · séparés par des virgules')}
    ${input('favourites','Favoris · séparés par des virgules')}
    ${input('exclude','Joueurs exclus · séparés par des virgules')}
    ${input('used','Cartes engagées · identifiants séparés par des virgules')}</div>
    <label class="checkbox"><input type="checkbox" name="inSeason" ${rulesUI.inSeason?'checked':''}> In-Season uniquement</label>
    ${boardInfo}<p class="muted">Les simulations utilisent les règles saisies et les règles publiques disponibles. Le score de projection Sorare est une donnée distincte du score estimé de la Game Week. Vérifiez l’éligibilité, les engagements et les paliers dans Sorare.</p>
    <button class="primary" type="submit" ${optimizing?'disabled':''}>${optimizing?'Calcul…':'Optimiser'}</button></form></article>
    ${optimized?`<div class="grid">${optimized}</div>`:''}
    ${cardTitle('Pépites par coût',choices('starFilter','Étoiles',{'':'1 à 3','1':'1','1.5':'1,5','2':'2','2.5':'2,5','3':'3'},rulesUI.starFilter??'')+
      list(lowCards().filter(({card})=>!rulesUI.starFilter||card.gameplayTierStars===+rulesUI.starFilter).slice(0,12).map(({card,p,adjusted})=>
        `<div class="row">${findPlayer(p.displayName)?actions(findPlayer(p.displayName).id):esc(p.displayName)}<strong>${number(card.gameplayTierStars)} ★ · ${number(adjusted)} pts</strong></div>
        <small>${esc(date(p.nextGame?.date))} · record récent ${number(Math.max(...(p.rawPlayerGameScores??[]).filter(Number.isFinite)))}</small>`),'Aucune carte avec score exploitable.'))}</div>`;
}

function searchPage() {
  const cards=gallery?.cards??[];
  const corrected=currentCardOverrides();
  const summaries=searchRows.map(p=>{
    const variants=cards.filter(c=>keyName(c.basketballPlayer.displayName)===keyName(p.name));
    const source=variants[0]?.basketballPlayer??p.sorarePublic;
    const withBonuses=variants.map(c=>({c,b:cardBonus(c,corrected)})).sort((a,b)=>(b.b.divination??b.b.classic??-1)-(a.b.divination??a.b.classic??-1));
    const scores=p.history.map(r=>r.score).filter(Number.isFinite);
    const matched=(p.versus?.n??0)>=3, high=scores.length?Math.max(...scores):null;
    const positionContext=p.versus?.profileN>=5 ? `Positions ${p.versus.profile} : ${number(p.versus.allowedPerMinute,2)} pt fantasy/min sur ${p.versus.profileN} lignes.` : '';
    const advice=p.available===false?'Forfait signalé. Actualisez le statut avant le match.':
      p.absences.length?'Le split historique mérite un suivi si le coéquipier manque le match.':
      p.changes.length?'Le rôle évolue. Suivez les minutes et la titularisation avant un changement de roster.':
      p.central!=null?'Utilisez la projection avec le volume habituel et l’historique affiché.':'Échantillon insuffisant pour une recommandation chiffrée.';
    return `<article class="panel"><div class="row"><h2>${esc(p.name)}</h2><button type="button" data-watch="${esc(p.id)}">${watch.includes(p.id)?'Retirer du suivi':'Surveiller'}</button></div>
    <p>${esc(p.team??'Équipe inconnue')} · ${esc(p.positions.join('/'))} · ${esc(p.role)}</p>
    <p>${p.game?esc(formatTeam(p.game)+' · '+date(p.game.date)):'Prochain match indisponible'} · ${esc(injuryText(p))}</p>
    ${metrics([['Standard / contextualisé',number(p.standard)+' / '+number(p.central)],['Gain attendu vs standard',number(p.expectedGain)],['L5 / L10',number(p.l5)+' / '+number(p.l10)],['Moyenne échant.',number(p.sampleMean)+' · '+p.played+' m.'],['Minutes habituelles / proj.',number(p.recentMin)+' / '+number(p.minutes)],
    ['Minutes vs précédent',number(p.delta)],['Sorare · Game Week',number(source?.nextClassicFixtureProjectedScore)],
    ['Sorare · Daily',number(source?.nextDailyFixtureProjectedScore)],
    ['Étoiles',number(variants[0]?.gameplayTierStars??source?.gameplayTierStars)],['40+ / 50+ / 60+',p.upside[40]==null?'—':`${p.upside[40]} / ${p.upside[50]} / ${p.upside[60]}`],
    ['Record L10',number(high)],['Pace estimé',number(p.pace)],['Repos',p.restHours==null?'—':`${number(p.restHours,0)} h${p.backToBack?' · back-to-back':''}`],
    ['Rang adverse Pts pour / contre',p.rank?.offRank?`${p.rank.offRank}/${p.rank.defRank} sur ${p.rank.ranked}`:'—'],
    ['Rating adverse off. / déf.',matched?`${number(p.versus.off)} / ${number(p.versus.def)} · ${p.versus.n} m.`:'—'],
    ['Écart de marges (proxy blowout)',number(p.strengthGap)]])}
    <p class="muted">${esc(p.quality)}${p.missing.length?' · Champs non couverts '+esc(p.missing.join(', ')):''}. ${p.home?'Domicile. ':p.game?'Extérieur. ':''}${esc(positionContext)}</p>
    ${list(p.changes.map(esc),'Aucun changement de rôle étayé.')}
    ${p.scenarios.length?`<details><summary>Scénarios d’absence</summary>${list(p.scenarios.map(a=>`<strong>${esc(a.name)} · ${esc(a.status)}</strong> · avec ${number(a.withMinutes)} min (n=${a.withN}) / sans ${number(a.withoutMinutes)} min (n=${a.withoutN}) · ${esc(a.evidence)}${a.reason?' · '+esc(a.reason):''}`))}</details>`:''}
    ${withBonuses.length?`<details><summary>Mes cartes et bonus</summary>${list(withBonuses.map(({c,b})=>`${esc(c.cardEditionName??c.rarityTyped)} · Divination ${b.divination==null?'—':number(b.divination*100,0)+' %'} · classique ${b.classic==null?'—':number(b.classic*100,1)+' %'}`))}</details>`:''}
    <details><summary>Dix dernières performances observées</summary>${list(p.history.map(row=>`<a href="https://www.espn.com/nba/game/_/gameId/${esc(row.id)}" rel="noopener noreferrer" target="_blank">${esc(date(row.date))}</a>
      · ${number(row.minutes)} min · ${number(row.score)} pts · ${row.starter?'titulaire':'banc'}`))}</details>
    <p>${esc(advice)}</p></article>`;
  });
  return `<h1>Recherche et comparaison</h1><p class="muted">Un à trois noms. Les performances sont chargées depuis les boxscores de leur équipe actuelle.</p>
    <div class="stack"><form id="player-search" class="panel controls">
    ${[0,1,2].map(i=>input('player'+i,`Joueur ${i+1}${i?' · facultatif':''}`,{value:searchRows[i]?.name??'',extra:'list="player-list" autocomplete="off"'})).join('')}
    <datalist id="player-list">${players.filter(p=>p.active).map(p=>`<option value="${esc(p.full_name)}"></option>`).join('')}</datalist>
    <button type="submit" class="primary" ${searchRunning?'disabled':''}>${searchRunning?'Collecte…':'Analyser'}</button></form>
    <div class="compare">${summaries.join('')}</div></div>`;
}

function settings() {
  const text=Object.entries(overrides).map(([k,v])=>`${k} = ${Math.round(v*100)}`).join('\n');
  return `<h1>Paramètres</h1><p class="muted">Les identifiants et préférences sont enregistrés dans le navigateur utilisé.</p>
  <div class="stack"><form class="panel" id="profile"><h2>Mes plateformes</h2><div class="form-grid">
    ${input('league','Identifiant de ligue Sleeper',{value:profile.league??'',extra:'inputmode="numeric" pattern="[0-9]{10,25}" autocomplete="off"'})}
    ${input('manager','Nom du manager Sleeper',{value:profile.manager??'',extra:'autocomplete="off"'})}
    ${input('sorare','Pseudo public Sorare',{value:profile.sorare??'',extra:'autocomplete="off"'})}
    </div><label>Corrections Divination (une ligne « joueur ou identifiant de carte = pourcentage »)
    <textarea name="overrides" rows="4" placeholder="Nom du joueur = 15">${esc(text)}</textarea>
    <small>Si plusieurs versions existent, la correction par nom s’applique à l’édition spéciale la plus élevée. Utilisez l’identifiant de la carte pour cibler une version précise.</small></label>
    <button class="primary" type="submit">Enregistrer</button></form>
    ${cardTitle('Installation', '<p>Sur iPhone ou iPad, ouvrez cette adresse dans Safari, puis touchez Partager → Ajouter à l’écran d’accueil. Sur Mac, dans Safari, choisissez Fichier → Ajouter au Dock.</p>')}
    ${cardTitle('Sources et fraîcheur',`<p>Sleeper ${stamp(league?.retrievedAt)} · Sorare ${stamp(gallery?.retrievedAt)} · calendrier ${stamp(calendar.retrievedAt)} · boxscores ${stamp(recent.retrievedAt)}</p>
      <p><a href="${esc(nba.official??SOURCE.officialInjuries)}" target="_blank" rel="noopener noreferrer">NBA Official Injury Report</a> · ${nba.officialCount?`${nba.officialCount} statuts officiels · ${esc(date(nba.officialPublishedAt))}`:'Lecture officielle indisponible · statuts ESPN si disponibles'} · calendrier et boxscores via ESPN.</p>
      <p>Les seuils observés ne sont pas des probabilités. Les échantillons, le type d’estimation et les sources sont affichés dans les fiches.</p>
      <button id="clear" type="button">Effacer les résultats sur cet appareil</button>`)}
  </div>`;
}

function render() {
  const page=currentView();
  document.querySelectorAll('nav a').forEach(a=>a.hash==='#'+page?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'));
  view.innerHTML={accueil:dashboard,sleeper:sleeperPage,sorare:sorarePage,recherche:searchPage,parametres:settings}[page]();
}

function parisInput(value) {
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value??'')) return NaN;
  const initial=Date.parse(value+'Z');
  const display=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit', minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const candidates=[initial-3600e3,initial-7200e3].filter(t=>display.format(new Date(t)).replace(' ','T').slice(0,16)===value.slice(0,16));
  return candidates.length===1?candidates[0]:NaN;
}
function toParisLocal(value) {
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value)).replace(' ','T');
}
function collectForm(form) {
  return {...rulesUI,...Object.fromEntries(new FormData(form)),inSeason:form.elements.inSeason.checked};
}

async function submitOptimize(form) {
  if(optimizing) return;
  rulesUI=collectForm(form);
  await save('sorare-form',rulesUI);
  lineupResults=[];
  const board=sorare.boards?.find(b=>b.slug===rulesUI.board);
  const start=board?Date.parse(board.startDate):parisInput(rulesUI.start);
  const end=board?Date.parse(board.endDate):parisInput(rulesUI.end);
  if(!gallery?.cards?.length || (!board&&(!rulesUI.manualCompetition.trim()||!rulesUI.manualWeek.trim())) ||
      !Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>14*DAY||end<=Date.now()||
      (board&&Date.parse(board.cutOffDate)<=Date.now())) {
    message('Vérifiez la galerie, la compétition, la Game Week et les dates de la fenêtre.',true);render();return;
  }
  optimizing=true;render();message('Vérification du calendrier et des cartes éligibles…');
  try {
    const schedules=calendar.games?.length?calendar:await datesAround();
    const boardData=readRules?.slug===board?.slug?readRules:board?await boardRules(board.slug).catch(()=>null):null;
    const rarities=boardData?.displayedRules?.rarities?.filter(Boolean)??[];
    if(boardData?.displayedRules?.sumOfAverageScores!=null) {
      throw new Error('Cette compétition impose un cap de scores moyens. Le calcul actuel prend en charge les budgets d’étoiles.');
    }
    const automaticSlots=boardData?.displayedRules?.appearances?.filter(a=>!a.sub).map(a=>a.positions?.length?a.positions:['*']);
    const budget=rulesUI.budget===''?null:Number(rulesUI.budget);
    const slots=Number(rulesUI.slots);
    if(automaticSlots?.length&&automaticSlots.length!==slots) throw new Error(`La règle publique indique ${automaticSlots.length} places.`);
    const positions=split(rulesUI.positions).map(p=>p==='*'||p.startsWith('basketball_')?p:'basketball_'+p);
    const r={start:new Date(start).toISOString(),end:new Date(end).toISOString(),budget,slots,
      target:rulesUI.target===''?null:Number(rulesUI.target),mode:rulesUI.aggregation,bonus:rulesUI.bonus,
      rarity:rulesUI.rarity?(rarities.length&&!rarities.includes(rulesUI.rarity)?[]:[rulesUI.rarity]):rarities,
      inSeason:rulesUI.inSeason||Boolean(board?.slug.includes('in_season')),
      positions:positions.length?positions:automaticSlots,required:split(rulesUI.required),favourites:split(rulesUI.favourites),
      exclude:split(rulesUI.exclude),used:split(rulesUI.used)};
    if(rulesUI.rarity&&rarities.length&&!r.rarity.length) throw new Error('Rareté incompatible avec la règle publique.');
    const schedule=mergeGames(gamesNow(),schedules.games);
    const contexts=new Map();
    const getContext=name=>{
      if(contexts.has(name)) return contexts.get(name);
      const p=findPlayer(name);
      const result=p?projection(p,future(schedule).find(g=>teamHas(g,p.team))):null;
      contexts.set(name,result);
      return result;
    };
    const corrected=currentCardOverrides();
    const cards=gallery.cards.map(c=>({...c,projection:cardProjection(c,r,schedule,getContext(c.basketballPlayer.displayName),corrected)}));
    lineupResults=optimize(cards,r);
    message(lineupResults.length?`${lineupResults.length} objectifs simulés sur ${cards.filter(c=>c.projection).length} cartes projetables.`:'Aucune composition ne satisfait les contraintes saisies.',!lineupResults.length);
  } catch(error) {message(error.message,true);}
  finally {optimizing=false;render();}
}

async function searchNames(names) {
  if(searchRunning) return;
  searchRunning=true; message('Analyse de l’historique NBA…');
  try {
    if(!players.length) players=(await catalog()).players;
    if(!nba.retrievedAt) nba=await nbaContext();
    if(!calendar.games?.length) calendar=await datesAround();
    const chosen=names.map(name=>findPlayer(name)??players.filter(p=>p.active&&keyName(p.full_name).includes(keyName(name))).reduce((a,p)=>[...a,p],[]))
      .map(value=>Array.isArray(value)?value.length===1?value[0]:null:value);
    if(chosen.some(x=>!x)) {
      const missing=names.filter((_,i)=>!chosen[i]);
      throw new Error(`Plusieurs correspondances ou joueur introuvable · ${missing.join(', ')}. Sélectionnez un nom complet.`);
    }
    if(!chosen.length) return;
    const ids=chosen.map(p=>nba.standings?.[p.team]?.id??gamesNow().flatMap(g=>[g.home,g.away]).find(t=>t.code===p.team)?.id);
    const galleryNames=new Set((gallery?.cards??[]).map(c=>keyName(c.basketballPlayer.displayName)));
    const [loaded,sorareRows]=await Promise.all([
      history(ids,{limit:100}),
      Promise.all(chosen.map(p=>galleryNames.has(keyName(p.full_name))?null:sorarePlayer(p.full_name).catch(()=>null))),
    ]);
    expandedHistory.search=loaded;
    const games=gamesNow(), boxes=boxesNow();
    searchRows=chosen.map((p,i)=>({...projection(p,future(games).find(g=>teamHas(g,p.team)),boxes,games),sorarePublic:sorareRows[i]}));
    if(!league) message('Historique chargé. Configurez Sleeper pour calculer les points fantasy de la ligue.');
    else message(`Analyse terminée · ${expandedHistory.search.boxes.length} boxscores · ${expandedHistory.search.errors} indisponibles.`,!!expandedHistory.search.errors);
  } catch(error) {message(error.message,true);}
  finally {searchRunning=false;render();}
}

view.addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.target;
  const data=Object.fromEntries(new FormData(form));
  if(form.id==='player-search') await searchNames([data.player0,data.player1,data.player2].map(v=>v.trim()).filter(Boolean));
  if(form.id==='optimize') await submitOptimize(form);
  if(form.id==='profile') {
    const next={league:data.league.trim(),manager:data.manager.trim(),sorare:data.sorare.trim().toLowerCase()};
    if((next.league&&!next.manager)||(!next.league&&next.manager)|| (next.sorare&&!/^[a-z0-9][a-z0-9_-]{0,130}$/.test(next.sorare))) {
      message('Renseignez les deux champs Sleeper ou un pseudo Sorare valide.',true);return;
    }
    const corrected={};
    for (const row of String(data.overrides??'').split('\n').map(l=>l.trim()).filter(Boolean)) {
      const match=row.match(/^(.+?)\s*=\s*(\d{1,2}(?:[.,]\d+)?)\s*%?$/);
      if(!match||Number(match[2].replace(',','.'))>30) {message('Saisissez les corrections sous la forme « joueur = 15 ».',true);return;}
      const candidate=match[1].trim();
      corrected[candidate.includes('-')&&!candidate.includes(' ')?candidate:keyName(candidate)]=Number(match[2].replace(',','.'))/100;
    }
    const oldLeague=leagueKey(), oldGallery=galleryKey();
    profile=resolveProfile(next);overrides=corrected;
    if(oldLeague!==leagueKey()) league=await saved(leagueKey());
    if(oldGallery!==galleryKey()) gallery=await saved(galleryKey());
    searchRows=[];lineupResults=[];
    await Promise.all([save('profile',profile),save('bonus-overrides',overrides)]);
    message('Réglages enregistrés. Lancez Actualiser pour récupérer vos résultats.');render();
  }
});

view.addEventListener('change',async event=>{
  const target=event.target;
  if(target.form?.id==='filters') {
    scouting=Object.fromEntries(new FormData(target.form));render();
  }
  if(target.name==='starFilter') {
    rulesUI.starFilter=target.value;render();
  }
  if(target.form?.id==='optimize') {
    rulesUI=collectForm(target.form);
    if(target.name==='board') {
      lineupResults=[];readRules=null;
      const board=sorare.boards?.find(b=>b.slug===rulesUI.board);
      if(board) {
        rulesUI={...rulesUI,start:toParisLocal(board.startDate),end:toParisLocal(board.endDate),
          inSeason:board.slug.includes('in_season'),rarity:'',budget:'',bonus:'classic',aggregation:'best'};
        render();
        try {
          const rules=await boardRules(board.slug);
          if(rulesUI.board===board.slug) {
            readRules=rules;
            const count=rules?.displayedRules?.appearances?.filter(x=>!x.sub).length;
            if(count) rulesUI.slots=String(count);
          }
        } catch {message('Règles détaillées indisponibles. Vérifiez la compétition dans Sorare.',true);}
      }
      render();
    }
  }
});

view.addEventListener('click',async event=>{
  const button=event.target.closest('button');
  if(!button) return;
  if(button.dataset.player) {
    const p=person(button.dataset.player);
    if(p){location.hash='recherche';await searchNames([p.full_name]);}
  }
  if(button.dataset.watch) {
    const id=button.dataset.watch;
    watch=watch.includes(id)?watch.filter(p=>p!==id):[...watch,id];
    await save('watch',watch);render();
  }
  if(button.id==='load-horizon') {
    if(refreshRunning) return;
    refreshRunning=true;refreshLabel();button.disabled=true;message('Chargement des équipes et historiques…');
    try {
      if(!calendar.games?.length) calendar=await datesAround();
      if(!nba.retrievedAt) nba=await nbaContext();
      const ids=scouting.horizon==='season'?Object.values(nba.standings??{}).map(t=>t.id):horizonGames(scouting.horizon).flatMap(g=>[g.home.id,g.away.id]);
      expandedHistory[scouting.horizon]=await history(ids,{limit:scouting.horizon==='season'?100:20});
      const result=expandedHistory[scouting.horizon];
      message(`${result.boxes.length} boxscores chargés · ${result.errors} indisponibles.`,!!result.errors);
    } finally {refreshRunning=false;refreshLabel();render();}
  }
  if(button.id==='clear' && confirm('Effacer les réglages, la liste de suivi et les résultats de ce navigateur ?')) {
    await clearCache(); location.reload();
  }
});

refreshButton.addEventListener('click',()=>refresh());
addEventListener('hashchange',()=>{render();window.scrollTo(0,0);});
await restore();render();
if('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(()=>{});
if(navigator.onLine) void refresh('accueil');
else {
  message('Hors ligne · dernier résultat disponible.');
  addEventListener('online',()=>void refresh('accueil'),{once:true});
}
