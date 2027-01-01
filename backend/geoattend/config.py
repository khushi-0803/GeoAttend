"""Environment-driven configuration for the GeoAttend backend.

Office coordinates are deliberately *not* defaulted: the server refuses to
start until OFFICE_LATITUDE and OFFICE_LONGITUDE are set, so nobody can
accidentally validate attendance against made-up coordinates.
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass, field
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


class ConfigError(RuntimeError):
    """Raised when required configuration is missing or invalid."""


def _require(env: dict, name: str) -> str:
    value = (env.get(name) or "").strip()
    if not value:
        raise ConfigError(f"Environment variable {name} is required but not set.")
    return value


def _float(env: dict, name: str, default: float | None = None) -> float:
    raw = (env.get(name) or "").strip()
    if not raw:
        if default is None:
            raise ConfigError(f"Environment variable {name} is required but not set.")
        return default
    try:
        value = float(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be a number, got {raw!r}.") from exc
    if not math.isfinite(value):
        raise ConfigError(f"{name} must be a finite number.")
    return value


def _int(env: dict, name: str, default: int) -> int:
    raw = (env.get(name) or "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer, got {raw!r}.") from exc


@dataclass(frozen=True)
class Settings:
    office_latitude: float
    office_longitude: float
    allowed_radius_meters: float
    max_location_accuracy_meters: float
    office_timezone: str
    google_client_ids: tuple[str, ...]
    session_secret: str
    session_ttl_seconds: int = 12 * 60 * 60
    supabase_url: str = ""
    supabase_service_role_key: str = ""
    trust_proxy: bool = False
    attendance_rate_limit_per_minute: int = 6
    auth_rate_limit_per_minute: int = 20
    admin_username: str = "admin"
    admin_password: str = field(default="", repr=False)
    near_office_meters: float = 25.0
    extra: dict = field(default_factory=dict)

    @property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.office_timezone)

    @classmethod
    def from_env(cls, env: dict | None = None, *, require_database: bool = True) -> "Settings":
        env = dict(os.environ if env is None else env)

        lat = _float(env, "OFFICE_LATITUDE")
        lng = _float(env, "OFFICE_LONGITUDE")
        if not -90 <= lat <= 90:
            raise ConfigError("OFFICE_LATITUDE must be between -90 and 90.")
        if not -180 <= lng <= 180:
            raise ConfigError("OFFICE_LONGITUDE must be between -180 and 180.")

        radius = _float(env, "ALLOWED_RADIUS_METERS", 10.0)
        max_acc = _float(env, "MAX_LOCATION_ACCURACY_METERS", 10.0)
        if radius <= 0:
            raise ConfigError("ALLOWED_RADIUS_METERS must be greater than 0.")
        if max_acc <= 0:
            raise ConfigError("MAX_LOCATION_ACCURACY_METERS must be greater than 0.")

        tz_name = (env.get("OFFICE_TIMEZONE") or "UTC").strip()
        try:
            ZoneInfo(tz_name)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ConfigError(f"OFFICE_TIMEZONE {tz_name!r} is not a valid IANA time zone.") from exc

        client_ids = tuple(
            cid.strip() for cid in _require(env, "GOOGLE_CLIENT_IDS").split(",") if cid.strip()
        )
        if not client_ids:
            raise ConfigError("GOOGLE_CLIENT_IDS must contain at least one OAuth client ID.")

        secret = _require(env, "SESSION_SECRET")
        if len(secret) < 32:
            raise ConfigError("SESSION_SECRET must be at least 32 characters long.")

        supabase_url = (env.get("SUPABASE_URL") or "").strip().rstrip("/")
        supabase_key = (env.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
        if require_database and (not supabase_url or not supabase_key):
            raise ConfigError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.")

        return cls(
            office_latitude=lat,
            office_longitude=lng,
            allowed_radius_meters=radius,
            max_location_accuracy_meters=max_acc,
            office_timezone=tz_name,
            google_client_ids=client_ids,
            session_secret=secret,
            session_ttl_seconds=_int(env, "SESSION_TTL_SECONDS", 12 * 60 * 60),
            supabase_url=supabase_url,
            supabase_service_role_key=supabase_key,
            trust_proxy=(env.get("TRUST_PROXY") or "").strip().lower() in {"1", "true", "yes"},
            attendance_rate_limit_per_minute=_int(env, "ATTENDANCE_RATE_LIMIT_PER_MINUTE", 6),
            auth_rate_limit_per_minute=_int(env, "AUTH_RATE_LIMIT_PER_MINUTE", 20),
            admin_username=(env.get("ADMIN_USERNAME") or "").strip() or "admin",
            admin_password=(env.get("ADMIN_PASSWORD") or "").strip(),
            near_office_meters=_float(env, "NEAR_OFFICE_METERS", 25.0),
        )
