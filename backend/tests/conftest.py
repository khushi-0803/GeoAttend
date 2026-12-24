from __future__ import annotations

from datetime import datetime, timezone

import pytest

from geoattend.app import create_app
from geoattend.auth import AuthError, GoogleIdentity
from geoattend.config import Settings
from geoattend.repository import InMemoryRepository

# Synthetic test geofence (NOT a real office).
OFFICE_LAT = 10.0
OFFICE_LNG = 20.0
METERS_PER_DEG_LAT = 111_195.0


def north_of_office(meters: float) -> tuple[float, float]:
    return OFFICE_LAT + meters / METERS_PER_DEG_LAT, OFFICE_LNG


class FakeGoogle:
    """Stands in for Google's ID-token verification."""

    def __init__(self):
        self.tokens: dict[str, GoogleIdentity] = {
            "good-token-alice": GoogleIdentity("sub-alice", "alice@example.com", "Alice Example"),
            "good-token-bob": GoogleIdentity("sub-bob", "bob@example.org", "Bob Example"),
        }

    def __call__(self, token: str) -> GoogleIdentity:
        if token not in self.tokens:
            raise AuthError("invalid_google_token", "Google sign-in could not be verified.")
        return self.tokens[token]


class Clock:
    def __init__(self, dt: datetime):
        self.dt = dt

    def __call__(self) -> datetime:
        return self.dt


def make_settings(**overrides) -> Settings:
    base = dict(
        office_latitude=OFFICE_LAT,
        office_longitude=OFFICE_LNG,
        allowed_radius_meters=10.0,
        max_location_accuracy_meters=10.0,
        office_timezone="Asia/Kolkata",
        google_client_ids=("test-web-client.apps.googleusercontent.com",),
        session_secret="x" * 48,
        attendance_rate_limit_per_minute=1000,
        auth_rate_limit_per_minute=1000,
    )
    base.update(overrides)
    return Settings(**base)


@pytest.fixture
def repo():
    return InMemoryRepository()


@pytest.fixture
def clock():
    # 10:00 in Asia/Kolkata (04:30 UTC)
    return Clock(datetime(2026, 12, 24, 4, 30, tzinfo=timezone.utc))


@pytest.fixture
def settings():
    return make_settings()


@pytest.fixture
def app(settings, repo, clock):
    application = create_app(settings=settings, repository=repo, google_verifier=FakeGoogle(), now=clock)
    application.testing = True
    return application


@pytest.fixture
def client(app):
    return app.test_client()


def login(client, token: str = "good-token-alice") -> str:
    resp = client.post("/api/auth/google", json={"id_token": token})
    assert resp.status_code == 200, resp.get_json()
    return resp.get_json()["session_token"]


@pytest.fixture
def auth_headers(client):
    return {"Authorization": f"Bearer {login(client)}"}
