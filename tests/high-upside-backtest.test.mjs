import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, projectionFor } from '../tools/high-upside-backtest.mjs';

test('daily hit rate uses the strategy ranking, while recall counts every realized target', () => {
  const allDays=[
    {date:'d1',rows:[{actual:55},{actual:10},{actual:50}]},
    {date:'d2',rows:[{actual:20},{actual:60}]},
    {date:'d3',rows:[{actual:15},{actual:49}]},
  ];
  const ranked=[
    {date:'d1',rows:[allDays[0].rows[0],allDays[0].rows[1]]},
    {date:'d2',rows:[allDays[1].rows[0],allDays[1].rows[1]]},
    {date:'d3',rows:[allDays[2].rows[0],allDays[2].rows[1]]},
  ];
  const result=summarize(ranked,allDays);
  assert.equal(result[1].thresholds[45].days_hit,1);
  assert.equal(result[1].thresholds[45].actual_targets,4);
  assert.equal(result[1].thresholds[45].hits,1);
  assert.equal(result[1].thresholds[45].recall,.25);
  assert.equal(result[3].thresholds[45].days_hit,3);
});

test('a later boxscore cannot change a historical pre-match projection', () => {
  const stats=pts=>({pts,reb:4,ast:3,stl:0,blk:0,to:1,tpm:1,dd:0,td:0,
    bonus_pt_40p:0,bonus_pt_50p:0,bonus_reb_20p:0,bonus_ast_15p:0,tf:0,ff:0});
  const boxes=Array.from({length:5},(_,i)=>{
    const date=`2026-11-${String(20+i).padStart(2,'0')}T00:00:00Z`;
    const game={id:`prior-${i}`,date,completed:true,home:{code:'AAA',points:100},away:{code:'BBB',points:95},
      teams:[{code:'AAA',possessions:100,rows:[{key:'testplayer',name:'Test Player',played:true,minutes:30,stats:stats(20+i)}]},
        {code:'BBB',possessions:100,rows:[]}]};
    return game;
  });
  const target={id:'target',date:'2026-12-01T00:00:00Z',completed:true,home:{code:'AAA',points:100},away:{code:'BBB',points:95},
    teams:[{code:'AAA',possessions:100,rows:[]},{code:'BBB',possessions:100,rows:[]}]};
  const side={code:'AAA'};const row={key:'testplayer'};
  const before=projectionFor([...boxes,target],target,side,row);
  const future={id:'future',date:'2026-12-02T00:00:00Z',completed:true,home:{code:'AAA',points:130},away:{code:'BBB',points:90},
    teams:[{code:'AAA',possessions:100,rows:[{key:'testplayer',name:'Test Player',played:true,minutes:40,stats:stats(80)}]},
      {code:'BBB',possessions:100,rows:[]}]};
  const after=projectionFor([...boxes,target,future],target,side,row);
  assert.deepEqual(after,before);
});
