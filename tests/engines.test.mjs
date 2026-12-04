import test from 'node:test';
import assert from 'node:assert/strict';
import { dayInParis, nightKey, fantasy, parseBox, evaluatePlayer, chooseOpportunities, optimize, cardBonus,
  aggregate, cardProjection, resolveCardOverrides } from '../docs/engines.mjs';
import { handle, reportDate } from '../edge/worker.mjs';
import { parseOfficialReport } from '../docs/official-injuries.mjs';
import { DEFAULT_PROFILE, resolveProfile } from '../docs/data.mjs';

test('new and unconfigured devices get the preset; existing alternate accounts survive',()=>{
  assert.deepEqual(resolveProfile(),DEFAULT_PROFILE);
  assert.deepEqual(resolveProfile({league:'',manager:'',sorare:''}),DEFAULT_PROFILE);
  assert.deepEqual(resolveProfile({league:'1234567890',manager:'Other',sorare:'Example'}),
    {league:'1234567890',manager:'Other',sorare:'example'});
  assert.deepEqual(resolveProfile({manager:'Only manager',sorare:'Other'}),
    {...DEFAULT_PROFILE,sorare:'other'});
});

test('France overnight date remains attached to previous scouting evening',()=>{
  assert.equal(dayInParis('2026-12-05T00:30:00Z'),'2026-12-05');
  assert.equal(nightKey('2026-12-05T00:30:00Z'),'2026-12-04');
});

test('dynamic scoring preserves bonus stacking and identifies missing active fields',()=>{
  const game={id:'1',date:'2026-12-02T00:30Z',home:{code:'MIL'},away:{code:'WAS'},completed:true};
  const labels=['MIN','PTS','FG','3PT','FTA','REB','AST','STL','BLK','TO'];
  const athlete={athlete:{displayName:"Kel’el Ware",id:'abc'},starter:true,stats:['35:30','50','16-22','5-8','0','20','15','2','1','2']};
  const payload={boxscore:{players:[{team:{abbreviation:'MIL'},statistics:[{labels,athletes:[athlete]}]}]},
    plays:[{type:{text:'Technical Foul'},participants:[{athlete:{id:'abc'}}]},
      {type:{text:'Flagrant Foul Type 1'},participants:[{athlete:{id:'abc'}}]},
      {type:{text:'Free Throw - Technical'},participants:[{athlete:{id:'abc'}}]}]};
  const row=parseBox(game,payload).teams[0].rows[0];
  assert.equal(row.minutes,35.5);
  assert.equal(row.stats.tf,1);
  assert.equal(row.stats.ff,1);
  assert.equal(parseBox(game,payload).foulStatsAvailable,true);
  assert.equal(row.key,'kelelware');
  assert.equal(row.stats.bonus_pt_40p,1);
  assert.equal(row.stats.bonus_pt_50p,1);
  assert.equal(row.stats.td,1);
  assert.deepEqual(fantasy(row.stats,{pts:1,tpm:1,dd:1,td:1,bonus_pt_40p:2,bonus_pt_50p:2,tf:-1,ff:-2}),
    {score:58,missing:[]});
  const noPbp=parseBox(game,{boxscore:payload.boxscore}).teams[0].rows[0];
  assert.deepEqual(fantasy(noPbp.stats,{ff:-2,tf:-1}),{score:0,missing:['ff','tf']});
});

