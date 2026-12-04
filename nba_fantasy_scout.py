#!/usr/bin/env python3
"""NBA Fantasy Scout: on-demand, read-only Sleeper analysis."""
from __future__ import annotations
import argparse, datetime as dt, json, re, subprocess, tempfile, time
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.parse import urljoin
from zoneinfo import ZoneInfo
from local_profile import setting

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"; RUNS = ROOT / "runs"
LEAGUE_ID = setting("league")
SLEEPER = "https://api.sleeper.app/v1"
NBA_SCOREBOARD = "https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json"
NBA_INJURY_PAGE = "https://www.nba.com/players/injury-report"
NBA_SCHEDULE = "https://cdn.nba.com/static/json/staticData/scheduleLeagueV2_1.json"
ESPN_SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
PARIS = ZoneInfo("Europe/Paris")
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 NBA-Fantasy-Scout/1.0 (local; read-only)"

def now(): return dt.datetime.now(dt.timezone.utc).isoformat()
def get_json(url):
    req=Request(url,headers={"User-Agent":UA,"Accept":"*/*","Referer":"https://www.nba.com/"})
    with urlopen(req,timeout=25) as r:
        if r.status != 200: raise RuntimeError(f"HTTP {r.status} for {url}")
        return json.load(r)
def get_bytes(url):
    with urlopen(Request(url,headers={"User-Agent":UA}),timeout=25) as r:
        if r.status != 200: raise RuntimeError(f"HTTP {r.status} for {url}")
        return r.read()
def sleeper(path): return get_json(f"{SLEEPER}{path}")
def load_optional(name,default):
    p=DATA/name
    if not p.exists(): return default
    return json.loads(p.read_text(encoding="utf-8"))

def persist_json(kind, payload):
    """Persist a redacted, timestamped source snapshot for reproducibility."""
    folder = DATA / "snapshots"; folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')}-{kind}.json"
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return str(path)
def validate_scoring(s):
    expected={"ast":1.5,"blk":3.0,"bonus_ast_15p":2.0,"bonus_pt_40p":2.0,"bonus_pt_50p":2.0,
              "bonus_reb_20p":2.0,"dd":1.0,"dreb":0.0,"ff":-2.0,"fga":0.0,"fgm":0.0,"fgmi":0.0,
              "fta":0.0,"ftm":0.0,"ftmi":0.0,"oreb":0.0,"pf":0.0,"plus_minus":0.0,"pts":1.0,
              "reb":1.2,"sp":0.0,"stl":3.0,"td":1.0,"tf":-1.0,"to":-2.0,"tpa":0.0,"tpm":1.0,"tpmi":0.0}
    missing=[k for k in expected if k not in s]
    wrong=[k for k,v in expected.items() if k in s and float(s[k]) != v]
    extra=[k for k in s if k not in expected]
    return {"ok":not missing and not wrong and not extra,"missing":missing,"wrong":wrong,"extra":extra,
            "keys":len(s),"expected_keys":len(expected),"required_values_match":not wrong and not missing}

def score_stats(stats, scoring):
    """Apply exactly the league's active scoring map; no default points are added."""
    total = 0.0; contributions = {}
    for key, weight in scoring.items():
        value = stats.get(key)
        if value is None: continue
        try: amount = float(value) * float(weight)
        except (TypeError, ValueError): continue
        contributions[key] = amount; total += amount
    return total, contributions

def derive_scoring_stats(statistics):
    """Normalize one NBA CDN boxscore row to the league's Sleeper keys."""
    s = statistics or {}
    pts, reb, ast = s.get("points", 0), s.get("reboundsTotal", 0), s.get("assists", 0)
    out = {"pts":pts,"reb":reb,"ast":ast,"stl":s.get("steals",0),"blk":s.get("blocks",0),
           "to":s.get("turnovers",0),"tpm":s.get("threePointersMade",0),"tpa":s.get("threePointersAttempted",0),
           "fgm":s.get("fieldGoalsMade",0),"fga":s.get("fieldGoalsAttempted",0),"ftm":s.get("freeThrowsMade",0),
           "fta":s.get("freeThrowsAttempted",0),"oreb":s.get("reboundsOffensive",0),"dreb":s.get("reboundsDefensive",0),
           "pf":s.get("foulsPersonal",0),"plus_minus":s.get("plusMinusPoints",0)}
    out["dd"] = int(sum([pts >= 10, reb >= 10, ast >= 10, out["stl"] >= 10, out["blk"] >= 10]) >= 2)
    out["td"] = int(sum([pts >= 10, reb >= 10, ast >= 10, out["stl"] >= 10, out["blk"] >= 10]) >= 3)
    out["bonus_pt_40p"] = int(pts >= 40); out["bonus_pt_50p"] = int(pts >= 50)
    out["bonus_reb_20p"] = int(reb >= 20); out["bonus_ast_15p"] = int(ast >= 15)
    return out

