"""Admin dashboard: the /admin page and the read-only endpoints behind it.

Sign-in uses ADMIN_USERNAME and ADMIN_PASSWORD from the environment. Admin sessions
have their own token audience, so a mobile session token never works here (or vice
versa), and their signing key depends on the password, so changing it ends them all.
"""

from __future__ import annotations

import hashlib
import hmac
from datetime import date
from functools import wraps
from typing import Any, Callable

from flask import Flask, jsonify, request

from .auth import ADMIN_AUDIENCE, AuthError, Session, decode_session_token, issue_session_token
from .config import Settings
from .ratelimit import RateLimiter
from .repository import Repository

PAGE_SIZE = 50
MIN_PASSWORD_LENGTH = 12
LOGIN_ATTEMPTS_PER_MINUTE = 5

# Only the dashboard's own files and the Google Maps embed are allowed. Its dialogs and
# menus add inline styles, hence 'unsafe-inline' for styles (never scripts).
ADMIN_CSP = (
    "default-src 'none'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; font-src 'self'; "
    "connect-src 'self'; "
    "frame-src https://www.google.com https://maps.google.com; "
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)


def register_admin(
    app: Flask,
    *,
    settings: Settings,
    repository: Repository,
    api_error: type[Exception],
    json_body: Callable[[], dict],
    public_record: Callable[[dict], dict],
) -> None:
    username, password = settings.admin_username, settings.admin_password
    login_limiter = RateLimiter(LOGIN_ATTEMPTS_PER_MINUTE)
    signing_key = hmac.new(
        settings.session_secret.encode(), f"{username}\0{password}".encode(), hashlib.sha256
    ).hexdigest()

    def matches(given: Any, expected: str) -> bool:
        return isinstance(given, str) and hmac.compare_digest(given.strip().encode(), expected.encode())

    def require_admin(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            scheme, _, token = request.headers.get("Authorization", "").partition(" ")
            if scheme.lower() != "bearer" or not token.strip():
                raise api_error(401, "unauthorized", "Sign in required.")
            try:
                decode_session_token(token.strip(), signing_key, audience=ADMIN_AUDIENCE)
            except AuthError as exc:
                raise api_error(401, exc.code, exc.message) from exc
            return fn(*args, **kwargs)

        return wrapper

    def date_arg(name: str) -> date | None:
        raw = request.args.get(name, "").strip()
        if not raw:
            return None
        try:
            return date.fromisoformat(raw)
        except ValueError:
            raise api_error(400, "invalid_request", f"'{name}' must be a date like 2026-12-31.")

    @app.get("/admin")
    def admin_page():
        resp = app.send_static_file("admin/index.html")
        resp.headers["Content-Security-Policy"] = ADMIN_CSP
        return resp

    @app.get("/api/admin/config")
    def admin_config():
        """Display settings for the page (no secrets)."""
        return jsonify(
            {
                "timezone": settings.office_timezone,
                "near_office_meters": settings.near_office_meters,
            }
        )

    @app.post("/api/admin/login")
    def admin_login():
        if not login_limiter.allow(request.remote_addr or "unknown"):
            raise api_error(429, "rate_limited", "Too many sign-in attempts. Please wait a minute.")
        if len(password) < MIN_PASSWORD_LENGTH:
            raise api_error(
                503,
                "admin_not_configured",
                f"Sign-in is not set up. Set ADMIN_PASSWORD (at least {MIN_PASSWORD_LENGTH} characters) on the server.",
            )
        body = json_body()
        # Check both, so the answer does not reveal which one was wrong.
        name_ok, password_ok = matches(body.get("username"), username), matches(body.get("password"), password)
        if not (name_ok and password_ok):
            raise api_error(401, "invalid_login", "Wrong username or password.")
        session = Session(employee_id="", google_sub="admin", email="", name=username)
        token, expires_at = issue_session_token(
            session, signing_key, settings.session_ttl_seconds, audience=ADMIN_AUDIENCE
        )
        return jsonify({"session_token": token, "expires_at": expires_at, "username": username})

    @app.get("/api/admin/employees")
    @require_admin
    def admin_employees():
        by_email: dict[str, str] = {}
        for row in repository.list_employees():
            by_email.setdefault(row["email"], row["name"])
        return jsonify({"employees": [{"email": e, "name": n} for e, n in by_email.items()]})

    @app.get("/api/admin/attendance")
    @require_admin
    def admin_attendance():
        date_from, date_to = date_arg("from"), date_arg("to")
        if date_from and date_to and date_from > date_to:
            raise api_error(400, "invalid_request", "The start date must not be after the end date.")
        try:
            page = int(request.args.get("page", "1"))
        except ValueError:
            page = 0
        if not 1 <= page <= 100_000:
            raise api_error(400, "invalid_request", "'page' must be a positive whole number.")
        rows, total = repository.search_attendance(
            date_from=date_from,
            date_to=date_to,
            employee_email=request.args.get("employee", "").strip().lower() or None,
            limit=PAGE_SIZE,
            offset=(page - 1) * PAGE_SIZE,
        )

        def admin_record(row: dict) -> dict[str, Any]:
            return {**public_record(row), "near_office": row["distance_meters"] <= settings.near_office_meters}

        return jsonify(
            {"records": [admin_record(r) for r in rows], "total": total, "page": page, "page_size": PAGE_SIZE}
        )
