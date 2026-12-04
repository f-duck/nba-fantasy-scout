/* Read-only ESPN historical audit.  Sleeper does not expose a documented
 * per-game NBA stat endpoint, so this tool never fabricates a Sleeper match
 * reference.  It reports ESPN facts and marks the join as unverified. */
import { parseGame, parseBox, fantasy, keyName, teamCode } from '../docs/engines.mjs';

export const DEFAULT_CUTOFF = '2026-12-05T00:00:00Z';
export const SCORING = Object.freeze({
  ast: 1.5, blk: 3, bonus_ast_15p: 2, bonus_pt_40p: 2, bonus_pt_50p: 2,
  bonus_reb_20p: 2, dd: 1, dreb: 0, ff: -2, fga: 0, fgm: 0, fgmi: 0,
  fta: 0, ftm: 0, ftmi: 0, oreb: 0, pf: 0, plus_minus: 0, pts: 1,
  reb: 1.2, sp: 0, stl: 3, td: 1, tf: -1, to: -2, tpa: 0, tpm: 1, tpmi: 0,
});

export function auditScore(stats, scoring = SCORING) {
  return fantasy(stats, scoring);
}

export function classifyReference({ samePlayer, sameTeam, sameDate, statsComplete, bonusComplete, sleeperGameReference }) {
  if (!samePlayer || !sameTeam || !sameDate) return 'JOIN_IDENTITY_OR_DATE_MISMATCH';
  if (!statsComplete) return 'ESPN_STATS_INCOMPLETE';
  if (!bonusComplete) return 'BONUS_FIELDS_INCOMPLETE';
  if (!sleeperGameReference) return 'ESPN_ONLY_SLEEPER_GAME_REFERENCE_UNAVAILABLE';
  return 'EXACT_MATCH_SCORING_COMPARABLE';
}

async function json(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.json();
}

async function playerGames(player, cutoff) {
  const espnTeam = { UTA: 'utah', WAS: 'wsh', SAS: 'sa' }[teamCode(player.team)] ?? teamCode(player.team).toLowerCase();
  const scheduleUrl = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${espnTeam}/schedule?limit=100`;
  const schedule = await json(scheduleUrl);
  const games = (schedule.events ?? []).map(parseGame).filter(game =>
    game?.completed && !game.inactive && Date.parse(game.date) < Date.parse(cutoff));
  const rows = [];
  for (const game of games) {
    const source = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${game.id}`;
    try {
      const box = parseBox(game, await json(source));
      const side = box.teams.find(team => team.code === teamCode(player.team));
      const row = side?.rows.find(value => keyName(value.name) === keyName(player.name));
      if (!row?.played) continue;
      const scored = auditScore(row.stats);
      rows.push({
        player: row.name, team: side.code, event_id: game.id, date: game.date,
        minutes: row.minutes, stats: row.stats, espn_score: scored.score,
        missing: scored.missing, foul_stats_available: box.foulStatsAvailable,
        source, comparison_status: classifyReference({
          samePlayer: true, sameTeam: true, sameDate: true,
          statsComplete: scored.missing.length === 0,
          bonusComplete: ['dd', 'td', 'bonus_pt_40p', 'bonus_pt_50p', 'bonus_reb_20p', 'bonus_ast_15p'].every(key => Number.isFinite(row.stats[key])),
          sleeperGameReference: false,
        }),
      });
    } catch (error) {
      rows.push({ player: player.name, team: player.team, event_id: game.id, date: game.date,
        source, comparison_status: 'ESPN_SUMMARY_UNAVAILABLE', error: String(error) });
    }
  }
  return { player: player.name, team: teamCode(player.team), schedule_source: scheduleUrl, rows };
}

export async function collectAudit({ cutoff = DEFAULT_CUTOFF, players = [
  { name: 'Ace Bailey', team: 'UTA' },
  { name: 'James Harden', team: 'CLE' },
  { name: 'Anthony Davis', team: 'WAS' },
  { name: 'Buddy Hield', team: 'CHI' },
  { name: 'Devin Vassell', team: 'SAS' },
  { name: 'Kel’el Ware', team: 'MIA' },
  { name: 'Ayo Dosunmu', team: 'CHI' },
] } = {}) {
  const results = [];
  for (const player of players) results.push(await playerGames(player, cutoff));
  return { generated_at: new Date().toISOString(), cutoff, scoring: SCORING,
    sleeper_reference: { status: 'UNAVAILABLE_PER_GAME_REFERENCE', source: 'https://docs.sleeper.com/' },
    players: results };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const output = process.argv[2] ?? 'reports/historical-audit-2026-12-04.json';
  const report = await collectAudit();
  const { mkdir, writeFile } = await import('node:fs/promises');
  await mkdir(output.split('/').slice(0, -1).join('/') || '.', { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
  const rows = report.players.flatMap(player => player.rows);
  console.log(JSON.stringify({ output, players: report.players.length, rows: rows.length,
    exact_sleeper_comparisons: rows.filter(row => row.comparison_status === 'EXACT_MATCH_SCORING_COMPARABLE').length,
    espn_only_rows: rows.filter(row => row.comparison_status.startsWith('ESPN_ONLY')).length }, null, 2));
}