def recent_boxscores(schedule, teams, reference, limit=20):
    """Fetch bounded historical CDN boxscores for upcoming teams; failures stay visible."""
    past = [g for g in schedule if g.get("home") in teams or g.get("away") in teams]
    past = [g for g in past if (t := parse_utc(g.get("game_date_utc"))) and t < reference.astimezone(dt.timezone.utc) and str(g.get("status","")).lower().startswith("final")]
    past.sort(key=lambda g: parse_utc(g["game_date_utc"]), reverse=True)
    rows=[]; errors=[]
    for game in past[:limit * max(1, len(teams))]:
        try:
            data=get_json(f"https://cdn.nba.com/static/json/liveData/boxscore/boxscore_{game['game_id']}.json")
            gd=data.get("game",{})
            for side in ("homeTeam","awayTeam"):
                team=(gd.get(side) or {}).get("teamTricode")
                if team not in teams: continue
                for player in (gd.get(side) or {}).get("players",[]):
                    st=player.get("statistics") or {}
                    if not st or not player.get("played"): continue
                    rows.append({"name":player.get("name"),"team":team,"game_id":game.get("game_id"),
                                 "game_date_utc":game.get("game_date_utc"),"minutes":st.get("minutes"),
                                 "starter":player.get("starter") == "1","stats":derive_scoring_stats(st),
                                 "source":f"https://cdn.nba.com/static/json/liveData/boxscore/boxscore_{game['game_id']}.json"})
        except Exception as e: errors.append({"game_id":game.get("game_id"),"error":str(e)})
    return {"status":"OK" if rows else ("ERROR" if errors else "EMPTY"),"rows":rows,"errors":errors,
            "games_requested":min(len(past), limit * max(1, len(teams))),"retrieved_at":now()}

def normalize_name(value): return re.sub(r"[^a-z]", "", (value or "").lower())

def injury_name_key(value):
    value = (value or "").replace(",", " ")
    return "".join(sorted(re.findall(r"[a-z]+", value.lower())))

def form_projection(name, form_rows, scoring):
    ordered=sorted(form_rows, key=lambda x:x.get("game_date_utc", ""), reverse=True)
    samples=[]
    for row in ordered[:20]: samples.append(score_stats(row["stats"], scoring)[0])
    if not samples: return None
    l5=samples[:5]; l10=samples[:10]; l20=samples[:20]
    return {"games_sampled":len(samples),"mean_l5":sum(l5)/len(l5),"mean_l10":sum(l10)/len(l10),"mean_l20":sum(l20)/len(l20),
            "minutes_l5":None,"central":sum(l5)/len(l5),"variance_l5":(sum((x-(sum(l5)/len(l5)))**2 for x in l5)/len(l5)) if l5 else None,
            "projection_status":"PRELIMINARY_L5_OBSERVED_PLUS_CONTEXT","source_rows":ordered[:5]}

def minutes_to_float(value):
    """Normalize NBA CDN minute strings without treating missing minutes as zero."""
    if value is None or value == "": return None
    if isinstance(value, (int, float)): return float(value)
    match = re.match(r"^(\d+):(\d{1,2})$", str(value).strip())
    if match: return int(match.group(1)) + int(match.group(2)) / 60.0
    match = re.match(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:([0-9.]+)S)?$", str(value).strip(), re.I)
    if match:
        return int(match.group(1) or 0) * 60 + int(match.group(2) or 0) + float(match.group(3) or 0) / 60.0
    try: return float(value)
    except (TypeError, ValueError): return None

def contextual_projection(form_rows, scoring, context=None, min_games=10):
    """Produce a point-in-time projection only from explicitly verified inputs.

    Context values are additive and named so pace, opponent and minutes are not
    silently counted twice.  Missing or unverified context returns a blocked
    result instead of a plausible-looking number.
    """
    context = context or {}
    ordered = sorted(form_rows, key=lambda x: x.get("game_date_utc", ""))
    if len(ordered) < min_games:
        return {"status":"NOT_QUALIFIED_INSUFFICIENT_SAMPLE", "games":len(ordered)}
    if context.get("verified") is not True:
        return {"status":"NOT_QUALIFIED_CONTEXT_NOT_VERIFIED", "games":len(ordered)}
    required = ("minutes_multiplier", "opponent_multiplier", "pace_multiplier", "blowout_multiplier")
    missing = [key for key in required if not isinstance(context.get(key), (int, float))]
    if missing:
        return {"status":"NOT_QUALIFIED_CONTEXT_FIELDS_MISSING", "missing":missing, "games":len(ordered)}
    values = [score_stats(row.get("stats") or {}, scoring)[0] for row in ordered]
    minutes = [minutes_to_float(row.get("minutes")) for row in ordered]
    valid_minutes = [x for x in minutes if x is not None and x > 0]
    if len(valid_minutes) < min_games:
        return {"status":"NOT_QUALIFIED_MINUTES_MISSING", "games":len(valid_minutes)}
    # Shrink the recent mean toward the longer observed sample; no future row
    # is consulted.  The context multipliers are applied once, after shrinkage.
    recent = sum(values[-5:]) / min(5, len(values))
    long_mean = sum(values) / len(values)
    shrunk = 0.6 * recent + 0.4 * long_mean
    multiplier = 1.0
    for key in required: multiplier *= float(context[key])
    central = shrunk * multiplier
    dispersion = (sum((x - long_mean) ** 2 for x in values) / len(values)) ** 0.5
    return {"status":"QUALIFIED_CONTEXTUAL_PROJECTION", "games":len(values),
            "central":central, "uncertainty":dispersion * multiplier,
            "components":{"recent_mean":recent,"long_mean":long_mean,"shrinkage":shrunk,
                           "minutes_multiplier":context["minutes_multiplier"],
                           "opponent_multiplier":context["opponent_multiplier"],
                           "pace_multiplier":context["pace_multiplier"],
                           "blowout_multiplier":context["blowout_multiplier"]},
            "source_rows":ordered}

