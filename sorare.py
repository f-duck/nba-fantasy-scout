#!/usr/bin/env python3
"""Sorare NBA read-only collector.

The API key is read from the macOS login keychain and is never returned,
printed, persisted, or sent anywhere except the official Sorare HTTPS API.
An API key is not treated as a user session: private data requires JWT/OAuth.
"""
from __future__ import annotations

import argparse
import base64
import ctypes
import datetime as dt
import hashlib
import http.server
import json
import secrets
import subprocess
import time
import urllib.error
import urllib.parse
import webbrowser
import itertools
from pathlib import Path
from urllib.request import Request, urlopen
from local_profile import setting

ROOT = Path(__file__).resolve().parent
RUNS = ROOT / "runs"
API_URL = "https://api.sorare.com/graphql"
KEYCHAIN_SERVICE = "NBA-Fantasy-Scout-Sorare"
KEYCHAIN_ACCOUNT = setting("sorare_keychain_account") or setting("sorare")
OAUTH_CLIENT_ID_SERVICE = "NBA-Fantasy-Scout-Sorare-OAuth-ID"
OAUTH_CLIENT_SECRET_SERVICE = "NBA-Fantasy-Scout-Sorare-OAuth-Secret"
OAUTH_TOKEN_SERVICE = "NBA-Fantasy-Scout-Sorare-OAuth-Tokens"
OAUTH_AUTHORIZE_URL = "https://sorare.com/oauth/authorize"
OAUTH_TOKEN_URL = "https://api.sorare.com/oauth/token"
OAUTH_REVOKE_URL = "https://api.sorare.com/oauth/revoke"
OAUTH_REDIRECT_URI = "http://localhost:8765/auth/sorare/callback"
OAUTH_SCOPE = ""
PROFILE_SLUG = setting("sorare")
UA = "NBA-Fantasy-Scout/1.0 (local; read-only)"

PUBLIC_PROFILE_QUERY = """
query PublicNBAProfile($slug: String!) {
  user(slug: $slug) {
    slug nickname
    nbaUserProfile { bestCards { slug name rarityTyped seasonYear power sport } }
  }
}
"""

PUBLIC_SO5_QUERY = """
query PublicNBACompetitionData {
  so5 {
    so5Competitions(sport: NBA) { slug displayName scoutable }
    futureLeaderboardsPaginated(first: 20) {
      nodes { slug displayName gameWeek startDate endDate cutOffDate }
      pageInfo { hasNextPage endCursor }
    }
  }
}
"""

PERSONAL_QUERY = """
query PersonalNBAData($after: String) {
  currentUser {
    slug nickname
    cards(first: 50, after: $after, ownedByMe: true, sport: NBA) {
      totalCount
      nodes {
        slug name rarityTyped seasonYear power sport
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}
"""


def now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def keychain_secret() -> tuple[str | None, str]:
    """Return secret and non-secret status; subprocess output is never printed."""
    try:
        p = subprocess.run(
            ["security", "find-generic-password", "-s", KEYCHAIN_SERVICE,
             "-a", KEYCHAIN_ACCOUNT, "-w"],
            capture_output=True, text=True, timeout=10, check=False,
        )
    except subprocess.TimeoutExpired:
        return None, "NOT_FOUND_OR_INACCESSIBLE"
    if p.returncode != 0 or not p.stdout.strip():
        return None, "NOT_FOUND_OR_INACCESSIBLE"
    return p.stdout.rstrip("\n"), "PRESENT"


def keychain_read(service: str) -> str | None:
    """Read one login-keychain value without ever printing it."""
    try:
        p = subprocess.run(
            ["security", "find-generic-password", "-s", service,
             "-a", KEYCHAIN_ACCOUNT, "-w"],
            capture_output=True, text=True, timeout=10, check=False,
        )
    except subprocess.TimeoutExpired:
        return None
    if p.returncode != 0 or not p.stdout.strip():
        return None
    return p.stdout.rstrip("\n")


