"""Persistence layer.

`SupabaseRepository` talks to Supabase PostgreSQL through its PostgREST API
using the *service role* key, which only ever lives on this backend. Row Level
Security is enabled on every table with no policies for anon/authenticated
roles, so the mobile app cannot read or write the database directly.

`InMemoryRepository` mirrors the same contract (including the
one-check-in-and-one-check-out-per-day unique constraints) for automated tests.
"""

from __future__ import annotations

import threading
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Protocol

import requests

from .geo import STATUS_CHECKED_OUT, STATUS_PRESENT


class RepositoryError(Exception):
    pass


class DuplicateAttendanceError(RepositoryError):
    """A check-in (or check-out) already exists for this employee/day."""


@dataclass
class NewAttendance:
    employee_id: str
    employee_name: str
    employee_email: str
    timestamp: datetime
    attendance_date: date
    latitude: float
    longitude: float
    accuracy_meters: float
    distance_meters: float
    within_radius: bool
    attendance_status: str
    is_mocked: bool

    def to_row(self) -> dict:
        return {
            "employee_id": self.employee_id,
            "employee_name": self.employee_name,
            "employee_email": self.employee_email,
            "timestamp": self.timestamp.isoformat(),
            "attendance_date": self.attendance_date.isoformat(),
            "latitude": self.latitude,
            "longitude": self.longitude,
            "accuracy_meters": self.accuracy_meters,
            "distance_meters": self.distance_meters,
            "within_radius": self.within_radius,
            "attendance_status": self.attendance_status,
            "is_mocked": self.is_mocked,
        }


class Repository(Protocol):
    def upsert_employee(self, *, google_sub: str, email: str, name: str) -> dict: ...
    def find_attendance(
        self, *, employee_email: str, attendance_date: date, status: str = STATUS_PRESENT
    ) -> dict | None: ...
    def insert_attendance(self, record: NewAttendance) -> dict: ...
    def list_attendance(self, *, employee_email: str, limit: int) -> list[dict]: ...
    def list_employees(self) -> list[dict]: ...
    def search_attendance(
        self,
        *,
        date_from: date | None,
        date_to: date | None,
        employee_email: str | None,
        limit: int,
        offset: int,
    ) -> tuple[list[dict], int]:
        """Newest first, plus the total number of matching records."""
        ...

    def ping(self) -> bool: ...


class InMemoryRepository:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.employees: dict[str, dict] = {}
        self.records: list[dict] = []

    def upsert_employee(self, *, google_sub: str, email: str, name: str) -> dict:
        with self._lock:
            existing = self.employees.get(google_sub)
            if existing:
                existing.update(email=email, name=name)
                return dict(existing)
            row = {"id": str(uuid.uuid4()), "google_sub": google_sub, "email": email, "name": name}
            self.employees[google_sub] = row
            return dict(row)

    def find_attendance(
        self, *, employee_email: str, attendance_date: date, status: str = STATUS_PRESENT
    ) -> dict | None:
        with self._lock:
            for r in self.records:
                if (
                    r["employee_email"] == employee_email
                    and r["attendance_date"] == attendance_date.isoformat()
                    and r["attendance_status"] == status
                ):
                    return dict(r)
        return None

    def insert_attendance(self, record: NewAttendance) -> dict:
        row = record.to_row()
        with self._lock:
            if row["attendance_status"] in (STATUS_PRESENT, STATUS_CHECKED_OUT) and any(
                r["employee_email"] == row["employee_email"]
                and r["attendance_date"] == row["attendance_date"]
                and r["attendance_status"] == row["attendance_status"]
                for r in self.records
            ):
                raise DuplicateAttendanceError()
            row["id"] = str(uuid.uuid4())
            self.records.append(row)
            return dict(row)

    def list_attendance(self, *, employee_email: str, limit: int) -> list[dict]:
        with self._lock:
            rows = [dict(r) for r in self.records if r["employee_email"] == employee_email]
        rows.sort(key=lambda r: r["timestamp"], reverse=True)
        return rows[:limit]

    def list_employees(self) -> list[dict]:
        with self._lock:
            rows = [{"email": e["email"], "name": e["name"]} for e in self.employees.values()]
        return sorted(rows, key=lambda r: r["name"])

    def search_attendance(
        self,
        *,
        date_from: date | None,
        date_to: date | None,
        employee_email: str | None,
        limit: int,
        offset: int,
    ) -> tuple[list[dict], int]:
        with self._lock:
            rows = [
                dict(r)
                for r in self.records
                if (date_from is None or r["attendance_date"] >= date_from.isoformat())
                and (date_to is None or r["attendance_date"] <= date_to.isoformat())
                and (employee_email is None or r["employee_email"] == employee_email)
            ]
        rows.sort(key=lambda r: r["timestamp"], reverse=True)
        return rows[offset : offset + limit], len(rows)

    def ping(self) -> bool:
        return True


