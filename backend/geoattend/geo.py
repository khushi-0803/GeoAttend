"""Geodesic helpers and the attendance decision rule."""

from __future__ import annotations

import math
from dataclasses import dataclass

EARTH_RADIUS_METERS = 6_371_008.8  # IUGG mean Earth radius

STATUS_PRESENT = "present"
STATUS_CHECKED_OUT = "checked_out"
STATUS_OUTSIDE_RADIUS = "outside_radius"
STATUS_LOW_ACCURACY = "low_accuracy"
STATUS_MOCK_LOCATION = "mock_location"

ALL_STATUSES = (
    STATUS_PRESENT,
    STATUS_CHECKED_OUT,
    STATUS_OUTSIDE_RADIUS,
    STATUS_LOW_ACCURACY,
    STATUS_MOCK_LOCATION,
)


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance between two WGS-84 points in metres."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * EARTH_RADIUS_METERS * math.asin(min(1.0, math.sqrt(a)))


@dataclass(frozen=True)
class Evaluation:
    distance_meters: float
    within_radius: bool
    attendance_status: str
    message: str

    @property
    def successful(self) -> bool:
        return self.attendance_status == STATUS_PRESENT


def evaluate_attendance(
    *,
    latitude: float,
    longitude: float,
    accuracy_meters: float,
    is_mocked: bool,
    office_latitude: float,
    office_longitude: float,
    allowed_radius_meters: float,
    max_location_accuracy_meters: float,
) -> Evaluation:
    """Decide whether a location reading counts as successful attendance.

    Order of checks:
      1. A mocked (fake GPS) reading is always rejected.
      2. A reading less precise than MAX_LOCATION_ACCURACY_METERS is rejected,
         because with a small radius we cannot tell inside from outside.
      3. Otherwise the reading must be within ALLOWED_RADIUS_METERS.
    """
    distance = haversine_meters(latitude, longitude, office_latitude, office_longitude)
    within = distance <= allowed_radius_meters
    rounded = round(distance, 1)

    if is_mocked:
        return Evaluation(
            rounded,
            within,
            STATUS_MOCK_LOCATION,
            "A mock/simulated location was detected. Disable any fake-GPS apps and try again.",
        )
    if accuracy_meters > max_location_accuracy_meters:
        return Evaluation(
            rounded,
            within,
            STATUS_LOW_ACCURACY,
            (
                f"Your location is only accurate to about {accuracy_meters:.0f} m; "
                f"at most {max_location_accuracy_meters:.0f} m is required. "
                "Move near a window or outdoors, wait a few seconds, and try again."
            ),
        )
    if not within:
        return Evaluation(
            rounded,
            within,
            STATUS_OUTSIDE_RADIUS,
            (
                f"You are about {distance:.0f} m from the office. "
                f"You must be within {allowed_radius_meters:.0f} m to mark attendance."
            ),
        )
    return Evaluation(rounded, within, STATUS_PRESENT, "Attendance marked successfully.")