test('absence split requires recorded inactive rows and excludes future games',()=>{
  const make=(i,minutes,played=true)=>({
    id:String(i),completed:true,date:`2026-11-${i<10?'0':''}${i}T02:00:00Z`,
    home:{code:'MIL',points:100},away:{code:'NYK',points:104},
    teams:[{code:'MIL',possessions:100,rows:[
      {key:'replacement',played:true,minutes,starter:false,stats:{pts:minutes}},
      {key:'starter',played,starter:played,minutes:played?35:0,stats:{pts:20}},
    ]},{code:'NYK',possessions:100,rows:[]}],
  });
  const boxes=[...Array.from({length:6},(_,i)=>make(20+i,i<3?18:26,i<3)),make(29,48)];
  const p=evaluatePlayer({player:{id:1,full_name:'Replacement',team:'MIL'},boxes,scoring:{pts:1},
    injuries:{MIL:{starter:{status:'Out',name:'Starter',date:'2026-11-26T14:00Z'}}},
    now:Date.parse('2026-11-27T14:00Z')});
  assert.equal(p.played,6);
  assert.equal(p.absences[0].gain,8);
  assert.equal(p.absences[0].withoutN,3);
  assert(p.central>p.recentMin);
  assert.equal(p.opportunityType,'HISTORICAL_AND_ANTICIPATED');
  assert.equal(p.expectedGain,p.central-p.standard);
  assert(p.factors.some(x=>x.key==='pace'&&x.sampleN>=0));
  assert.equal(p.seasonRecord,26);
  assert(p.highContext>=p.central);
  assert.equal(p.frequencies[45],0);
  assert.equal(p.frequencies[70],0);
});

test('uncertain starter absence stays a model scenario and is not counted as demonstrated gain',()=>{
  const boxes=Array.from({length:6},(_,i)=>({id:String(i),completed:true,date:`2026-11-${String(i+1).padStart(2,'0')}T02:00:00Z`,
    home:{code:'MIL',points:100},away:{code:'NYK',points:104},teams:[{code:'MIL',possessions:100,rows:[
      {key:'replacement',played:true,minutes:20+i,starter:false,stats:{pts:15}},
      {key:'starter',played:i!==5,starter:i!==5,minutes:i===5?0:35,stats:{pts:20}},
    ]},{code:'NYK',possessions:100,rows:[]}]}));
  const p=evaluatePlayer({player:{id:1,full_name:'Replacement',team:'MIL'},boxes,scoring:{pts:1},
    injuries:{MIL:{starter:{status:'Questionable',name:'Starter',date:'2026-11-06T14:00Z'}}},now:Date.parse('2026-11-07T14:00Z')});
  assert.equal(p.absences.length,0);
  assert.equal(p.anticipated,true);
  assert.equal(p.opportunityType,'ANTICIPATED');
  assert(chooseOpportunities([p]).length===1);
  assert.notEqual(p.minutes,p.recentMin);
  assert.equal(p.expectedGain,p.central-p.standard);
  assert(p.factors.every(x=>typeof x.source==='string'&&Number.isFinite(x.sampleN)));
});

test('new starter absence gets a low-confidence positional rotation estimate without a historical split',()=>{
  const boxes=Array.from({length:5},(_,i)=>({id:String(i),completed:true,date:`2026-11-${String(i+1).padStart(2,'0')}T02:00:00Z`,
    home:{code:'MIL',points:100},away:{code:'NYK',points:104},teams:[{code:'MIL',possessions:100,rows:[
      {key:'replacement',played:true,minutes:20,starter:false,position:'PG',stats:{pts:14,ast:4,fga:12,fta:2,to:1}},
      {key:'backup',played:true,minutes:9,starter:false,position:'PG',stats:{pts:5,ast:1,fga:5,fta:0,to:1}},
      {key:'starter',played:i!==4,minutes:i===4?0:30,starter:i!==4,position:'PG',stats:{pts:20,ast:7,fga:16,fta:4,to:2}},
    ]},{code:'NYK',possessions:100,rows:[]}]}));
  const p=evaluatePlayer({player:{id:1,full_name:'Replacement',team:'MIL',position:'PG',fantasy_positions:['PG']},boxes,
    scoring:{pts:1},injuries:{MIL:{starter:{status:'Out',name:'Starter',date:'2026-11-05T14:00Z',source:'NBA report'}}},
    now:Date.parse('2026-11-06T14:00Z')});
  assert.equal(p.absences.length,0);
  assert.equal(p.anticipated,true);
  assert.equal(p.scenarios[0].replacement.rank,1);
  assert.equal(p.scenarios[0].replacement.position,'PG');
  assert(p.scenarios[0].projectedGain>0);
  assert(p.scenarios[0].offensiveShare.conditionalUsageGain>0);
  assert(p.scenarios[0].offensiveShare.conditionalAssists>0);
  assert(p.minutes>p.recentMin);
  assert.equal(p.confidence,'Faible · absence sans split, minutes modélisées');
});

