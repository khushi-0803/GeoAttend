"""GeoAttend Flask API.

Endpoints (all JSON):
  GET  /api/health                 liveness + database reachability
  POST /api/auth/google            {id_token} -> backend session token + profile
  GET  /api/me                     current employee (from session token)
  POST /api/attendance             {action?: in|out, latitude, longitude, accuracy_meters, is_mocked?}
  GET  /api/attendance/today       today's status (office local day)
  GET  /api/attendance/history     recent attempts (?limit=1..100)
"""

from __future__ import annotations

import logging
import math
from datetime import datetime, timezone
from functools import wraps
from typing import Any, Callable

from flask import Flask, g, jsonify, request
from werkzeug.exceptions import HTTPException

from .admin import register_admin
from .auth import (
    AuthError,
    GoogleTokenVerifier,
    Session,
    decode_session_token,
    issue_session_token,
    make_google_verifier,
)
from .config import Settings
from .geo import STATUS_CHECKED_OUT, STATUS_PRESENT, evaluate_attendance
from .pages import HOME_HTML, PRIVACY_HTML
from .ratelimit import RateLimiter
from .repository import (
    DuplicateAttendanceError,
    NewAttendance,
    Repository,
    RepositoryError,
    SupabaseRepository,
)

log = logging.getLogger("geoattend")


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, extra: dict | None = None):
        super().__init__(message)
        self.status, self.code, self.message, self.extra = status, code, message, extra or {}


def _error(status: int, code: str, message: str, **extra: Any):
    body = {"error": {"code": code, "message": message, **extra}}
    return jsonify(body), status


def _public_record(row: dict) -> dict:
    keys = (
        "id",
        "employee_name",
        "employee_email",
        "timestamp",
        "attendance_date",
        "latitude",
        "longitude",
        "accuracy_meters",
        "distance_meters",
        "within_radius",
        "attendance_status",
    )
    return {k: row.get(k) for k in keys}


def _number(body: dict, name: str, lo: float, hi: float, *, required: bool = True) -> float | None:
    value = body.get(name)
    if value is None:
        if required:
            raise ApiError(400, "invalid_request", f"'{name}' is required.")
        return None
    # bool is a subclass of int in Python; reject it explicitly.
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ApiError(400, "invalid_request", f"'{name}' must be a number.")
    value = float(value)
    if not math.isfinite(value) or not lo <= value <= hi:
        raise ApiError(400, "invalid_request", f"'{name}' must be between {lo} and {hi}.")
    return value