class SupabaseRepository:
    def __init__(self, url: str, service_role_key: str, timeout: float = 10.0, session: requests.Session | None = None):
        self.base = f"{url.rstrip('/')}/rest/v1"
        self.timeout = timeout
        self.http = session or requests.Session()
        self.http.headers.update(
            {
                "apikey": service_role_key,
                "Authorization": f"Bearer {service_role_key}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            }
        )

    def _request(self, method: str, path: str, **kwargs) -> requests.Response:
        try:
            resp = self.http.request(method, f"{self.base}/{path}", timeout=self.timeout, **kwargs)
        except requests.RequestException as exc:
            raise RepositoryError(f"Database request failed: {exc.__class__.__name__}") from exc
        return resp

    @staticmethod
    def _raise_for(resp: requests.Response) -> None:
        if resp.status_code < 400:
            return
        code = ""
        try:
            code = (resp.json() or {}).get("code", "")
        except ValueError:
            pass
        if code == "23505":  # unique_violation
            raise DuplicateAttendanceError()
        raise RepositoryError(f"Database error HTTP {resp.status_code} {code}".strip())

    def upsert_employee(self, *, google_sub: str, email: str, name: str) -> dict:
        resp = self._request(
            "POST",
            "employees",
            params={"on_conflict": "google_sub"},
            headers={"Prefer": "resolution=merge-duplicates,return=representation"},
            json=[{"google_sub": google_sub, "email": email, "name": name, "last_login_at": datetime.now(timezone.utc).isoformat()}],
        )
        self._raise_for(resp)
        return resp.json()[0]

    def find_attendance(
        self, *, employee_email: str, attendance_date: date, status: str = STATUS_PRESENT
    ) -> dict | None:
        resp = self._request(
            "GET",
            "attendance_records",
            params={
                "select": "*",
                "employee_email": f"eq.{employee_email}",
                "attendance_date": f"eq.{attendance_date.isoformat()}",
                "attendance_status": f"eq.{status}",
                "limit": "1",
            },
        )
        self._raise_for(resp)
        rows = resp.json()
        return rows[0] if rows else None

    def insert_attendance(self, record: NewAttendance) -> dict:
        resp = self._request(
            "POST",
            "attendance_records",
            headers={"Prefer": "return=representation"},
            json=record.to_row(),
        )
        self._raise_for(resp)
        return resp.json()[0]

    def list_attendance(self, *, employee_email: str, limit: int) -> list[dict]:
        resp = self._request(
            "GET",
            "attendance_records",
            params={
                "select": "*",
                "employee_email": f"eq.{employee_email}",
                "order": "timestamp.desc",
                "limit": str(limit),
            },
        )
        self._raise_for(resp)
        return resp.json()

    def list_employees(self) -> list[dict]:
        resp = self._request("GET", "employees", params={"select": "email,name", "order": "name.asc"})
        self._raise_for(resp)
        return resp.json()

    def search_attendance(
        self,
        *,
        date_from: date | None,
        date_to: date | None,
        employee_email: str | None,
        limit: int,
        offset: int,
    ) -> tuple[list[dict], int]:
        params = [("select", "*"), ("order", "timestamp.desc,id.asc"), ("limit", str(limit)), ("offset", str(offset))]
        if date_from:
            params.append(("attendance_date", f"gte.{date_from.isoformat()}"))
        if date_to:
            params.append(("attendance_date", f"lte.{date_to.isoformat()}"))
        if employee_email:
            params.append(("employee_email", f"eq.{employee_email}"))
        resp = self._request("GET", "attendance_records", params=params, headers={"Prefer": "count=exact"})
        # Content-Range is "0-49/123", or "*/123" with HTTP 416 when the page is past the end.
        total_text = resp.headers.get("Content-Range", "").rpartition("/")[2]
        total = int(total_text) if total_text.isdigit() else 0
        if resp.status_code == 416:
            return [], total
        self._raise_for(resp)
        return resp.json(), total

    def ping(self) -> bool:
        try:
            resp = self._request("GET", "attendance_records", params={"select": "id", "limit": "1"})
        except RepositoryError:
            return False
        return resp.status_code < 400