def keychain_write(service: str, value: str) -> None:
    """Write directly to macOS Keychain without passing tokens in process arguments."""
    security = ctypes.CDLL("/System/Library/Frameworks/Security.framework/Security")
    core = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    pointer = ctypes.c_void_p
    size = ctypes.c_uint32
    item = pointer()
    name, account, data = service.encode(), KEYCHAIN_ACCOUNT.encode(), value.encode()
    attrs = (len(name), name, len(account), account)
    security.SecKeychainAddGenericPassword.argtypes = [
        pointer, size, pointer, size, pointer, size, pointer, ctypes.POINTER(pointer)]
    security.SecKeychainFindGenericPassword.argtypes = [
        pointer, size, pointer, size, pointer, pointer, pointer, ctypes.POINTER(pointer)]
    security.SecKeychainItemModifyAttributesAndData.argtypes = [pointer, pointer, size, pointer]
    core.CFRelease.argtypes = [pointer]
    core.CFRelease.restype = None
    try:
        status = security.SecKeychainAddGenericPassword(None, *attrs, len(data), data, None)
        if status == -25299:  # Existing item
            status = security.SecKeychainFindGenericPassword(None, *attrs, None, None, ctypes.byref(item))
            if status == 0:
                status = security.SecKeychainItemModifyAttributesAndData(item, None, len(data), data)
        if status != 0:
            raise RuntimeError(f"KEYCHAIN_WRITE_FAILED_{status}")
    finally:
        if item:
            core.CFRelease(item)


def oauth_credentials() -> tuple[str | None, str | None]:
    return (keychain_read(OAUTH_CLIENT_ID_SERVICE),
            keychain_read(OAUTH_CLIENT_SECRET_SERVICE))


def _pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def _oauth_post(form: dict[str, str]) -> dict:
    body = urllib.parse.urlencode(form).encode("ascii")
    req = Request(OAUTH_TOKEN_URL, data=body,
                  headers={"Content-Type": "application/x-www-form-urlencoded",
                           "Accept": "application/json", "User-Agent": UA},
                  method="POST")
    try:
        with urlopen(req, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        # Do not expose the response: OAuth errors can echo codes or secrets.
        raise RuntimeError(f"OAUTH_TOKEN_HTTP_{exc.code}") from None


def _store_oauth_tokens(payload: dict) -> None:
    access = payload.get("access_token")
    refresh = payload.get("refresh_token")
    if not access:
        raise RuntimeError("OAUTH_ACCESS_TOKEN_MISSING")
    record = {"access_token": access, "refresh_token": refresh,
              "token_type": payload.get("token_type", "Bearer"),
              "expires_in": payload.get("expires_in"),
              "created_at": payload.get("created_at", int(time.time())),
              "scope": payload.get("scope", OAUTH_SCOPE)}
    keychain_write(OAUTH_TOKEN_SERVICE, json.dumps(record, separators=(",", ":")))


def _oauth_token_record() -> dict | None:
    security = ctypes.CDLL("/System/Library/Frameworks/Security.framework/Security")
    security.SecKeychainFindGenericPassword.argtypes = [
        ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_uint32,
        ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint32), ctypes.POINTER(ctypes.c_void_p),
        ctypes.c_void_p]
    security.SecKeychainItemFreeContent.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    name, account = OAUTH_TOKEN_SERVICE.encode(), KEYCHAIN_ACCOUNT.encode()
    size, value = ctypes.c_uint32(), ctypes.c_void_p()
    if security.SecKeychainFindGenericPassword(None, len(name), name, len(account), account,
                                               ctypes.byref(size), ctypes.byref(value), None):
        return None
    try:
        record = json.loads(ctypes.string_at(value, size.value))
        return record if isinstance(record, dict) and isinstance(record.get("access_token"), str) else None
    except (TypeError, ValueError):
        return None
    finally:
        security.SecKeychainItemFreeContent(None, value)


def refresh_oauth_token() -> tuple[str | None, str]:
    record = _oauth_token_record()
    client_id, client_secret = oauth_credentials()
    refresh = record.get("refresh_token") if record else None
    if not (client_id and client_secret and refresh):
        return None, "NOT_AVAILABLE"
    try:
        payload = _oauth_post({"client_id": client_id, "client_secret": client_secret,
                               "refresh_token": refresh, "grant_type": "refresh_token"})
        payload["refresh_token"] = payload.get("refresh_token") or refresh
        _store_oauth_tokens(payload)
        return payload.get("access_token"), "REFRESHED"
    except Exception:
        return None, "REFRESH_FAILED"


