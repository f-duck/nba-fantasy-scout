import test from 'node:test';
import assert from 'node:assert/strict';
import { auditScore, classifyReference } from '../tools/historical-audit.mjs';

test('historical audit applies the active 28-rule scoring without inventing fields', () => {
  const result = auditScore({pts:19, reb:14, ast:4, to:2, stl:1, blk:3, dd:1, td:0,
    bonus_pt_40p:0, bonus_pt_50p:0, bonus_reb_20p:0, bonus_ast_15p:0,
    tpm:0, tpa:1, tf:0, ff:0});
  assert.equal(result.score, 50.8);
  assert.deepEqual(result.missing, []);
});

test('historical audit refuses to call ESPN-only data an exact Sleeper match', () => {
  assert.equal(classifyReference({samePlayer:true, sameTeam:true, sameDate:true,
    statsComplete:true, bonusComplete:true, sleeperGameReference:false}),
    'ESPN_ONLY_SLEEPER_GAME_REFERENCE_UNAVAILABLE');
  assert.equal(classifyReference({samePlayer:true, sameTeam:true, sameDate:false,
    statsComplete:true, bonusComplete:true, sleeperGameReference:true}),
    'JOIN_IDENTITY_OR_DATE_MISMATCH');
  assert.equal(classifyReference({samePlayer:true, sameTeam:true, sameDate:true,
    statsComplete:true, bonusComplete:true, sleeperGameReference:true}),
    'EXACT_MATCH_SCORING_COMPARABLE');
});
