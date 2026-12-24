import time

import jwt
import pytest

from geoattend.auth import (
    AuthError,
    Session,
    decode_session_token,
    identity_from_claims,
    issue_session_token,
)
from geoattend.config import ConfigError, Settings
from geoattend.geo import evaluate_attendance, haversine_meters
from geoattend.ratelimit import RateLimiter

from .conftest import OFFICE_LAT, OFFICE_LNG, north_of_office

CLIENT_IDS = ("web-id.apps.googleusercontent.com",)
SECRET = "s" * 40


# ------------------------------------------------------------------ geometry
def test_haversine_zero():
    assert haversine_meters(OFFICE_LAT, OFFICE_LNG, OFFICE_LAT, OFFICE_LNG) == 0


def test_haversine_one_degree_latitude():
    assert haversine_meters(0, 0, 1, 0) == pytest.approx(111_195, rel=1e-3)


def test_haversine_small_offset():
    lat, lng = north_of_office(7)
    assert haversine_meters(lat, lng, OFFICE_LAT, OFFICE_LNG) == pytest.approx(7, abs=0.05)


def _eval(meters, accuracy=5.0, mocked=False):
    lat, lng = north_of_office(meters)
    return evaluate_attendance(
        latitude=lat,
        longitude=lng,
        accuracy_meters=accuracy,
        is_mocked=mocked,
        office_latitude=OFFICE_LAT,
        office_longitude=OFFICE_LNG,
        allowed_radius_meters=10,
        max_location_accuracy_meters=10,
    )


def test_evaluate_present():
    r = _eval(4)
    assert r.attendance_status == "present" and r.within_radius and r.successful


def test_evaluate_boundary_is_inside():
    assert _eval(9.99).attendance_status == "present"


def test_evaluate_outside():
    r = _eval(25)
    assert r.attendance_status == "outside_radius" and not r.within_radius and not r.successful
    assert "25 m" in r.message


def test_evaluate_low_accuracy_even_when_inside():
    r = _eval(2, accuracy=35)
    assert r.attendance_status == "low_accuracy" and r.within_radius and not r.successful


def test_evaluate_accuracy_equal_to_limit_is_ok():
    assert _eval(2, accuracy=10).attendance_status == "present"


def test_evaluate_mocked_rejected():
    assert _eval(0, mocked=True).attendance_status == "mock_location"


# -------------------------------------------------------------------- config
GOOD_ENV = {
    "OFFICE_LATITUDE": "10.0",
    "OFFICE_LONGITUDE": "20.0",
    "GOOGLE_CLIENT_IDS": "a.apps.googleusercontent.com, b.apps.googleusercontent.com",
    "SESSION_SECRET": "z" * 40,
    "SUPABASE_URL": "https://example.supabase.co/",
    "SUPABASE_SERVICE_ROLE_KEY": "service-key",
    "OFFICE_TIMEZONE": "Asia/Kolkata",
}


def test_config_defaults():
    s = Settings.from_env(GOOD_ENV)
    assert s.allowed_radius_meters == 10
    assert s.max_location_accuracy_meters == 10
    assert s.google_client_ids == ("a.apps.googleusercontent.com", "b.apps.googleusercontent.com")
    assert s.supabase_url == "https://example.supabase.co"


@pytest.mark.parametrize("missing", ["OFFICE_LATITUDE", "OFFICE_LONGITUDE", "GOOGLE_CLIENT_IDS", "SESSION_SECRET"])
def test_config_requires(missing):
    env = {k: v for k, v in GOOD_ENV.items() if k != missing}
    with pytest.raises(ConfigError):
        Settings.from_env(env)


@pytest.mark.parametrize(
    "key,value",
    [
        ("OFFICE_LATITUDE", "91"),
        ("OFFICE_LONGITUDE", "abc"),
        ("OFFICE_LATITUDE", "nan"),
        ("ALLOWED_RADIUS_METERS", "0"),
        ("MAX_LOCATION_ACCURACY_METERS", "-3"),
        ("OFFICE_TIMEZONE", "Mars/Olympus"),
        ("SESSION_SECRET", "short"),
    ],
)
def test_config_rejects_invalid(key, value):
    with pytest.raises(ConfigError):
        Settings.from_env({**GOOD_ENV, key: value})


def test_config_requires_database_unless_disabled():
    env = {k: v for k, v in GOOD_ENV.items() if not k.startswith("SUPABASE")}
    with pytest.raises(ConfigError):
        Settings.from_env(env)
    assert Settings.from_env(env, require_database=False).supabase_url == ""


# ---------------------------------------------------------------------- auth
def _claims(**over):
    c = {
        "iss": "https://accounts.google.com",
        "aud": CLIENT_IDS[0],
        "sub": "1234567890",
        "email": "Person@Example.com",
        "email_verified": True,
        "name": "Person Name",
        "exp": time.time() + 600,
    }
    c.update(over)
    return c


def test_identity_from_valid_claims_lowercases_email():
    ident = identity_from_claims(_claims(), CLIENT_IDS)
    assert ident.email == "person@example.com" and ident.sub == "1234567890" and ident.name == "Person Name"


def test_identity_accepts_string_email_verified():
    assert identity_from_claims(_claims(email_verified="true"), CLIENT_IDS).email


@pytest.mark.parametrize(
    "over,code",
    [
        ({"aud": "someone-else"}, "invalid_google_token"),
        ({"iss": "https://evil.example"}, "invalid_google_token"),
        ({"email_verified": False}, "email_not_verified"),
        ({"email_verified": "false"}, "email_not_verified"),
        ({"email": ""}, "email_not_verified"),
        ({"sub": ""}, "invalid_google_token"),
        ({"exp": time.time() - 5}, "invalid_google_token"),
    ],
)
def test_identity_rejects(over, code):
    with pytest.raises(AuthError) as err:
        identity_from_claims(_claims(**over), CLIENT_IDS)
    assert err.value.code == code


def test_identity_name_falls_back_to_email_local_part():
    assert identity_from_claims(_claims(name=""), CLIENT_IDS).name == "person"


def test_session_roundtrip():
    sess = Session("emp-1", "sub-1", "a@b.com", "A B")
    token, exp = issue_session_token(sess, SECRET, 60)
    assert exp > time.time()
    assert decode_session_token(token, SECRET) == sess


def test_session_expired():
    token, _ = issue_session_token(Session("e", "s", "a@b.com", "A"), SECRET, 60, now=lambda: time.time() - 3600)
    with pytest.raises(AuthError) as err:
        decode_session_token(token, SECRET)
    assert err.value.code == "session_expired"


def test_session_wrong_secret():
    token, _ = issue_session_token(Session("e", "s", "a@b.com", "A"), SECRET, 60)
    with pytest.raises(AuthError):
        decode_session_token(token, "other" * 10)


def test_session_alg_none_rejected():
    forged = jwt.encode({"sub": "x", "exp": time.time() + 60}, key="", algorithm="none")
    with pytest.raises(AuthError):
        decode_session_token(forged, SECRET)


# --------------------------------------------------------------- rate limit
def test_rate_limiter_window():
    t = [0.0]
    rl = RateLimiter(2, 60, clock=lambda: t[0])
    assert rl.allow("k") and rl.allow("k") and not rl.allow("k")
    assert rl.allow("other")
    t[0] = 61
    assert rl.allow("k")