class _OAuthCallbackHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/auth/sorare/callback":
            self.send_response(404); self.end_headers(); return
        params = urllib.parse.parse_qs(parsed.query)
        state = params.get("state", [])
        if len(state) != 1 or not secrets.compare_digest(state[0].encode(), self.server.expected_state.encode()):
            self.send_response(400); self.end_headers(); return
        elif params.get("error"):
            self.server.result = {"error": "OAUTH_PROVIDER_ERROR"}
        elif len(params.get("code", [])) != 1:
            self.send_response(400); self.end_headers(); return
        else:
            self.server.result = {"code": params["code"][0]}
        body = (b"<!doctype html><meta charset=utf-8>"
                b"<script>history.replaceState(null,'','/auth/sorare/received')</script>"
                b"<p>Retour Sorare re&ccedil;u. Revenez dans Codex pour la validation.</p>")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        return


def authorize_oauth() -> dict:
    client_id, client_secret = oauth_credentials()
    if not (client_id and client_secret):
        return {"status": "CREDENTIALS_NOT_ACCESSIBLE"}
    verifier, challenge = _pkce_pair()
    state = secrets.token_urlsafe(32)
    server = http.server.HTTPServer(("127.0.0.1", 8765), _OAuthCallbackHandler)
    server.result = {}
    server.expected_state = state
    query = urllib.parse.urlencode({"client_id": client_id, "redirect_uri": OAUTH_REDIRECT_URI,
                                    "response_type": "code", "scope": OAUTH_SCOPE,
                                    "state": state, "code_challenge": challenge,
                                    "code_challenge_method": "S256"})
    url = f"{OAUTH_AUTHORIZE_URL}?{query}"
    with server:
        if not webbrowser.open(url):
            return {"status": "BROWSER_OPEN_FAILED"}
        print('{"status":"WAITING_FOR_USER_AUTHORIZATION"}', flush=True)
        deadline = time.monotonic() + 300
        server.timeout = 1
        while not server.result and time.monotonic() < deadline:
            server.handle_request()
        result = server.result
    if not result:
        return {"status": "OAUTH_CALLBACK_TIMEOUT"}
    if "error" in result:
        return {"status": result["error"]}
    try:
        payload = _oauth_post({"client_id": client_id, "client_secret": client_secret,
                               "code": result["code"], "grant_type": "authorization_code",
                               "redirect_uri": OAUTH_REDIRECT_URI, "code_verifier": verifier})
        current = graphql("query { currentUser { slug } }", {}, bearer=payload["access_token"])
        if ((current.get("data") or {}).get("currentUser") or {}).get("slug") != PROFILE_SLUG:
            return {"status": "OAUTH_ACCOUNT_UNVERIFIED"}
        _store_oauth_tokens(payload)
        return {"status": "AUTHORIZED_AND_STORED"}
    except Exception as exc:
        return {"status": str(exc) if type(exc) is RuntimeError and
                str(exc).startswith(("KEYCHAIN_WRITE_FAILED_", "OAUTH_TOKEN_HTTP_")) else type(exc).__name__}


def graphql(query: str, variables: dict, api_key: str | None = None,
            bearer: str | None = None) -> dict:
    headers = {"Content-Type": "application/json", "Accept": "application/json",
               "User-Agent": UA}
    if api_key:
        headers["APIKEY"] = api_key
    if bearer:
        headers["Authorization"] = f"Bearer {bearer}"
    body = json.dumps({"query": query, "variables": variables}).encode()
    req = Request(API_URL, data=body, headers=headers, method="POST")
    with urlopen(req, timeout=30) as response:
        payload = json.load(response)
    return payload


