"""SupabaseRepository against a fake HTTP session (no network)."""

from datetime import date, datetime, timezone

import pytest
import requests

from geoattend.repository import (
    DuplicateAttendanceError,
    NewAttendance,
    RepositoryError,
    SupabaseRepository,
)


class FakeResponse:
    def __init__(self, status, payload):
        self.status_code = status
        self._payload = payload

    def json(self):
        return self._payload


class FakeSession:
    def __init__(self, responses):
        self.headers = {}
        self.responses = list(responses)
        self.calls = []

    def request(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        r = self.responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


def _record(status="present"):
    return NewAttendance(
        employee_id="e1",
        employee_name="Alice",
        employee_email="alice@example.com",
        timestamp=datetime(2026, 12, 24, 4, 30, tzinfo=timezone.utc),
        attendance_date=date(2026, 12, 24),
        latitude=10.0,
        longitude=20.0,
        accuracy_meters=5.0,
        distance_meters=1.0,
        within_radius=True,
        attendance_status=status,
        is_mocked=False,
    )


def test_headers_use_service_role_key():
    s = FakeSession([])
    SupabaseRepository("https://p.supabase.co/", "svc-key", session=s)
    assert s.headers["apikey"] == "svc-key"
    assert s.headers["Authorization"] == "Bearer svc-key"


def test_insert_attendance_posts_row():
    s = FakeSession([FakeResponse(201, [{"id": "r1", **_record().to_row()}])])
    repo = SupabaseRepository("https://p.supabase.co", "k", session=s)
    out = repo.insert_attendance(_record())
    method, url, kw = s.calls[0]
    assert method == "POST" and url == "https://p.supabase.co/rest/v1/attendance_records"
    assert kw["json"]["employee_email"] == "alice@example.com"
    assert kw["json"]["attendance_date"] == "2026-12-24"
    assert kw["headers"]["Prefer"] == "return=representation"
    assert out["id"] == "r1"


def test_unique_violation_maps_to_duplicate():
    s = FakeSession([FakeResponse(409, {"code": "23505", "message": "duplicate key"})])
    repo = SupabaseRepository("https://p.supabase.co", "k", session=s)
    with pytest.raises(DuplicateAttendanceError):
        repo.insert_attendance(_record())


def test_other_errors_map_to_repository_error():
    s = FakeSession([FakeResponse(500, {"code": "XX000"})])
    with pytest.raises(RepositoryError) as err:
        SupabaseRepository("https://p.supabase.co", "k", session=s).insert_attendance(_record())
    assert not isinstance(err.value, DuplicateAttendanceError)


def test_network_error_maps_to_repository_error():
    s = FakeSession([requests.ConnectionError("boom")])
    with pytest.raises(RepositoryError):
        SupabaseRepository("https://p.supabase.co", "k", session=s).list_attendance(employee_email="a", limit=1)


def test_find_successful_attendance_filters():
    s = FakeSession([FakeResponse(200, [])])
    repo = SupabaseRepository("https://p.supabase.co", "k", session=s)
    assert repo.find_successful_attendance(employee_email="alice@example.com", attendance_date=date(2026, 12, 24)) is None
    params = s.calls[0][2]["params"]
    assert params["employee_email"] == "eq.alice@example.com"
    assert params["attendance_date"] == "eq.2026-12-24"
    assert params["attendance_status"] == "eq.present"


def test_upsert_employee_on_conflict_google_sub():
    s = FakeSession([FakeResponse(201, [{"id": "e1", "google_sub": "g", "email": "a@b.c", "name": "A"}])])
    repo = SupabaseRepository("https://p.supabase.co", "k", session=s)
    assert repo.upsert_employee(google_sub="g", email="a@b.c", name="A")["id"] == "e1"
    kw = s.calls[0][2]
    assert kw["params"] == {"on_conflict": "google_sub"}
    assert "merge-duplicates" in kw["headers"]["Prefer"]
    assert kw["json"][0]["last_login_at"]


def test_ping():
    s = FakeSession([FakeResponse(200, []), FakeResponse(401, {}), requests.Timeout()])
    repo = SupabaseRepository("https://p.supabase.co", "k", session=s)
    assert repo.ping() is True
    assert repo.ping() is False
    assert repo.ping() is False