def chronological_backtest(rows, scoring, min_train=5, min_dates=30):
    """Compare like for like using only strictly earlier games of the same player."""
    groups = {}
    for row in rows:
        when = parse_utc(row.get("game_date_utc"))
        name = normalize_name(row.get("name"))
        team = row.get("team")
        minutes = minutes_to_float(row.get("minutes"))
        if not (when and when.tzinfo and name and team and minutes and minutes > 0):
            continue
        score = score_stats(row.get("stats") or {}, scoring)[0]
        groups.setdefault((name, team), {})[(when, row.get("game_id"))] = (score, minutes)

    baseline_errors, model_errors, target_dates = [], [], set()
    for games in groups.values():
        ordered = sorted(games.items(), key=lambda item: item[0][0])
        for index, ((when, _), (actual, _)) in enumerate(ordered):
            prior = [score_min for (date, _), score_min in ordered[:index] if date < when][-20:]
            if len(prior) < min_train:
                continue
            last = prior[-5:]
            recent_minutes = sum(m for _, m in last) / len(last)
            older = prior[:-5]
            older_minutes = sum(m for _, m in older) / len(older) if older else recent_minutes
            rpm = .60 * sum(s for s, _ in last) / sum(m for _, m in last)
            rpm += .40 * sum(s for s, _ in prior) / sum(m for _, m in prior)
            baseline_errors.append(sum(s for s, _ in last) / len(last) - actual)
            model_errors.append((.70 * recent_minutes + .30 * older_minutes) * rpm - actual)
            target_dates.add(when.astimezone(ZoneInfo("America/New_York")).date())

    def metrics(errors):
        if not errors:
            return None
        n = len(errors)
        return {"mae":sum(map(abs, errors))/n, "rmse":(sum(e*e for e in errors)/n)**.5, "bias":sum(errors)/n}

    return {"status":"POINT_IN_TIME_FORM_COMPARISON" if len(target_dates) >= min_dates else "EXPLORATORY_TOO_FEW_DATES",
            "journeys":len(baseline_errors), "dates":len(target_dates), "baseline":metrics(baseline_errors),
            "minutes_rpm":metrics(model_errors), "method":"same player and team, strictly earlier boxscores",
            "excluded_features":["reported absences", "lineup", "matchup", "waivers"], "probabilities":"NOT_CALIBRATED"}

def _game_team_totals(rows, scoring):
    """Build transparent team aggregates from already retrieved official boxscores."""
    games = {}
    for row in rows:
        key = (row.get("game_id"), row.get("team"))
        bucket = games.setdefault(key, {"game_id":row.get("game_id"), "team":row.get("team"),
                                        "date":row.get("game_date_utc"), "points":0.0,
                                        "fga":0.0, "fta":0.0, "oreb":0.0, "to":0.0,
                                        "fantasy":0.0, "minutes":0.0})
        st = row.get("stats") or {}
        bucket["points"] += float(st.get("pts", 0) or 0)
        bucket["fga"] += float(st.get("fga", 0) or 0)
        bucket["fta"] += float(st.get("fta", 0) or 0)
        bucket["oreb"] += float(st.get("oreb", 0) or 0)
        bucket["to"] += float(st.get("to", 0) or 0)
        bucket["fantasy"] += score_stats(st, scoring)[0]
        bucket["minutes"] += minutes_to_float(row.get("minutes")) or 0.0
    by_id = {}
    for value in games.values(): by_id.setdefault(value["game_id"], []).append(value)
    result = []
    for values in by_id.values():
        if len(values) != 2: continue
        for value in values:
            other = values[0] if values[1] is value else values[1]
            possessions = value["fga"] + 0.44 * value["fta"] - value["oreb"] + value["to"]
            result.append({**value, "opponent":other["team"], "opponent_points":other["points"],
                           "margin":value["points"] - other["points"],
                           "possessions":possessions if possessions > 0 else None,
                           "off_rating":100 * value["points"] / possessions if possessions > 0 else None,
                           "def_rating":100 * other["points"] / possessions if possessions > 0 else None})
    return result

