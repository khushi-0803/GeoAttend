from datetime import datetime, timezone

from geoattend.app import create_app
from geoattend.repository import DuplicateAttendanceError, InMemoryRepository, RepositoryError

from .conftest import FakeGoogle, login, make_settings, north_of_office


def mark(client, headers, meters=3.0, accuracy=5.0, **extra):
    lat, lng = north_of_office(meters)
    body = {"latitude": lat, "longitude": lng, "accuracy_meters": accuracy, **extra}
    return client.post("/api/attendance", json=body, headers=headers)


# ------------------------------------------------------------------ auth
def test_public_pages(client):
    for path, text in (("/", "GeoAttend"), ("/privacy", "privacy policy")):
        r = client.get(path)
        assert r.status_code == 200
        assert r.mimetype == "text/html"
        assert text in r.get_data(as_text=True)


def test_health(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200 and resp.get_json()["database"] is True
    assert resp.headers["X-Content-Type-Options"] == "nosniff"


def test_login_creates_employee_from_verified_identity(client, repo):
    resp = client.post("/api/auth/google", json={"id_token": "good-token-alice"})
    data = resp.get_json()
    assert resp.status_code == 200
    assert data["employee"] == {"name": "Alice Example", "email": "alice@example.com", "picture": None}
    assert data["session_token"]
    assert repo.employees["sub-alice"]["email"] == "alice@example.com"


def test_login_any_google_account_no_allowlist(client):
    # Different domain, no allowlist -> still allowed.
    assert client.post("/api/auth/google", json={"id_token": "good-token-bob"}).status_code == 200


def test_login_rejects_bad_token(client, repo):
    resp = client.post("/api/auth/google", json={"id_token": "forged"})
    assert resp.status_code == 401
    assert resp.get_json()["error"]["code"] == "invalid_google_token"
    assert repo.employees == {}


def test_login_requires_token(client):
    assert client.post("/api/auth/google", json={}).status_code == 400
    assert client.post("/api/auth/google", json={"id_token": 5}).status_code == 400


def test_login_requires_json(client):
    resp = client.post("/api/auth/google", data="id_token=x", content_type="application/x-www-form-urlencoded")
    assert resp.status_code == 415


def test_login_is_idempotent(client, repo):
    login(client)
    login(client)
    assert len(repo.employees) == 1


def test_me(client, auth_headers):
    resp = client.get("/api/me", headers=auth_headers)
    assert resp.get_json()["employee"]["email"] == "alice@example.com"


def test_endpoints_require_session(client):
    for method, path in [
        ("get", "/api/me"),
        ("post", "/api/attendance"),
        ("get", "/api/attendance/today"),
        ("get", "/api/attendance/history"),
    ]:
        resp = getattr(client, method)(path, json={} if method == "post" else None)
        assert resp.status_code == 401, path


def test_garbage_session_token_rejected(client):
    resp = client.get("/api/me", headers={"Authorization": "Bearer not.a.jwt"})
    assert resp.status_code == 401 and resp.get_json()["error"]["code"] == "invalid_session"


def test_google_id_token_is_not_a_session_token(client):
    resp = client.get("/api/me", headers={"Authorization": "Bearer good-token-alice"})
    assert resp.status_code == 401


# ------------------------------------------------------------ attendance
def test_mark_present_success(client, auth_headers, repo):
    resp = mark(client, auth_headers, meters=4)
    data = resp.get_json()
    assert resp.status_code == 201
    assert data["success"] is True and data["attendance_status"] == "present"
    assert data["within_radius"] is True
    assert 3.5 < data["distance_meters"] < 4.5
    rec = repo.records[0]
    assert rec["employee_email"] == "alice@example.com"
    assert rec["employee_name"] == "Alice Example"
    assert rec["attendance_date"] == "2026-12-24"
    assert rec["timestamp"].startswith("2026-12-24T04:30")
    for key in ("latitude", "longitude", "distance_meters", "within_radius", "attendance_status"):
        assert key in rec


def test_client_supplied_identity_is_ignored(client, auth_headers, repo):
    mark(client, auth_headers, employee_email="ceo@example.com", employee_name="CEO")
    assert repo.records[0]["employee_email"] == "alice@example.com"
    assert repo.records[0]["employee_name"] == "Alice Example"


def test_outside_radius_is_stored_but_not_successful(client, auth_headers, repo):
    resp = mark(client, auth_headers, meters=40)
    data = resp.get_json()
    assert resp.status_code == 200
    assert data["success"] is False and data["attendance_status"] == "outside_radius"
    assert "40 m" in data["message"] and "10 m" in data["message"]
    assert repo.records[0]["within_radius"] is False
    today = client.get("/api/attendance/today", headers=auth_headers).get_json()
    assert today["marked"] is False


def test_low_accuracy_is_stored_but_not_successful(client, auth_headers, repo):
    data = mark(client, auth_headers, meters=1, accuracy=48).get_json()
    assert data["success"] is False and data["attendance_status"] == "low_accuracy"
    assert repo.records[0]["accuracy_meters"] == 48


def test_mock_location_rejected(client, auth_headers):
    data = mark(client, auth_headers, meters=0, is_mocked=True).get_json()
    assert data["attendance_status"] == "mock_location" and data["success"] is False


def test_failed_attempts_then_success(client, auth_headers, repo):
    mark(client, auth_headers, meters=50)
    mark(client, auth_headers, meters=2, accuracy=30)
    assert mark(client, auth_headers, meters=2).status_code == 201
    assert [r["attendance_status"] for r in repo.records] == ["outside_radius", "low_accuracy", "present"]


def test_duplicate_success_same_day_blocked(client, auth_headers, repo):
    assert mark(client, auth_headers).status_code == 201
    resp = mark(client, auth_headers)
    assert resp.status_code == 409
    err = resp.get_json()["error"]
    assert err["code"] == "already_marked" and err["record"]["attendance_status"] == "present"
    assert len(repo.records) == 1


def test_duplicate_race_uses_db_constraint(settings, clock):
    class RacyRepo(InMemoryRepository):
        """find() says nothing exists, but insert() hits the unique index."""

        def __init__(self):
            super().__init__()
            self.calls = 0

        def find_attendance(self, **kw):
            self.calls += 1
            return None

        def insert_attendance(self, record):
            raise DuplicateAttendanceError()

    repo = RacyRepo()
    app = create_app(settings=settings, repository=repo, google_verifier=FakeGoogle(), now=clock)
    c = app.test_client()
    headers = {"Authorization": f"Bearer {login(c)}"}
    resp = mark(c, headers)
    assert resp.status_code == 409 and resp.get_json()["error"]["code"] == "already_marked"


def test_mark_out_after_mark_in(client, auth_headers, repo, clock):
    def today():
        return client.get("/api/attendance/today", headers=auth_headers).get_json()

    assert today()["current_status"] == "not_marked"
    mark(client, auth_headers, action="in")
    assert today()["current_status"] == "in_office" and today()["check_out"] is None
    clock.dt = datetime(2026, 12, 24, 12, 30, tzinfo=timezone.utc)
    resp = mark(client, auth_headers, action="out")
    assert resp.status_code == 201
    assert resp.get_json()["success"] is True and resp.get_json()["attendance_status"] == "checked_out"
    data = today()
    assert data["current_status"] == "out_of_office" and data["marked"] is True
    assert data["record"]["timestamp"].startswith("2026-12-24T04:30")
    assert data["check_out"]["timestamp"].startswith("2026-12-24T12:30")
    assert [r["attendance_status"] for r in repo.records] == ["present", "checked_out"]


def test_mark_out_is_not_restricted_by_location(client, auth_headers, repo):
    mark(client, auth_headers)
    assert mark(client, auth_headers, meters=500, accuracy=80, action="out").status_code == 201
    assert repo.records[1]["within_radius"] is False and repo.records[1]["distance_meters"] > 490


def test_mark_out_requires_successful_mark_in(client, auth_headers, repo):
    mark(client, auth_headers, meters=50)  # a failed attempt does not count as being in
    resp = mark(client, auth_headers, action="out")
    assert resp.status_code == 409 and resp.get_json()["error"]["code"] == "not_checked_in"
    assert len(repo.records) == 1


def test_mark_out_or_in_again_after_mark_out_blocked(client, auth_headers, repo):
    mark(client, auth_headers)
    mark(client, auth_headers, action="out")
    for action, code in (("out", "already_checked_out"), ("in", "already_marked")):
        resp = mark(client, auth_headers, action=action)
        assert resp.status_code == 409 and resp.get_json()["error"]["code"] == code
        assert resp.get_json()["error"]["record"]
    assert len(repo.records) == 2


def test_new_local_day_allows_new_attendance(client, auth_headers, clock, repo):
    assert mark(client, auth_headers).status_code == 201
    clock.dt = datetime(2026, 12, 25, 4, 30, tzinfo=timezone.utc)
    assert mark(client, auth_headers).status_code == 201
    assert [r["attendance_date"] for r in repo.records] == ["2026-12-24", "2026-12-25"]


def test_local_day_uses_office_timezone(client, auth_headers, clock, repo):
    # 20:00 UTC on 24 Dec is already 01:30 on 25 Dec in Asia/Kolkata.
    clock.dt = datetime(2026, 12, 24, 20, 0, tzinfo=timezone.utc)
    mark(client, auth_headers)
    assert repo.records[0]["attendance_date"] == "2026-12-25"
    # 18:00 UTC = 23:30 IST on the 24th -> but already marked the 25th; different day so allowed.
    clock.dt = datetime(2026, 12, 24, 18, 0, tzinfo=timezone.utc)
    assert mark(client, auth_headers).status_code == 201


def test_two_employees_independent(client, repo):
    a = {"Authorization": f"Bearer {login(client, 'good-token-alice')}"}
    b = {"Authorization": f"Bearer {login(client, 'good-token-bob')}"}
    assert mark(client, a).status_code == 201
    assert mark(client, b).status_code == 201


def test_validation_errors(client, auth_headers):
    bad_bodies = [
        {},
        {"latitude": 10, "longitude": 20},
        {"latitude": "10", "longitude": 20, "accuracy_meters": 5},
        {"latitude": 95, "longitude": 20, "accuracy_meters": 5},
        {"latitude": 10, "longitude": -181, "accuracy_meters": 5},
        {"latitude": 10, "longitude": 20, "accuracy_meters": -1},
        {"latitude": True, "longitude": 20, "accuracy_meters": 5},
        {"latitude": 10, "longitude": 20, "accuracy_meters": 5, "is_mocked": "no"},
        {"latitude": 10, "longitude": 20, "accuracy_meters": 5, "action": "lunch"},
        {"latitude": 10, "longitude": 20, "accuracy_meters": 5, "action": ["out"]},
    ]
    for body in bad_bodies:
        resp = client.post("/api/attendance", json=body, headers=auth_headers)
        assert resp.status_code == 400, body
        assert resp.get_json()["error"]["code"] == "invalid_request"


def test_non_object_json_rejected(client, auth_headers):
    resp = client.post("/api/attendance", json=[1, 2], headers=auth_headers)
    assert resp.status_code == 400


def test_body_too_large(client, auth_headers):
    resp = client.post(
        "/api/attendance", data="{" + " " * 20000 + "}", content_type="application/json", headers=auth_headers
    )
    assert resp.status_code == 413


def test_today_and_history(client, auth_headers):
    mark(client, auth_headers, meters=30)
    mark(client, auth_headers, meters=1)
    today = client.get("/api/attendance/today", headers=auth_headers).get_json()
    assert today["marked"] is True and today["date"] == "2026-12-24"
    assert today["allowed_radius_meters"] == 10
    hist = client.get("/api/attendance/history?limit=5", headers=auth_headers).get_json()["records"]
    assert len(hist) == 2
    assert client.get("/api/attendance/history?limit=x", headers=auth_headers).status_code == 400


def test_history_only_shows_own_records(client, repo):
    a = {"Authorization": f"Bearer {login(client, 'good-token-alice')}"}
    b = {"Authorization": f"Bearer {login(client, 'good-token-bob')}"}
    mark(client, a)
    assert client.get("/api/attendance/history", headers=b).get_json()["records"] == []


def test_attendance_rate_limit(repo, clock):
    app = create_app(
        settings=make_settings(attendance_rate_limit_per_minute=2),
        repository=repo,
        google_verifier=FakeGoogle(),
        now=clock,
    )
    c = app.test_client()
    h = {"Authorization": f"Bearer {login(c)}"}
    mark(c, h, meters=50)
    mark(c, h, meters=50)
    resp = mark(c, h, meters=50)
    assert resp.status_code == 429 and resp.get_json()["error"]["code"] == "rate_limited"


def test_database_failure_returns_503(settings, clock):
    class Broken(InMemoryRepository):
        def insert_attendance(self, record):
            raise RepositoryError("down")

    app = create_app(settings=settings, repository=Broken(), google_verifier=FakeGoogle(), now=clock)
    c = app.test_client()
    resp = mark(c, {"Authorization": f"Bearer {login(c)}"})
    assert resp.status_code == 503 and resp.get_json()["error"]["code"] == "database_unavailable"


def test_unknown_route_is_json_404(client):
    resp = client.get("/nope")
    assert resp.status_code == 404 and resp.is_json
