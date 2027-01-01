import re
from datetime import date, datetime, timezone

import pytest

from geoattend.app import create_app
from geoattend.config import Settings
from geoattend.repository import SupabaseRepository

from .conftest import FakeGoogle, login, make_settings
from .test_api import mark
from .test_supabase_repository import FakeResponse, FakeSession


PASSWORD = "made-up test password"


@pytest.fixture
def settings():
    return make_settings(admin_password=PASSWORD, attendance_rate_limit_per_minute=0)


def admin_login(client, username="admin", password=PASSWORD):
    return client.post("/api/admin/login", json={"username": username, "password": password})


def client_for(repo, **overrides):
    return create_app(settings=make_settings(**overrides), repository=repo, google_verifier=FakeGoogle()).test_client()


@pytest.fixture
def admin(client):
    return {"Authorization": f"Bearer {admin_login(client).get_json()['session_token']}"}


@pytest.fixture
def records(client, clock):
    """Alice in on the 24th, Bob outside on the 25th, Alice outside (20 m) on the 26th."""
    for day, token, meters in ((24, "good-token-alice", 4), (25, "good-token-bob", 400), (26, "good-token-alice", 20)):
        clock.dt = datetime(2026, 12, day, 4, 30, tzinfo=timezone.utc)
        mark(client, {"Authorization": f"Bearer {login(client, token)}"}, meters=meters)


def get(client, headers, query=""):
    return client.get(f"/api/admin/attendance{query}", headers=headers)


def test_page_has_its_own_policy_and_others_stay_locked_down(client):
    page = client.get("/admin")
    assert page.status_code == 200 and page.mimetype == "text/html"
    csp = page.headers["Content-Security-Policy"]
    assert "script-src 'self';" in csp and "accounts.google.com" not in csp  # no inline scripts
    assert page.headers["X-Frame-Options"] == "DENY"
    assets = re.findall(r"/static/admin/[^\"]+", page.get_data(as_text=True))
    assert assets  # the built files are committed, so they must be complete
    assert all(client.get(a).status_code == 200 for a in assets)
    assert client.get("/privacy").headers["Content-Security-Policy"].startswith("default-src 'none'; frame-ancestors")


def test_login(client, repo):
    assert admin_login(client).status_code == 200
    wrong = [admin_login(client, password="wrong"), admin_login(client, username="root"), admin_login(client, password=None)]
    assert [(w.status_code, w.get_json()["error"]["message"]) for w in wrong] == [(401, "Wrong username or password.")] * 3
    assert repo.employees == {}  # signing in as an admin does not create an employee


def test_login_attempts_are_limited(client):
    assert [admin_login(client, password="wrong").status_code for _ in range(6)] == [401] * 5 + [429]
    assert admin_login(client).status_code == 429  # even the right password has to wait


@pytest.mark.parametrize("password", ["", "7 chars"])
def test_no_sign_in_without_a_proper_password(repo, password):
    assert admin_login(client_for(repo, admin_password=password), password=password).status_code == 503


@pytest.mark.parametrize("path", ["/api/admin/attendance", "/api/admin/employees"])
def test_data_needs_an_admin_session(client, auth_headers, path):
    assert client.get(path).status_code == 401
    # auth_headers is Alice's *mobile* session: right person, wrong kind of token.
    assert client.get(path, headers=auth_headers).status_code == 401


def test_admin_session_cannot_mark_attendance(client, admin):
    assert mark(client, admin).status_code == 401


def test_eight_characters_are_enough(repo):
    assert admin_login(client_for(repo, admin_password="8 chars!"), password="8 chars!").status_code == 200


def test_changing_the_password_ends_sessions(admin, repo):
    assert get(client_for(repo, admin_password=PASSWORD), admin).status_code == 200
    assert get(client_for(repo, admin_password="another test password"), admin).status_code == 401


def test_lists_everyone_newest_first(client, admin, records):
    data = get(client, admin).get_json()
    assert data["total"] == 3
    assert [r["attendance_date"] for r in data["records"]] == ["2026-12-26", "2026-12-25", "2026-12-24"]
    assert {"employee_name", "timestamp", "latitude", "longitude", "distance_meters"} <= data["records"][0].keys()
    # 20 m: outside the 10 m marking radius, but within the dashboard's 25 m.
    assert [r["near_office"] for r in data["records"]] == [True, False, True]
    assert data["records"][0]["attendance_status"] == "outside_radius"


def test_filters(client, admin, records):
    def days(query):
        return [r["attendance_date"][-2:] for r in get(client, admin, query).get_json()["records"]]

    assert days("?from=2026-12-25") == ["26", "25"]
    assert days("?to=2026-12-25") == ["25", "24"]
    assert days("?from=2026-12-25&to=2026-12-25") == ["25"]
    assert days("?employee=alice@example.com") == ["26", "24"]
    assert days("?employee=alice@example.com&from=2026-12-25") == ["26"]
    assert days("?employee=nobody@example.com") == []


def test_bad_filters(client, admin):
    for query in ("?from=yesterday", "?from=2026-12-26&to=2026-12-24", "?page=0", "?page=x"):
        assert get(client, admin, query).status_code == 400, query


def test_pages(client, admin, auth_headers):
    for _ in range(53):
        mark(client, auth_headers, meters=90)
    first, second = (get(client, admin, f"?page={p}").get_json() for p in (1, 2))
    assert (len(first["records"]), len(second["records"]), first["total"]) == (50, 3, 53)


def test_employees(client, admin, records):
    assert client.get("/api/admin/employees", headers=admin).get_json()["employees"] == [
        {"email": "alice@example.com", "name": "Alice Example"},
        {"email": "bob@example.org", "name": "Bob Example"},
    ]


def test_supabase_search_query_and_total():
    page, past_end = FakeResponse(206, [{"id": "r1"}]), FakeResponse(416, {"code": "PGRST103"})
    page.headers, past_end.headers = {"Content-Range": "50-50/51"}, {"Content-Range": "*/51"}
    s = FakeSession([page, past_end])
    repo = SupabaseRepository("https://p.supabase.co", "k", session=s)
    args = dict(date_from=date(2026, 12, 1), date_to=date(2026, 12, 31), employee_email="a@b.c", limit=50, offset=50)
    assert repo.search_attendance(**args) == ([{"id": "r1"}], 51)
    assert repo.search_attendance(**args) == ([], 51)
    params = s.calls[0][2]["params"]
    assert ("attendance_date", "gte.2026-12-01") in params and ("attendance_date", "lte.2026-12-31") in params
    assert ("employee_email", "eq.a@b.c") in params and ("offset", "50") in params
    assert s.calls[0][2]["headers"]["Prefer"] == "count=exact"


def test_admin_settings():
    env = {"OFFICE_LATITUDE": "1", "OFFICE_LONGITUDE": "2", "GOOGLE_CLIENT_IDS": "c", "SESSION_SECRET": "x" * 40}
    s = Settings.from_env(env, require_database=False)
    assert (s.admin_username, s.admin_password, s.near_office_meters) == ("admin", "", 25)
    s = Settings.from_env({**env, "ADMIN_USERNAME": "boss", "ADMIN_PASSWORD": PASSWORD}, require_database=False)
    assert (s.admin_username, s.admin_password) == ("boss", PASSWORD)
    assert PASSWORD not in repr(s)  # never ends up in logs