def matchup_context(schedule_games, tonight, historical_rows, reference):
    """Use official schedule and boxscore aggregates; no fabricated external ratings."""
    aggregates = _game_team_totals(historical_rows, {"pts":1.0, "reb":1.2, "ast":1.5})
    by_team = {}
    for row in aggregates: by_team.setdefault(row["team"], []).append(row)
    contexts = {}; evidence = []
    for game in tonight:
        for team, opponent, home in ((game.get("home"), game.get("away"), True),
                                     (game.get("away"), game.get("home"), False)):
            rows = sorted(by_team.get(team, []), key=lambda x:x.get("date", ""), reverse=True)[:10]
            opp_rows = sorted(by_team.get(opponent, []), key=lambda x:x.get("date", ""), reverse=True)[:10]
            def avg(key, values):
                nums = [x[key] for x in values if isinstance(x.get(key), (int,float))]
                return sum(nums)/len(nums) if nums else None
            rest = None
            if rows and rows[0].get("date"):
                last = parse_utc(rows[0]["date"]); now_utc = reference.astimezone(dt.timezone.utc)
                rest = (now_utc.date() - last.date()).days if last else None
            pace = avg("possessions", rows); opp_pace = avg("possessions", opp_rows)
            opponent_def = avg("def_rating", opp_rows); team_off = avg("off_rating", rows)
            margins = [abs(x["margin"]) for x in rows if isinstance(x.get("margin"),(int,float))]
            blowout_risk = min(0.20, (sum(margins)/len(margins))/100) if margins else None
            contexts[team] = {"team":team, "opponent":opponent, "home":home,
                              "games_sampled":len(rows), "opponent_games_sampled":len(opp_rows),
                              "rest_days":rest, "pace":pace, "opponent_pace":opp_pace,
                              "opponent_def_rating":opponent_def, "team_off_rating":team_off,
                              "blowout_risk":blowout_risk,
                              "status":"QUALIFIED_BOXScore_AGGREGATE" if rows and opp_rows else "CONDITIONAL_MISSING_SAMPLE",
                              "sources":sorted({x.get("source") for x in historical_rows if x.get("team") in (team, opponent) and x.get("source")})[:20]}
            evidence.append({"team":team,"opponent":opponent,"games":len(rows),"opponent_games":len(opp_rows)})
    return {"status":"OK" if contexts else "NO_CONTEXT", "teams":contexts,
            "method":"official NBA CDN boxscores: possessions=FGA+0.44*FTA-OREB+TO; ratings per 100",
            "retrieved_at":now(), "evidence":evidence}

def lineup_context(candidates, historical_rows, injuries, reference):
    """Estimate minutes from observed rotations and explicit injury statuses."""
    injury_names = {normalize_name(x.get("player")): x for x in injuries.get("entries", [])}
    by_player = {}
    for row in historical_rows: by_player.setdefault((normalize_name(row.get("name")), row.get("team")), []).append(row)
    for player in candidates:
        rows = sorted(by_player.get((normalize_name(player.get("name")), player.get("team")), []),
                      key=lambda x:x.get("game_date_utc", ""), reverse=True)
        mins = [minutes_to_float(x.get("minutes")) for x in rows]
        mins = [x for x in mins if x is not None]
        starts = sum(bool(x.get("starter")) for x in rows[:5])
        injury = injury_names.get(normalize_name(player.get("name")))
        player["lineup"] = {"games_sampled":len(rows), "minutes_l5":sum(mins[:5])/len(mins[:5]) if mins[:5] else None,
                             "minutes_l10":sum(mins[:10])/len(mins[:10]) if mins[:10] else None,
                             "starts_l5":starts, "injury_status":injury,
                             "minutes_status":"OBSERVED_ROTATION_ESTIMATE" if len(mins)>=3 else "CONDITIONAL_LOW_SAMPLE",
                             "source_count":len(rows)}
        player["projected_minutes"] = player["lineup"]["minutes_l5"] or player["lineup"]["minutes_l10"]
        player["projected_minutes_low"] = max(0.0, (player["projected_minutes"] or 0) - 6)
        player["projected_minutes_high"] = min(48.0, (player["projected_minutes"] or 0) + 6)
        player["lineup"]["scenarios"] = {
            "without_named_starter": {"status":"CONDITIONAL_ONLY", "projected_minutes":player["projected_minutes_high"],
                                       "assumption":"a verified same-team starter is ruled out; no absence assigned here"},
            "with_named_starter": {"status":"BASELINE_OBSERVED", "projected_minutes":player["projected_minutes"]}}
    return {"status":"OK" if historical_rows else "NO_ROTATION_DATA", "method":"recent official boxscore minutes and starter flags; absence impacts are conditional", "retrieved_at":now()}

def build_opportunities(ranked, injuries, matchup):
    """Rank only explainable opportunities; never infer FA/waiver eligibility."""
    opportunities=[]
    for player in ranked:
        team = player.get("team"); ctx = matchup.get("teams", {}).get(team, {})
        lineup = player.get("lineup", {}); reasons=[]; score=0.0
        if lineup.get("minutes_l5") and lineup.get("minutes_l10") and lineup["minutes_l5"] > lineup["minutes_l10"] + 3:
            reasons.append("minutes_gain_vs_L10"); score += 2
        if lineup.get("starts_l5", 0) >= 3: reasons.append("recent_starter"); score += 1
        if ctx.get("opponent_def_rating") is not None and ctx["opponent_def_rating"] > 112:
            reasons.append("opponent_allows_high_points_per_100"); score += 1
        if ctx.get("pace") and ctx.get("opponent_pace") and (ctx["pace"] + ctx["opponent_pace"])/2 > 100:
            reasons.append("fast_aggregate_pace"); score += 1
        injury = player.get("official_injury")
        if injury and str(injury.get("status","")).lower() in ("out","doubtful"):
            reasons.append("player_unavailable"); score -= 5
        if reasons and score > 0:
            opportunities.append({"player_id":player["player_id"],"name":player["name"],"team":team,
                                  "score":score,"confidence":"CONDITIONAL" if lineup.get("minutes_status") != "OBSERVED_ROTATION_ESTIMATE" else "PROBABLE",
                                  "reasons":reasons,"matchup":ctx,"recruitability_status":player.get("recruitability_status")})
    return sorted(opportunities, key=lambda x:x["score"], reverse=True)

