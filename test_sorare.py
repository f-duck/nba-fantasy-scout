import json
import http.client
import threading
import pytest
import sorare
from unittest.mock import patch


@pytest.fixture(autouse=True)
def isolate_macos_keychain():
    with patch("sorare.oauth_credentials", return_value=(None, None)), \
         patch("sorare._oauth_token_record", return_value=None), \
         patch("sorare.PROFILE_SLUG", "example-scout"):
        yield


def test_callback_passes_code_to_server_only_for_matching_state():
    with sorare.http.server.HTTPServer(("127.0.0.1", 0), sorare._OAuthCallbackHandler) as server:
        server.expected_state = "test-state"
        server.result = {}
        for state, expected_status in (("unrelated", 400), ("test-state", 200)):
            worker = threading.Thread(target=server.handle_request)
            worker.start()
            client = http.client.HTTPConnection(*server.server_address, timeout=2)
            try:
                client.request("GET", f"/auth/sorare/callback?state={state}&code=fake-code")
                response = client.getresponse()
                assert response.status == expected_status
                assert b"fake-code" not in response.read()
                assert server.result == ({} if expected_status == 400 else {"code": "fake-code"})
            finally:
                client.close()
                worker.join(timeout=2)


def test_keychain_secret_is_not_returned_in_report():
    with patch("sorare.keychain_secret", return_value=("secret-value", "PRESENT")), \
         patch("sorare.graphql", side_effect=[
             {"data": {"user": {"slug": "example-scout", "nickname": "Example", "nbaUserProfile": {"bestCards": []}}}},
             {"data": {"so5": {"so5Competitions": [], "futureLeaderboardsPaginated": {"nodes": []}}}},
             {"data": {"currentUser": None}},
         ]):
        report = sorare.collect()
    serialized = json.dumps(report)
    assert "secret-value" not in serialized
    assert report["keychain"]["status"] == "PRESENT"
    assert report["access"]["personal_gallery"] == "UNAVAILABLE"


def test_public_report_shape_without_personal_session():
    with patch("sorare.keychain_secret", return_value=(None, "NOT_FOUND_OR_INACCESSIBLE")), \
         patch("sorare.graphql", side_effect=[
             {"data": {"user": {"slug": "example-scout", "nickname": "Example", "nbaUserProfile": {
                 "bestCards": [{"slug": "card-1"}]}}}},
             {"data": {"so5": {"so5Competitions": [{"slug": "nba"}],
                                  "futureLeaderboardsPaginated": {"nodes": [{"slug": "gw-1"}]}}}},
         ]):
        report = sorare.collect()
    assert report["access"]["public_best_cards"] == 1
    assert report["competitions"] == [{"slug": "nba"}]
    assert report["game_weeks"] == [{"slug": "gw-1"}]