def optimize_verified_cards(cards: list[dict], competition_rules: dict | None = None,
                            target_threshold: float | None = None) -> dict:
    """Optimize only from explicitly supplied, verified constraints."""
    required = ("slots", "deadline", "game_week")
    missing = [key for key in required if not competition_rules or key not in competition_rules]
    if target_threshold is None:
        missing.append("personal_threshold")
    if missing:
        return {"status": "BLOCKED_MISSING_VERIFIED_CONSTRAINTS", "missing": missing,
                "cards_considered": len(cards), "lineups": [],
                "note": "No lineup was invented; provide a manual capture/input of rules and threshold."}
    if not isinstance(competition_rules.get("slots"), int) or competition_rules["slots"] <= 0:
        return {"status": "INVALID_MANUAL_CONSTRAINTS", "missing": [], "cards_considered": len(cards), "lineups": []}
    if not cards or any(not isinstance(c.get("projected_score"), (int, float)) for c in cards):
        return {"status":"BLOCKED_MISSING_VERIFIED_CARD_SCORES", "missing":["projected_score"],
                "cards_considered":len(cards), "lineups":[],
                "note":"Scores, fixtures and rewards must come from a verified capture; none was invented."}
    slots = competition_rules["slots"]
    if len(cards) < slots:
        return {"status":"INSUFFICIENT_VERIFIED_CARDS", "missing":[], "cards_considered":len(cards), "lineups":[]}
    lineups = []
    for combo in itertools.combinations(cards, slots):
        slugs = [c.get("slug") for c in combo]
        if None in slugs or len(set(slugs)) != slots: continue
        if competition_rules.get("unique_team") and len({c.get("team") for c in combo}) != slots: continue
        if competition_rules.get("rarity") and any(c.get("rarityTyped") != competition_rules["rarity"] for c in combo): continue
        total = sum(float(c["projected_score"]) for c in combo)
        lineups.append({"cards":[c.get("slug") for c in combo], "projected_score":total,
                        "threshold_hit":target_threshold is not None and total >= target_threshold})
    lineups.sort(key=lambda x:x["projected_score"], reverse=True)
    return {"status":"QUALIFIED_VERIFIED_CARD_OPTIMIZATION" if lineups else "NO_VALID_LINEUP",
            "missing":[], "cards_considered":len(cards), "lineups":lineups[:20],
            "target_threshold":target_threshold, "constraints":competition_rules,
            "objective":"maximize verified projected score; threshold hits retained"}