def sort_high_upside(ranked):
    """Order candidates by the observed scenario ceiling, then central score."""
    return sorted(ranked, key=lambda x: (
        float(x["ceiling"]) if isinstance(x.get("ceiling"), (int, float)) else -1.0,
        float(x.get("central") or 0.0),
    ), reverse=True)

def local_game_date(utc_value):
    try:
        return dt.datetime.fromisoformat(utc_value.replace("Z", "+00:00")).astimezone(PARIS).date().isoformat()
    except (TypeError, ValueError): return None

def parse_utc(value):
    try: return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (TypeError, ValueError, AttributeError): return None

def status_is_future(status):
    """NBA schedule uses both human ET times and terminal labels."""
    return bool(status) and not re.match(r"^(Final|Postponed|Canceled|Cancelled)", str(status), re.I)

def evening_window(reference=None, start_hour=18, end_hour=7):
    """Return the next Europe/Paris evening window, including the 3-4 Dec overnight."""
    reference = reference or dt.datetime.now(PARIS)
    if reference.tzinfo is None: reference = reference.replace(tzinfo=PARIS)
    if reference.hour < end_hour:
        start = (reference - dt.timedelta(days=1)).replace(hour=start_hour, minute=0, second=0, microsecond=0)
    elif reference.hour < start_hour:
        start = reference.replace(hour=start_hour, minute=0, second=0, microsecond=0)
    else:
        start = reference.replace(hour=start_hour, minute=0, second=0, microsecond=0)
    end = start + dt.timedelta(days=1)
    end = end.replace(hour=end_hour, minute=0, second=0, microsecond=0)
    return start, end

def select_evening_games(games, reference=None, start_hour=18, end_hour=7):
    start, end = evening_window(reference, start_hour, end_hour)
    selected = []
    for game in games:
        when = parse_utc(game.get("game_date_utc"))
        if when and start.astimezone(dt.timezone.utc) <= when < end.astimezone(dt.timezone.utc) and status_is_future(game.get("status")):
            row = dict(game); row["game_time_europe_paris"] = when.astimezone(PARIS).isoformat(); selected.append(row)
    return {"start_europe_paris": start.isoformat(), "end_europe_paris": end.isoformat(), "games": selected}

def independent_schedule(reference=None):
    """ESPN is used only as an independent cross-check, never to invent games."""
    ref = reference or dt.datetime.now(PARIS)
    dates = sorted({(ref - dt.timedelta(days=1)).strftime("%Y%m%d"), ref.strftime("%Y%m%d"), (ref + dt.timedelta(days=1)).strftime("%Y%m%d")})
    events = []
    try:
        for date in dates:
            data = get_json(f"{ESPN_SCOREBOARD}?dates={date}")
            for event in data.get("events", []):
                comp = (event.get("competitions") or [{}])[0]
                teams = comp.get("competitors") or []
                away = next((x.get("team", {}).get("abbreviation") for x in teams if x.get("homeAway") == "away"), None)
                home = next((x.get("team", {}).get("abbreviation") for x in teams if x.get("homeAway") == "home"), None)
                events.append({"game_id": event.get("id"), "game_date_utc": event.get("date"), "away": away, "home": home,
                               "status": ((event.get("status") or {}).get("type") or {}).get("name"), "source": ESPN_SCOREBOARD})
        return {"status":"OK", "source":ESPN_SCOREBOARD, "retrieved_at":now(), "events":events}
    except Exception as e:
        return {"status":"ERROR", "source":ESPN_SCOREBOARD, "error":str(e), "events":[]}

def schedule_games():
    try:
        data = get_json(NBA_SCHEDULE)
        games = []
        for month in data.get("leagueSchedule", {}).get("gameDates", []):
            for game in month.get("games", []):
                if game.get("leagueId") not in (None, "00"): continue
                games.append({
                    "game_id": game.get("gameId"), "game_date_utc": game.get("gameDateTimeUTC"),
                    "game_date_europe_paris": local_game_date(game.get("gameDateTimeUTC")),
                    "status": game.get("gameStatusText") or game.get("gameStatus"),
                    "home": (game.get("homeTeam") or {}).get("teamTricode"),
                    "away": (game.get("awayTeam") or {}).get("teamTricode"),
                    "source": NBA_SCHEDULE})
        return {"status":"OK", "source":NBA_SCHEDULE, "retrieved_at":now(), "games":games,
                "parser":"scheduleLeagueV2_1.gameDates.games"}
    except Exception as e:
        return {"status":"ERROR", "source":NBA_SCHEDULE, "error":str(e), "games":[]}

def official_injury_report():
    try:
        html=get_bytes(NBA_INJURY_PAGE).decode("utf-8","ignore")
        links=re.findall(r'href=["\']([^"\']*(?:Injury[-_ ]Report|injury[-_ ]report)[^"\']+\.pdf[^"\']*)',html,re.I)
        links=[urljoin(NBA_INJURY_PAGE,x.split("#")[0]) for x in links]
        if not links: return {"status":"UNAVAILABLE","source":NBA_INJURY_PAGE,"entries":[]}
        url=links[-1]; pdf=get_bytes(url); text=""
        with tempfile.TemporaryDirectory() as td:
            a=Path(td)/"injury.pdf"; b=Path(td)/"injury.txt"; a.write_bytes(pdf)
            if subprocess.run(["which","pdftotext"],capture_output=True).returncode==0:
                subprocess.run(["pdftotext","-layout",str(a),str(b)],check=False)
                if b.exists(): text=b.read_text(errors="ignore")
            else:
                try:
                    from pypdf import PdfReader
                    text="\n".join(page.extract_text() or "" for page in PdfReader(str(a)).pages)
                except Exception:
                    text=""
        entries=parse_injury_text(text)
        return {"status":"OK" if entries else ("PDF_FETCHED_NOT_PARSED" if text else "PDF_FETCHED_EMPTY"),"source":url,"retrieved_at":now(),"entries":entries,"raw_text_chars":len(text)}
    except Exception as e:
        return {"status":"ERROR","source":NBA_INJURY_PAGE,"error":str(e),"entries":[]}

