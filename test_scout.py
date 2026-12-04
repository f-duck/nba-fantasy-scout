#!/usr/bin/env python3
import subprocess
import pytest
import nba_fantasy_scout as scout


def test_sleeper_self_test():
    if not scout.LEAGUE_ID:
        pytest.skip("Set NBA_SCOUT_LEAGUE for the live smoke test")
    p = subprocess.run(["python3", "nba_fantasy_scout.py", "--self-test"],
                       capture_output=True, text=True, timeout=90)
    assert p.returncode == 0, p.stdout + p.stderr


def test_score_stats_uses_all_active_rules_without_inventing_fields():
    total, parts = scout.score_stats({"pts": 20, "reb": 5, "ast": 4, "to": 2},
                                     {"pts": 1, "reb": 1.2, "ast": 1.5, "to": -2, "blk": 3})
    assert total == 28.0
    assert parts == {"pts": 20.0, "reb": 6.0, "ast": 6.0, "to": -4.0}


def test_local_game_date_is_explicitly_europe_paris():
    assert scout.local_game_date("2026-12-03T00:30:00Z") == "2026-12-03"


def test_december_3_et_evening_is_december_4_paris_and_excludes_final_games():
    reference = scout.dt.datetime(2026, 12, 3, 16, 20, tzinfo=scout.PARIS)
    games = [
        {"game_date_utc":"2026-12-03T03:30:00Z", "status":"Final", "home":"LAC", "away":"MIN"},
        {"game_date_utc":"2026-12-04T00:30:00Z", "status":"7:30 pm ET", "home":"MIA", "away":"WAS"},
    ]
    selected = scout.select_evening_games(games, reference)
    assert selected["start_europe_paris"].startswith("2026-12-03T18:00")
    assert selected["end_europe_paris"].startswith("2026-12-04T07:00")
    assert [g["home"] for g in selected["games"]] == ["MIA"]


def test_scoring_map_is_exact_and_bonus_thresholds_are_cumulative():
    scoring = {"ast":1.5,"blk":3.0,"bonus_ast_15p":2.0,"bonus_pt_40p":2.0,"bonus_pt_50p":2.0,
               "bonus_reb_20p":2.0,"dd":1.0,"dreb":0.0,"ff":-2.0,"fga":0.0,"fgm":0.0,"fgmi":0.0,
               "fta":0.0,"ftm":0.0,"ftmi":0.0,"oreb":0.0,"pf":0.0,"plus_minus":0.0,"pts":1.0,
               "reb":1.2,"sp":0.0,"stl":3.0,"td":1.0,"tf":-1.0,"to":-2.0,"tpa":0.0,"tpm":1.0,"tpmi":0.0}
    assert scout.validate_scoring(scoring)["ok"]
    stats = scout.derive_scoring_stats({"points":50,"reboundsTotal":20,"assists":15,"steals":0,"blocks":0,
                                        "turnovers":0,"threePointersMade":0,"threePointersAttempted":0,
                                        "fieldGoalsMade":0,"fieldGoalsAttempted":0,"freeThrowsMade":0,
                                        "freeThrowsAttempted":0,"reboundsOffensive":0,"reboundsDefensive":0,
                                        "foulsPersonal":0,"plusMinusPoints":0})
    assert stats["dd"] == 1 and stats["td"] == 1
    total, parts = scout.score_stats(stats, scoring)
    assert parts["bonus_pt_40p"] == 2 and parts["bonus_pt_50p"] == 2
    assert total == 106.5  # points/rebounds/assists + 4 threshold bonuses + DD + TD


def test_injury_parser_handles_line_wrapped_pdf_fixture():
    entries = scout.parse_injury_text("""Player Name Current Status Reason
Harden,
James
Questionable
Injury/Illness - Illness
Mobley,
Evan
Out
Injury/Illness - Left Great Toe Sprain
""")
    assert entries == [
        {"player": "Harden, James", "status": "Questionable", "reason": "Injury/Illness - Illness"},
        {"player": "Mobley, Evan", "status": "Out", "reason": "Injury/Illness - Left Great Toe Sprain"},
    ]


def test_contextual_projection_fails_closed_without_verified_context():
    rows = [{"game_date_utc": f"2026-12-{i:02d}", "minutes": "30:00",
             "stats": {"pts": 20}} for i in range(1, 11)]
    result = scout.contextual_projection(rows, {"pts": 1})
    assert result["status"] == "NOT_QUALIFIED_CONTEXT_NOT_VERIFIED"


def test_contextual_projection_uses_minutes_and_non_overlapping_context_once():
    rows = [{"game_date_utc": f"2026-12-{i:02d}", "minutes": "30:00",
             "stats": {"pts": i}} for i in range(1, 11)]
    context = {"verified": True, "minutes_multiplier": 1.1,
               "opponent_multiplier": 0.9, "pace_multiplier": 1.0,
               "blowout_multiplier": 0.95}
    result = scout.contextual_projection(rows, {"pts": 1}, context)
    assert result["status"] == "QUALIFIED_CONTEXTUAL_PROJECTION"
    assert result["components"]["minutes_multiplier"] == 1.1
    assert result["central"] > 0


def test_minutes_parser_accepts_official_nba_duration_format():
    assert round(scout.minutes_to_float("PT25M56.00S"), 4) == round(25 + 56 / 60, 4)


def test_team_aggregates_expose_matchup_ratings_without_inventing_games():
    rows = [
        {"game_id":"g1","team":"AAA","game_date_utc":"2026-12-01T00:00:00Z","minutes":"30:00",
         "stats":{"pts":100,"fga":80,"fta":20,"oreb":10,"to":10}},
        {"game_id":"g1","team":"BBB","game_date_utc":"2026-12-01T00:00:00Z","minutes":"30:00",
         "stats":{"pts":90,"fga":80,"fta":20,"oreb":10,"to":10}},
    ]
    result = scout._game_team_totals(rows, {"pts":1})
    assert len(result) == 2
    assert result[0]["opponent_points"] in (90.0, 100.0)
    assert result[0]["possessions"] == 88.8


def test_backtest_is_point_in_time_and_keeps_players_separate():
    origin = scout.dt.datetime(2026, 1, 1, tzinfo=scout.dt.timezone.utc)
    rows = [{"game_date_utc":(origin + scout.dt.timedelta(days=i)).isoformat(),
             "name":p,"team":"AAA","game_id":str(i),"minutes":"30:00","stats":{"pts":pts}}
            for i in range(35) for p,pts in [("First", 1),("Second", 50)]]
    result = scout.chronological_backtest(rows, {"pts": 1})
    assert result["status"] == "POINT_IN_TIME_FORM_COMPARISON"
    assert result["dates"] == 30
    assert result["journeys"] == 60
    assert result["baseline"]["mae"] == 0
    assert result["minutes_rpm"]["mae"] == pytest.approx(0)


def test_high_upside_sort_keeps_lower_central_higher_ceiling_candidate():
    rows = [
        {"name": "Central", "central": 35, "ceiling": 41},
        {"name": "Upside", "central": 28, "ceiling": 54},
        {"name": "No scenario", "central": 40, "ceiling": None},
    ]
    assert [row["name"] for row in scout.sort_high_upside(rows)] == ["Upside", "Central", "No scenario"]