def create_app(
    settings: Settings | None = None,
    repository: Repository | None = None,
    google_verifier: GoogleTokenVerifier | None = None,
    now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
) -> Flask:
    settings = settings or Settings.from_env()
    if repository is None:
        repository = SupabaseRepository(settings.supabase_url, settings.supabase_service_role_key)
    if google_verifier is None:
        google_verifier = make_google_verifier(settings.google_client_ids)

    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 16 * 1024  # requests are tiny; refuse large bodies
    app.json.sort_keys = False

    if settings.trust_proxy:
        from werkzeug.middleware.proxy_fix import ProxyFix

        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)  # type: ignore[method-assign]

    auth_limiter = RateLimiter(settings.auth_rate_limit_per_minute)
    attendance_limiter = RateLimiter(settings.attendance_rate_limit_per_minute)

    # ------------------------------------------------------------------ helpers
    def json_body() -> dict:
        if not request.is_json:
            raise ApiError(415, "unsupported_media_type", "Content-Type must be application/json.")
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            raise ApiError(400, "invalid_request", "Request body must be a JSON object.")
        return body

    def require_session(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            header = request.headers.get("Authorization", "")
            scheme, _, token = header.partition(" ")
            if scheme.lower() != "bearer" or not token.strip():
                raise ApiError(401, "unauthorized", "Sign in required.")
            try:
                g.session = decode_session_token(token.strip(), settings.session_secret)
            except AuthError as exc:
                raise ApiError(401, exc.code, exc.message) from exc
            return fn(*args, **kwargs)

        return wrapper

    def today_local() -> Any:
        return now().astimezone(settings.tz).date()

    def day_records(email: str, day: Any) -> tuple[dict | None, dict | None]:
        """Today's (check-in, check-out); there can only be a check-out after a check-in."""
        check_in = repository.find_attendance(employee_email=email, attendance_date=day, status=STATUS_PRESENT)
        if check_in is None:
            return None, None
        return check_in, repository.find_attendance(
            employee_email=email, attendance_date=day, status=STATUS_CHECKED_OUT
        )

    def already_done(action: str, record: dict | None) -> ApiError:
        code, message = (
            ("already_checked_out", "You have already marked out today.")
            if action == "out"
            else ("already_marked", "You have already marked attendance today.")
        )
        return ApiError(409, code, message, {"record": _public_record(record) if record else None})

    # ------------------------------------------------------------ error hooks
    @app.errorhandler(ApiError)
    def handle_api_error(exc: ApiError):
        return _error(exc.status, exc.code, exc.message, **exc.extra)

    @app.errorhandler(RepositoryError)
    def handle_repo_error(exc: RepositoryError):
        log.error("repository error: %s", exc)
        return _error(503, "database_unavailable", "The attendance database is temporarily unavailable. Please try again.")

    @app.errorhandler(HTTPException)
    def handle_http(exc: HTTPException):
        return _error(exc.code or 500, exc.name.lower().replace(" ", "_"), exc.description or exc.name)

    @app.errorhandler(Exception)
    def handle_unexpected(exc: Exception):
        log.exception("unhandled error")
        return _error(500, "internal_error", "Something went wrong. Please try again.")

    @app.after_request
    def security_headers(resp):
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers.setdefault("Referrer-Policy", "no-referrer")
        resp.headers["Cache-Control"] = "no-store"
        resp.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        return resp

    # ---------------------------------------------------------------- routes
    @app.get("/")
    def home():
        return HOME_HTML

    @app.get("/privacy")
    def privacy():
        return PRIVACY_HTML

    @app.get("/api/health")
    def health():
        db_ok = repository.ping()
        return jsonify({"status": "ok" if db_ok else "degraded", "database": db_ok}), (200 if db_ok else 503)

    @app.post("/api/auth/google")
    def auth_google():
        if not auth_limiter.allow(request.remote_addr or "unknown"):
            raise ApiError(429, "rate_limited", "Too many sign-in attempts. Please wait a minute.")
        body = json_body()
        token = body.get("id_token")
        if not isinstance(token, str) or not token.strip() or len(token) > 8192:
            raise ApiError(400, "invalid_request", "'id_token' is required.")
        try:
            identity = google_verifier(token.strip())
        except AuthError as exc:
            raise ApiError(401, exc.code, exc.message) from exc

        employee = repository.upsert_employee(google_sub=identity.sub, email=identity.email, name=identity.name)
        session = Session(
            employee_id=str(employee["id"]),
            google_sub=identity.sub,
            email=identity.email,
            name=identity.name,
        )
        token_out, expires_at = issue_session_token(session, settings.session_secret, settings.session_ttl_seconds)
        return jsonify(
            {
                "session_token": token_out,
                "expires_at": expires_at,
                "employee": {"name": identity.name, "email": identity.email, "picture": identity.picture},
            }
        )

    @app.get("/api/me")
    @require_session
    def me():
        s: Session = g.session
        return jsonify({"employee": {"name": s.name, "email": s.email}})

    @app.post("/api/attendance")
    @require_session
    def mark_attendance():
        s: Session = g.session
        if not attendance_limiter.allow(s.google_sub):
            raise ApiError(429, "rate_limited", "Too many attempts. Please wait a minute and try again.")

        body = json_body()
        # Older app versions send no action; they only ever mark in.
        action = body.get("action", "in")
        if action not in ("in", "out"):
            raise ApiError(400, "invalid_request", "'action' must be 'in' or 'out'.")
        # Identity comes ONLY from the verified session; ignore any client-sent name/email.
        latitude = _number(body, "latitude", -90, 90)
        longitude = _number(body, "longitude", -180, 180)
        accuracy = _number(body, "accuracy_meters", 0, 100_000)
        is_mocked = body.get("is_mocked", False)
        if not isinstance(is_mocked, bool):
            raise ApiError(400, "invalid_request", "'is_mocked' must be a boolean.")
        assert latitude is not None and longitude is not None and accuracy is not None

        day = today_local()
        check_in, check_out = day_records(s.email, day)
        if action == "out" and check_in is None:
            raise ApiError(409, "not_checked_in", "Mark in first. You can mark out once you are in the office.")
        existing = check_out if action == "out" else check_in
        if existing:
            raise already_done(action, existing)

        result = evaluate_attendance(
            latitude=latitude,
            longitude=longitude,
            accuracy_meters=accuracy,
            is_mocked=is_mocked,
            office_latitude=settings.office_latitude,
            office_longitude=settings.office_longitude,
            allowed_radius_meters=settings.allowed_radius_meters,
            max_location_accuracy_meters=settings.max_location_accuracy_meters,
        )
        # Marking in must pass the location rules. Marking out is always accepted:
        # the location is stored for reference, but leaving is not restricted by it.
        if action == "out":
            success, status, message = True, STATUS_CHECKED_OUT, "Marked out successfully."
        else:
            success, status, message = result.successful, result.attendance_status, result.message
        record = NewAttendance(
            employee_id=s.employee_id,
            employee_name=s.name,
            employee_email=s.email,
            timestamp=now(),
            attendance_date=day,
            latitude=latitude,
            longitude=longitude,
            accuracy_meters=round(accuracy, 1),
            distance_meters=result.distance_meters,
            within_radius=result.within_radius,
            attendance_status=status,
            is_mocked=is_mocked,
        )
        try:
            saved = repository.insert_attendance(record)
        except DuplicateAttendanceError:
            # Lost a race with a concurrent request; the DB unique index is the source of truth.
            again_in, again_out = day_records(s.email, day)
            raise already_done(action, again_out if action == "out" else again_in)

        return (
            jsonify(
                {
                    "success": success,
                    "attendance_status": status,
                    "message": message,
                    "distance_meters": result.distance_meters,
                    "within_radius": result.within_radius,
                    "allowed_radius_meters": settings.allowed_radius_meters,
                    "max_location_accuracy_meters": settings.max_location_accuracy_meters,
                    "record": _public_record(saved),
                }
            ),
            201 if success else 200,
        )

    @app.get("/api/attendance/today")
    @require_session
    def attendance_today():
        s: Session = g.session
        day = today_local()
        check_in, check_out = day_records(s.email, day)
        if check_in is None:
            current_status = "not_marked"
        else:
            current_status = "out_of_office" if check_out else "in_office"
        return jsonify(
            {
                "date": day.isoformat(),
                "marked": check_in is not None,
                "record": _public_record(check_in) if check_in else None,
                "current_status": current_status,
                "check_out": _public_record(check_out) if check_out else None,
                "allowed_radius_meters": settings.allowed_radius_meters,
                "max_location_accuracy_meters": settings.max_location_accuracy_meters,
            }
        )

    @app.get("/api/attendance/history")
    @require_session
    def attendance_history():
        s: Session = g.session
        raw = request.args.get("limit", "20")
        try:
            limit = int(raw)
        except ValueError:
            raise ApiError(400, "invalid_request", "'limit' must be an integer.")
        limit = max(1, min(limit, 100))
        rows = repository.list_attendance(employee_email=s.email, limit=limit)
        return jsonify({"records": [_public_record(r) for r in rows]})

    register_admin(
        app,
        settings=settings,
        repository=repository,
        api_error=ApiError,
        json_body=json_body,
        public_record=_public_record,
    )
    return app