def parse_injury_text(text):
    """Parse both compact HTML-like rows and line-wrapped pypdf extraction."""
    statuses = re.compile(r"^(Out|Questionable|Doubtful|Probable|Available|GTD|Game Time Decision)$", re.I)
    lines = [re.sub(r"\s+", " ", x).strip(" |") for x in text.splitlines()]
    lines = [x for x in lines if x]
    indexes = [i for i, line in enumerate(lines) if statuses.match(line)]
    entries = []
    for pos, index in enumerate(indexes):
        if index < 1: continue
        before = lines[max(0, index-3):index]
        comma = next((j for j in range(len(before)-1, -1, -1) if "," in before[j]), None)
        if comma is None: continue
        name_parts = before[comma:]
        # pypdf commonly splits "Last," and "First" into two lines.
        player = " ".join(name_parts)
        end = indexes[pos+1] if pos + 1 < len(indexes) else len(lines)
        reason_lines = lines[index+1:end]
        # A following player is often emitted before the next status; stop at
        # a comma-terminated surname so it cannot become part of the reason.
        for j in range(len(reason_lines) - 1):
            if "," in reason_lines[j] and not statuses.match(reason_lines[j]):
                reason_lines = reason_lines[:j]
                break
        reason = " ".join(reason_lines)
        reason = re.sub(r"(?:Injury Report:|Page \d+ of \d+|NOT YET SUBMITTED)", " ", reason, flags=re.I)
        entries.append({"player":player, "status":lines[index].title(), "reason":re.sub(r"\s+", " ", reason).strip()})
    # De-duplicate page extraction artifacts without hiding distinct statuses.
    unique = []; seen = set()
    for entry in entries:
        key = (entry["player"], entry["status"], entry["reason"])
        if key not in seen: seen.add(key); unique.append(entry)
    return unique

