from unittest.mock import patch

import requests

import citibike
from app import app

START = {"lat": 40.7359, "lon": -73.9911}  # Union Sq
END = {"lat": 40.7580, "lon": -73.9855}    # Times Sq


def dock(id, lat, lon, bikes=5, spaces=5):
    return {"id": id, "name": id, "lat": lat, "lon": lon,
            "bikes": bikes, "ebikes": 0, "spaces": spaces}


def no_ors(*args, **kwargs):
    raise ValueError("ORS_API_KEY is not configured")


def test_price_single_ride_and_overtime():
    assert citibike.estimate_price(12) == 4.99
    assert citibike.estimate_price(30) == 4.99
    assert citibike.estimate_price(32.5) == round(4.99 + 3 * 0.41, 2)


def test_nearest_dock_skips_empty_and_far_docks():
    docks = [
        dock("empty", 40.7360, -73.9911, bikes=0),
        dock("near", 40.7370, -73.9911),
        dock("far", 40.80, -73.95),
    ]
    assert citibike.nearest_dock(START, docks, "bikes")["id"] == "near"
    assert citibike.nearest_dock({"lat": 40.60, "lon": -74.10}, docks, "bikes") is None


def test_plan_ride_adds_walk_ride_and_walk():
    docks = [dock("a", 40.7362, -73.9910), dock("b", 40.7578, -73.9856)]
    with patch("citibike.get_docks", return_value=docks), \
         patch("citibike.routing.get_route", side_effect=no_ors):
        ride = citibike.plan_ride(START, END)

    assert ride["available"] is True
    assert ride["pickup"]["id"] == "a" and ride["dropoff"]["id"] == "b"
    assert ride["estimate_only"] is True
    assert ride["total_eta_min"] == round(
        ride["walk_to_dock_min"] + citibike.UNLOCK_MINUTES
        + ride["ride_min"] + ride["walk_from_dock_min"], 1)
    assert ride["price_usd"] == 4.99


def test_plan_ride_without_free_bikes():
    docks = [dock("a", 40.7362, -73.9910, bikes=0), dock("b", 40.7578, -73.9856)]
    with patch("citibike.get_docks", return_value=docks):
        ride = citibike.plan_ride(START, END)
    assert ride["available"] is False


def test_compare_keeps_working_when_citi_bike_is_down():
    with app.test_client() as client:
        with patch("app.mta.plan_trip", return_value=[]), \
             patch("app.routing.get_route", side_effect=requests.Timeout("down")), \
             patch("citibike.requests.get", side_effect=requests.Timeout("down")):
            citibike._cache.clear()
            response = client.get("/api/commute/compare?from=127&to=120")

    assert response.status_code == 200
    data = response.get_json()
    assert data["citibike"]["available"] is False
    assert data["walking"]["available"] is True