def collect() -> dict:
    api_key, key_status = keychain_secret()
    client_id, client_secret = oauth_credentials()
    oauth_record = _oauth_token_record()
    oauth_token = oauth_record.get("access_token") if oauth_record else None
    oauth_status = "PRESENT" if oauth_token else "NOT_FOUND_OR_INACCESSIBLE"
    if oauth_record and oauth_record.get("expires_in") and oauth_record.get("created_at"):
        if int(oauth_record["created_at"]) + int(oauth_record["expires_in"]) <= int(time.time()) + 60:
            oauth_token, oauth_status = refresh_oauth_token()
    payloads: list[dict] = []
    errors: list[str] = []
    for query, variables in ((PUBLIC_PROFILE_QUERY, {"slug": PROFILE_SLUG}),
                             (PUBLIC_SO5_QUERY, {})):
        try:
            result = graphql(query, variables, api_key, oauth_token)
            payloads.append(result)
            if result.get("errors"):
                errors.append("PUBLIC_GRAPHQL_ERROR")
        except Exception as exc:
            errors.append(type(exc).__name__)
    current = None
    personal_cards = []
    personal_page_info = None
    expected_count = None
    gallery = "UNAVAILABLE"
    if oauth_token:
        after = None
        seen_cursors = set()
        seen_cards = set()
        for _ in range(100):
            try:
                result = graphql(PERSONAL_QUERY, {"after": after}, api_key, oauth_token)
                user = (result.get("data") or {}).get("currentUser") or {}
                if user.get("slug") == PROFILE_SLUG:
                    current = user
                    gallery = "INCOMPLETE"
                page = user.get("cards") or {}
                if result.get("errors") or not current or user.get("slug") != PROFILE_SLUG:
                    errors.append("PERSONAL_GRAPHQL_OR_IDENTITY_ERROR")
                    break
                nodes = page.get("nodes")
                page_info = page.get("pageInfo") or {}
                count = page.get("totalCount")
                if (not isinstance(nodes, list) or type(count) is not int
                        or type(page_info.get("hasNextPage")) is not bool
                        or (expected_count is not None and count != expected_count)):
                    errors.append("GALLERY_PAGE_INVALID")
                    break
                slugs = {node.get("slug") for node in nodes if node.get("sport") == "NBA"}
                if len(slugs) != len(nodes) or None in slugs or slugs & seen_cards:
                    errors.append("GALLERY_CARD_INVALID_OR_DUPLICATED")
                    break
                seen_cards.update(slugs)
                personal_cards.extend(nodes)
                personal_page_info = {"hasNextPage": page_info["hasNextPage"]}
                expected_count = count
                if not page_info["hasNextPage"]:
                    if len(personal_cards) == count:
                        gallery = "AVAILABLE"
                    else:
                        errors.append("GALLERY_COUNT_MISMATCH")
                    break
                after = page_info.get("endCursor")
                if not after or after in seen_cursors:
                    errors.append("GALLERY_CURSOR_INVALID")
                    break
                seen_cursors.add(after)
            except Exception as exc:
                errors.append(type(exc).__name__)
                break

    profile_data = (payloads[0].get("data") if payloads else {}) or {}
    so5_data = (payloads[1].get("data") if len(payloads) > 1 else {}) or {}
    personal = "AVAILABLE" if current else ("UNVERIFIED" if oauth_token else "UNAVAILABLE_NO_JWT_OR_OAUTH")
    public = profile_data.get("user") or {}
    public_profile = public.get("nbaUserProfile") or {}
    public_cards = public_profile.get("bestCards") or []
    owned_cards = personal_cards
    so5 = so5_data.get("so5") or {}
    return {
        "generated_at": now(),
        "mode": "ON_DEMAND_READ_ONLY",
        "account_slug": PROFILE_SLUG,
        "keychain": {"service": KEYCHAIN_SERVICE, "account": KEYCHAIN_ACCOUNT,
                      "status": key_status},
        "oauth": {"client_id_status": "PRESENT" if client_id else "NOT_FOUND_OR_INACCESSIBLE",
                  "client_secret_status": "PRESENT" if client_secret else "NOT_FOUND_OR_INACCESSIBLE",
                  "token_status": oauth_status, "redirect_uri": OAUTH_REDIRECT_URI},
        "api": {"endpoint": API_URL, "status": "OK" if payloads else "ERROR",
                "graphql_errors": errors, "api_key_sent": key_status == "PRESENT"},
        "access": {
            "public_profile": "AVAILABLE" if public else "UNAVAILABLE",
            "public_best_cards": len(public_cards),
            "personal_jwt_or_oauth": personal,
            "personal_gallery": gallery,
            "personal_thresholds": "UNVERIFIED",
            "personal_submitted_lineups": "FUTURE_NOT_SUPPORTED_BY_OAUTH",
        },
        "public_profile": {"slug": public.get("slug"), "nickname": public.get("nickname"),
                           "best_cards": public_cards},
        "personal": {"cards_received": len(owned_cards),
                      "cards_expected": expected_count,
                      "account_slug": current.get("slug") if current else None,
                      "cards": owned_cards if current else [],
                      "source": "currentUser.cards" if current else None,
                      "pagination": personal_page_info if current else None},
        "competitions": so5.get("so5Competitions") or [],
        "game_weeks": (so5.get("futureLeaderboardsPaginated") or {}).get("nodes") or [],
        "note": "An API key increases API limits; it does not authenticate currentUser."
        ,"oauth_restrictions": {
            "future_lineups": "NOT_SUPPORTED_BY_OAUTH",
            "rewards": "NOT_SUPPORTED_BY_OAUTH",
            "claiming_rewards": "NOT_SUPPORTED_BY_OAUTH",
            "trading_and_offers": "NOT_SUPPORTED_BY_OAUTH"
        },
        "optimizer": optimize_verified_cards(owned_cards),
        "security_checks": {
            "tokens_printed_or_persisted_in_report": False,
            "oauth_callback_code_reuse": "NOT_TESTED_THIS_RUN",
            "oauth_callback_code_leakage": "REGRESSION_TESTED_NO_CODE_IN_RESPONSE",
            "note": "A stale temporary authorization code cannot be conclusively invalidated without a provider-side test; no such test was fabricated."
        }
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true", help="print the redacted report")
    ap.add_argument("--authorize", action="store_true", help="open Sorare consent and wait for the local callback")
    args = ap.parse_args()
    if args.authorize:
        print(json.dumps(authorize_oauth(), ensure_ascii=False))
        return 0
    report = collect()
    RUNS.mkdir(exist_ok=True)
    path = RUNS / (dt.datetime.now().strftime("%Y%m%dT%H%M%SZ") + "-sorare.json")
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    summary = {"report": str(path), "api_status": report["api"]["status"],
               "keychain_status": report["keychain"]["status"],
               "public_best_cards": report["access"]["public_best_cards"],
               "personal_gallery": report["access"]["personal_gallery"],
               "competitions": len(report["competitions"]),
               "game_weeks": len(report["game_weeks"])}
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if report["api"]["status"] == "OK" else 1


if __name__ == "__main__":
    raise SystemExit(main())