function card(name,stars,edition,points,position='basketball_guard',suffix='') {
  return {slug:name+suffix,rarityTyped:'common',gameplayTierStars:stars,cardEditionName:edition,power:'1.000',
    anyPositions:[position],basketballPlayer:{slug:name,displayName:name,nextGame:{date:'2026-12-06T01:00Z'},
      nextDailyFixtureProjectedScore:points,nextClassicFixtureProjectedScore:points+5,rawPlayerGameScores:[points-5,points,points+5]}};
}
const rules={start:'2026-12-05T00:00Z',end:'2026-12-07T06:00Z',budget:17,slots:5,target:270,
  mode:'best',bonus:'divination',rarity:['common'],favourites:['Wembanyama','Dončić']};

test('17-star, 270-point recipe uses both 15% editions, assigns slots and never duplicates players',()=>{
  const pool=[
    card('Wembanyama',5,'divination_shiny_variant_1',72,'basketball_center','-a'),
    card('Wembanyama',5,'divination_standard_base',72,'basketball_center','-b'),
    card('Bridges',3,'divination_shiny_variant_1',49,'basketball_forward'),
    card('Dončić',4,'divination_shiny_base',61),
    card('Value guard',2.5,'divination_holo_base',44),
    card('Value forward',2.5,'divination_standard_base',38,'basketball_forward'),
    card('Ineligible',5,'divination_standard_base',100,'basketball_center'),
  ].map(c=>({...c,projection:cardProjection(c,rules)}));
  const positions=[['basketball_center'],['basketball_forward'],['basketball_forward'],['basketball_guard'],['basketball_guard']];
  const results=optimize(pool,{...rules,positions,required:['Wembanyama','Bridges']});
  assert.equal(results.length,4);
  assert.equal(results[0].stars,17);
  assert.equal(results[0].cards.find(c=>c.basketballPlayer.slug==='Wembanyama').slug,'Wembanyama-a');
  assert.equal(results[0].cards.find(c=>c.basketballPlayer.slug==='Bridges').projection.bonuses.divination,.15);
  assert(results[0].central>=270);
  assert.equal(optimize(pool,{...rules,positions,required:['Wembanyama'],used:['Wembanyama-a']})[0].cards.find(c=>c.basketballPlayer.slug==='Wembanyama').slug,'Wembanyama-b');
});

test('Divination ignores classic power and round aggregation uses the chosen rule',()=>{
  const c=card('Miles Bridges',3,'divination_shiny_variant_1',40);
  assert.equal(cardBonus(c).divination,.15);
  assert.equal(cardBonus(c,{milesbridges:.10}).divination,.10);
  assert.equal(cardBonus({...c,rarityTyped:'limited',power:'1.125'}).classic,.125);
  assert.equal(aggregate([20,38],'best'),38);
  assert.equal(aggregate([20,38],'sum'),58);
  assert.equal(aggregate([20,38],'average'),29);
  const matches=[{date:'2026-12-05T01:00Z',home:{code:'CHA'},away:{code:'NYK'}},
    {date:'2026-12-06T01:00Z',home:{code:'CHA'},away:{code:'BOS'}}];
  const result=cardProjection(c,rules,matches,{team:'CHA'});
  assert.equal(result.gameCount,2);
  assert.equal(result.central,46);
  assert.equal(result.classicSource,45);
});

test('a player-level bonus correction leaves cheaper editions and Limited unchanged',()=>{
  const special=card('Miles Bridges',3,'divination_shiny_variant_1',40,'basketball_forward','-special');
  const standard=card('Miles Bridges',3,'divination_standard_base',40,'basketball_forward','-standard');
  const limited={...special,slug:'limited',rarityTyped:'limited',power:'1.050'};
  const overrides=resolveCardOverrides([special,standard,limited],{milesbridges:.14});
  assert.equal(cardBonus(special,overrides).divination,.14);
  assert.equal(cardBonus(standard,overrides).divination,0);
  assert.equal(cardBonus(limited,overrides).divination,null);
});