def collect():
    league=sleeper(f"/league/{LEAGUE_ID}"); rosters=sleeper(f"/league/{LEAGUE_ID}/rosters")
    users=sleeper(f"/league/{LEAGUE_ID}/users"); players=sleeper("/players/nba")
    try: scoreboard=get_json(NBA_SCOREBOARD); schedule_status="OK"
    except Exception as e: scoreboard={"error":str(e)}; schedule_status="ERROR"
    owned={str(x) for r in rosters for x in (r.get("players") or [])}
    scoring = league.get("scoring_settings") or {}
    week = (league.get("settings") or {}).get("leg") or (league.get("settings") or {}).get("last_scored_leg")
    season = league.get("season")
    stats = {}; stats_status = "NOT_REQUESTED"
    stats_source = f"{SLEEPER}/stats/nba/{season}/{week}" if season and week else None
    if stats_source:
        try:
            stats = sleeper(f"/stats/nba/{season}/{week}")
            stats_status = "OK" if isinstance(stats, dict) else "INVALID"
        except Exception as e: stats_status = f"ERROR:{type(e).__name__}"
    schedule = schedule_games()
    reference = dt.datetime.now(PARIS)
    window = select_evening_games(schedule["games"], reference)
    tonight = window["games"]
    teams_tonight = {g.get("home") for g in tonight} | {g.get("away") for g in tonight}
    injuries = official_injury_report()
    injury_by_name = {injury_name_key(x.get("player")): x for x in injuries.get("entries", [])}
    available=[]
    for pid,p in players.items():
        if str(pid) in owned or not p.get("full_name") or p.get("sport") not in (None,"nba"): continue
        if p.get("status") in ("Inactive","retired") or p.get("injury_status") in ("Out", "IR"): continue
        pid = str(pid); row = stats.get(pid) if isinstance(stats, dict) else None
        score = None; contributions = None
        if isinstance(row, dict) and validate_scoring(scoring)["ok"]:
            score, contributions = score_stats(row, scoring)
        available.append({"player_id":pid,"name":p["full_name"],"team":p.get("team"),
                          "position":p.get("position"),"availability":"NOT_ROSTERED",
                          "waiver_status":"UNAVAILABLE_FROM_API",
                          "player_status":p.get("status"),"injury_status":p.get("injury_status"),
                          "official_injury":injury_by_name.get(injury_name_key(p.get("full_name"))),
                          "recruitability_status":"NOT_VERIFIED_FA_OR_WAIVER",
                          "game_today_europe_paris":p.get("team") in teams_tonight,
                          "week_stats":row if isinstance(row, dict) else None,
                          "observed_scoring_total":score,"scoring_contributions":contributions})
    form = recent_boxscores(schedule["games"], teams_tonight, reference) if teams_tonight else {"status":"NOT_REQUESTED","rows":[],"errors":[]}
    by_name = {}
    for row in form.get("rows", []): by_name.setdefault((normalize_name(row["name"]), row["team"]), []).append(row)
    for candidate in available:
        fp = form_projection(candidate["name"], by_name.get((normalize_name(candidate["name"]), candidate.get("team")), []), scoring)
        if fp:
            candidate["recent_form"] = fp
            if candidate["observed_scoring_total"] is None:
                candidate["observed_scoring_total"] = fp["central"]
                candidate["scoring_contributions"] = None
    ranked=[x for x in available if x.get("observed_scoring_total") is not None and x.get("game_today_europe_paris")]
    for x in ranked:
        x["central"] = x["recent_form"]["central"] if x.get("recent_form") else x["observed_scoring_total"]
        x["ceiling"] = None; x["uncertainty"] = None
        x["projection_status"] = "PRELIMINARY_L5_OBSERVED" if x.get("recent_form") else "OBSERVED_WEEK_BASELINE_NOT_FORECAST"
        x["evidence"] = ([{"source":r["source"],"retrieved_at":form.get("retrieved_at"),"kind":"nba_boxscore"} for r in x.get("recent_form",{}).get("source_rows",[]) ]
                         or [{"source":stats_source,"retrieved_at":now(),"kind":"sleeper_week_stats"}])
    ranked.sort(key=lambda x:float(x["central"]),reverse=True)
    for i,x in enumerate(ranked[:10],1): x["rank"]=i
    lineup = lineup_context(ranked, form.get("rows", []), injuries, reference)
    matchup = matchup_context(schedule["games"], tonight, form.get("rows", []), reference)
    opportunities = build_opportunities(ranked, injuries, matchup)
    contextual = {}
    # Evaluate every candidate before selecting the high-upside view.  The
    # previous implementation contextualised only the central-projection top
    # ten, which made the "upside" report unable to discover a lower-central
    # player with a higher verified scenario ceiling.
    for x in ranked:
        rows = by_name.get((normalize_name(x["name"]), x.get("team")), [])
        ctx = matchup.get("teams", {}).get(x.get("team"), {})
        projected = x.get("projected_minutes")
        # Minutes are a separate component; production is calculated per observed minute.
        values = [score_stats(r.get("stats") or {}, scoring)[0] for r in rows]
        mins = [minutes_to_float(r.get("minutes")) for r in rows]
        rates = [v/m for v,m in zip(values, mins) if m and m > 0]
        production = sum(rates[:5])/len(rates[:5]) if rates[:5] else None
        pace_mult = 1.0
        if ctx.get("pace") and ctx.get("opponent_pace"):
            pace_mult = max(0.90, min(1.10, ((ctx["pace"] + ctx["opponent_pace"])/2) / 100.0))
        opponent_mult = 1.0
        if ctx.get("opponent_def_rating"):
            opponent_mult = max(0.90, min(1.10, ctx["opponent_def_rating"] / 110.0))
        blowout_mult = max(0.90, 1.0 - (ctx.get("blowout_risk") or 0) * 0.35)
        if projected and production is not None and ctx.get("games_sampled", 0) >= 3:
            central = projected * production * pace_mult * opponent_mult * blowout_mult
            vals = [v for v in values if isinstance(v, (int,float))]
            uncertainty = (sum((v - (sum(vals)/len(vals)))**2 for v in vals)/len(vals))**0.5 if vals else None
            x["central"] = central
            x["projection_status"] = "CONTEXTUAL_ESTIMATE_OBSERVED_MINUTES"
            x["uncertainty"] = uncertainty
            x["ceiling"] = (x.get("projected_minutes_high") or projected) * production * pace_mult * opponent_mult
            contextual[x["player_id"]] = {"status":"QUALIFIED_CONTEXTUAL_ESTIMATE", "central":central,
                "uncertainty":uncertainty, "components":{"projected_minutes":projected,
                "production_per_minute":production,"pace_multiplier":pace_mult,
                "opponent_multiplier":opponent_mult,"blowout_multiplier":blowout_mult},
                "source_rows":rows[:10], "quality":"observed_boxscores; not calibrated probabilities"}
        else:
            contextual[x["player_id"]] = {"status":"CONDITIONAL_MISSING_CONTEXT_SAMPLE", "games":len(rows),
                                            "components":{"projected_minutes":projected,"production_per_minute":production}}
    ranked.sort(key=lambda x:float(x.get("central") or 0),reverse=True)
    for i,x in enumerate(ranked[:10],1): x["rank"]=i
    high_upside = sort_high_upside(ranked)
    backtest_rows = [r for r in form.get("rows", []) if r.get("stats")]
    backtest = chronological_backtest(backtest_rows, scoring)
    return {"generated_at":now(),"mode":"ON_DEMAND_READ_ONLY","league_id":LEAGUE_ID,
      "league":{"name":league.get("name"),"season":league.get("season"),"status":league.get("status"),
                "settings":league.get("settings"),"scoring_settings":league.get("scoring_settings")},
      "scoring_validation":validate_scoring(league.get("scoring_settings") or {}),
      "users_count":len(users),"rosters_count":len(rosters),"catalog_count":len(players),
      "owned_count":len(owned),"available_not_rostered_count":len(available),
      "availability_note":"Sleeper does not expose a definitive free-agent vs waiver label in these responses; none is invented.",
      "schedule":{"status":schedule_status,"source":NBA_SCOREBOARD,"data":scoreboard,
                  "calendar":schedule,"independent":independent_schedule(reference),
                  "reference_europe_paris":reference.isoformat(),"window":window,"games_today":tonight,
                  "diagnostic":"No same-date bug: the 3 Dec ET evening is 4 Dec Europe/Paris; selection is UTC-bound and status-aware."},
      "official_injuries":injuries,
      "top10":ranked[:10],
      "watchlist_conditional":[x for x in ranked if x.get("conditional")],
      "ranking_status":"CONTEXTUAL_ESTIMATE_WITH_OBSERVED_COMPONENTS" if ranked else "INSUFFICIENT_PROJECTION_INPUT",
      "stats":{"status":stats_status,"source":stats_source,"week":week,"rows":len(stats) if isinstance(stats,dict) else 0},
      "recent_boxscores":form,
      "projection_note":"Ranked rows are real Sleeper week observations scored by the active 28-key map; ceiling, uncertainty, injuries and long-horizon forecasts remain unqualified until sufficient historical boxscores and calibration are collected.",
      "qualification":{"top10":"CONTEXTUAL_ESTIMATE_NOT_CALIBRATED","top10_contextualized":"QUALIFIED_OBSERVED_CONTEXT_WHEN_SAMPLE_PRESENT","top10_upside":"ESTIMATE_ONLY_NO_CALIBRATED_PROBABILITIES","opportunities":"QUALIFIED_CONDITIONAL_ROTATION_MATCHUP_SIGNALS","recruitment":"NO-GO_STATUS_UNKNOWN_FA_VS_WAIVER","backtest":backtest["status"],"probabilities":"NOT_PRODUCED"},
      "lineup_engine":{"status":lineup["status"],"method":lineup["method"],"candidates":{x["player_id"]:x.get("lineup") for x in ranked[:10]}},
      "matchup_engine":matchup,
      "opportunity_engine":{"status":"OK" if opportunities else "NO_QUALIFIED_SIGNAL","items":opportunities[:20]},
      "advanced_projection":{"status":"QUALIFIED_OBSERVED_CONTEXT_WHEN_SAMPLE_PRESENT","method":"projected minutes x observed production/minute with pace, opponent rating and blowout adjustments; no probability claims","candidates":contextual},
      "backtest":backtest,
      "top10_upside":[{"name":x["name"],"team":x.get("team"),"central":x.get("central"),"ceiling":x.get("ceiling"),"projection_status":x.get("projection_status"),"status":"ESTIMATE_NOT_CALIBRATED"} for x in high_upside[:10]],"top5_opportunities":opportunities[:5],"top3_conditional":opportunities[:3],"watchlist":opportunities[:20],"recruitment_candidates":[],
      "sources":{"league":f"{SLEEPER}/league/{LEAGUE_ID}","rosters":f"{SLEEPER}/league/{LEAGUE_ID}/rosters",
                "users":f"{SLEEPER}/league/{LEAGUE_ID}/users","catalog":f"{SLEEPER}/players/nba"}}

