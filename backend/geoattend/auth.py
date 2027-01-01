"""Google ID-token verification and backend session tokens.

Flow:
  1. The mobile app signs the employee in with Google (native SDK) and
     receives a Google-signed ID token.
  2. POST /api/auth/google sends that ID token here. We verify its signature,
     issuer, expiry and audience against Google's public keys, and require a
     verified email.
  3. We issue our own short-lived session JWT (HS256) carrying the verified
     identity. Every attendance call identifies the employee *only* from this
     token, never from names/emails in the request body.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Callable, Protocol

import jwt

VALID_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}
SESSION_ISSUER = "geoattend-backend"
SESSION_AUDIENCE = "geoattend-mobile"
ADMIN_AUDIENCE = "geoattend-admin"


class AuthError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str
    email: str
    name: str
    picture: str | None = None


class GoogleTokenVerifier(Protocol):
    def __call__(self, token: str) -> GoogleIdentity: ...


def make_google_verifier(client_ids: tuple[str, ...]) -> GoogleTokenVerifier:
    """Return a verifier that checks tokens against Google's public certs."""
    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token as google_id_token

    transport = google_requests.Request()

    def verify(token: str) -> GoogleIdentity:
        try:
            # audience=None here, checked against our allowed list just below.
            claims = google_id_token.verify_oauth2_token(token, transport, audience=None)
        except ValueError as exc:  # bad signature, expired, malformed …
            raise AuthError("invalid_google_token", "Google sign-in could not be verified.") from exc
        return identity_from_claims(claims, client_ids)

    return verify


def identity_from_claims(claims: dict, client_ids: tuple[str, ...]) -> GoogleIdentity:
    """Validate already-signature-checked Google claims and extract identity."""
    if claims.get("iss") not in VALID_ISSUERS:
        raise AuthError("invalid_google_token", "Token was not issued by Google.")
    if claims.get("aud") not in client_ids:
        raise AuthError("invalid_google_token", "Token was issued for a different application.")
    if claims.get("exp", 0) < time.time():
        raise AuthError("invalid_google_token", "Google sign-in has expired. Please sign in again.")

    email = (claims.get("email") or "").strip().lower()
    verified = claims.get("email_verified")
    if isinstance(verified, str):
        verified = verified.lower() == "true"
    if not email or not verified:
        raise AuthError("email_not_verified", "Your Google account email is not verified.")

    sub = str(claims.get("sub") or "").strip()
    if not sub:
        raise AuthError("invalid_google_token", "Token is missing the account identifier.")

    name = (claims.get("name") or "").strip() or email.split("@")[0]
    return GoogleIdentity(sub=sub, email=email, name=name[:200], picture=claims.get("picture"))


@dataclass(frozen=True)
class Session:
    employee_id: str
    google_sub: str
    email: str
    name: str


def issue_session_token(
    session: Session,
    secret: str,
    ttl_seconds: int,
    now: Callable[[], float] = time.time,
    audience: str = SESSION_AUDIENCE,
) -> tuple[str, int]:
    issued = int(now())
    expires = issued + ttl_seconds
    payload = {
        "iss": SESSION_ISSUER,
        "aud": audience,
        "sub": session.google_sub,
        "eid": session.employee_id,
        "email": session.email,
        "name": session.name,
        "iat": issued,
        "exp": expires,
    }
    return jwt.encode(payload, secret, algorithm="HS256"), expires


def decode_session_token(token: str, secret: str, audience: str = SESSION_AUDIENCE) -> Session:
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            audience=audience,
            issuer=SESSION_ISSUER,
            options={"require": ["exp", "iat", "sub", "aud", "iss"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise AuthError("session_expired", "Your session has expired. Please sign in again.") from exc
    except jwt.PyJWTError as exc:
        raise AuthError("invalid_session", "Invalid session. Please sign in again.") from exc
    return Session(
        employee_id=str(payload.get("eid") or ""),
        google_sub=payload["sub"],
        email=payload.get("email", ""),
        name=payload.get("name", ""),
    )