test('unconfigured Sleeper still shows minutes and omits scoring values',()=>{
  const boxes=[{id:'p',date:'2026-11-25T02:00:00Z',completed:true,
    home:{code:'MIL'},away:{code:'NYK'},teams:[{code:'MIL',rows:[
      {key:'replacement',played:true,minutes:20,starter:false,stats:{pts:15}},
    ]}]}];
  const result=evaluatePlayer({player:{id:1,full_name:'Replacement',team:'MIL'},boxes,now:Date.parse('2026-11-26')});
  assert.equal(result.recentMin,20);
  assert.equal(result.l5,null);
  assert.equal(result.history[0].score,null);
  assert.equal(result.upside[40],null);
});

test('Worker rejects arbitrary queries and sends only predefined read-only methods',async()=>{
  const ok=await handle(new Request('https://worker.test/health'));
  assert.equal(ok.status,200);
  assert.equal((await handle(new Request('https://worker.test/gallery?slug=x%2Fz'))).status,400);
  assert.equal((await handle(new Request('https://worker.test/gallery?slug=demo',{method:'POST'}))).status,405);
  const request=new Request('https://worker.test/gallery?slug=demo&query=mutation');
  const answer=await handle(request,null,(url,options)=>{
    assert.equal(url,'https://api.sorare.com/graphql');
    const body=JSON.parse(options.body);
    assert.deepEqual(body.variables,{slug:'demo',cursor:null});
    assert(!body.query.includes('mutation'));
    return Response.json({data:{user:{slug:'demo'}}});
  });
  assert.equal(answer.status,200);
  assert.equal(answer.headers.get('access-control-allow-origin'),'https://f-duck.github.io');
});

test('NBA report clock is Eastern time, including midnight and afternoon order',()=>{
  assert.equal(reportDate('Injury-Report_2026-12-04_12_45AM.pdf'),'2026-12-04T05:45:00.000Z');
  assert.equal(reportDate('Injury-Report_2026-12-04_04_15AM.pdf'),'2026-12-04T09:15:00.000Z');
  assert.equal(reportDate('Injury-Report_2026-11-02_06_00PM.pdf'),'2026-11-02T23:00:00.000Z');
  assert.equal(reportDate('https://not-nba.test/a.pdf'),null);
});

test('NBA injury rows stay tied to team, matchup and date across pages',()=>{
  const cells=lines=>lines.flatMap(([y,...items])=>items.map(([x,str])=>({str,transform:[10,0,0,10,x,y]})));
  const parsed=parseOfficialReport([{width:842,items:cells([
    [450,[24,'12/04/2026'],[201,'PHI@ATL'],[265,'Philadelphia 76ers'],[426,'Brown, Jaylen'],[587,'Out']],
    [457,[667,'Injury/Illness - Left Hamstring Injury']],
    [443,[667,'Management']],
    [396,[265,'Atlanta Hawks'],[426,'Castro, Rafael'],[587,'Questionable'],[667,'G League - Two-Way']],
  ])},{width:842,items:cells([
    [505,[426,'Gueye, Mouhamed'],[587,'Out'],[667,'Injury/Illness - Foot Fracture']],
    [446,[24,'12/05/2026'],[201,'BOS@DET'],[265,'Boston Celtics'],[667,'NOT YET SUBMITTED']],
  ])}],{url:'https://example.test/fixture.pdf',publishedAt:'2026-12-04T09:15:00Z'});
  assert.deepEqual(parsed.entries.map(row=>[row.name,row.status,row.team,row.gameDay,row.matchup]),[
    ['Jaylen Brown','Out','PHI','2026-12-04','PHI@ATL'],
    ['Rafael Castro','Questionable','ATL','2026-12-04','PHI@ATL'],
    ['Mouhamed Gueye','Out','ATL','2026-12-04','PHI@ATL'],
  ]);
  assert.match(parsed.entries[0].reason,/Management/);
  assert.deepEqual(parsed.pending,[{team:'BOS',gameDay:'2026-12-05',matchup:'BOS@DET'}]);
});