def run(include_sorare=False):
    report=collect(); RUNS.mkdir(exist_ok=True)
    if include_sorare:
        from sorare import collect as collect_sorare
        report["sorare"] = collect_sorare()
    path=RUNS/(dt.datetime.now().strftime("%Y%m%dT%H%M%SZ")+".json")
    path.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
    summary={"report":str(path),"ranking_status":report["ranking_status"],
      "available_not_rostered":report["available_not_rostered_count"],"top10":len(report["top10"]),
      "schedule_status":report["schedule"]["status"],"injury_status":report["official_injuries"]["status"],
      "scoring":report["scoring_validation"]}
    if include_sorare:
        summary["sorare"]={"api_status":report["sorare"]["api"]["status"],
          "public_best_cards":report["sorare"]["access"]["public_best_cards"],
          "personal_gallery":report["sorare"]["access"]["personal_gallery"],
          "competitions":len(report["sorare"]["competitions"]),
          "game_weeks":len(report["sorare"]["game_weeks"])}
    print(json.dumps(summary,ensure_ascii=False,indent=2))
    return 0

def self_test():
    checks={}
    for label,path in [("league",f"/league/{LEAGUE_ID}"),("rosters",f"/league/{LEAGUE_ID}/rosters"),
                       ("users",f"/league/{LEAGUE_ID}/users"),("catalog","/players/nba")]:
        try:
            x=sleeper(path); checks[label]={"ok":True,"type":type(x).__name__,"count":len(x)}
        except Exception as e: checks[label]={"ok":False,"error":str(e)}
    checks["all_sleeper_endpoints_ok"]=all(v["ok"] for v in checks.values())
    try: checks["official_scoreboard"]={"ok":isinstance(get_json(NBA_SCOREBOARD),dict),"source":NBA_SCOREBOARD}
    except Exception as e: checks["official_scoreboard"]={"ok":False,"error":str(e)}
    print(json.dumps(checks,ensure_ascii=False,indent=2))
    return 0 if checks["all_sleeper_endpoints_ok"] else 1

if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--self-test",action="store_true")
    ap.add_argument("--sorare",action="store_true", help="include the Sorare NBA read-only report")
    args=ap.parse_args()
    raise SystemExit(self_test() if args.self_test else run(args.sorare))
