"""Citi Bike option for the commute comparison, from the free live GBFS feed.

Finds a dock with a bike near the start, a dock with space near the end,
and adds up walk + ride + walk. Prices are a planning estimate, not a quote.
Pricing: https://citibikenyc.com/pricing
"""

import math
import time

import requests

import routing
import nyc_boundary

GBFS_BASE = "https://gbfs.citibikenyc.com/gbfs/en"
CACHE_SECONDS = 60  # Citi Bike updates the feed about once a minute
REQUEST_TIMEOUT_SECONDS = 8

MAX_WALK_TO_DOCK_MILES = 0.5  # further than this and it's not a good option
BIKE_MIN_PER_MILE = 6         # 10 mph, a relaxed city riding pace
UNLOCK_MINUTES = 2            # finding the bike, unlocking, docking

SINGLE_RIDE_USD = 4.99        # classic bike, first 30 minutes
SINGLE_RIDE_MINUTES = 30
OVERTIME_USD_PER_MIN = 0.41
PRICING_URL = "https://citibikenyc.com/pricing"


class CitiBikeError(Exception):
    """Citi Bike data is unavailable."""


_cache = {}  # feed name -> (time downloaded, stations)


def _feed(name):
    saved = _cache.get(name)
    if saved and time.time() - saved[0] < CACHE_SECONDS:
        return saved[1]
    try:
        response = requests.get(f"{GBFS_BASE}/{name}.json", timeout=REQUEST_TIMEOUT_SECONDS)
        response.raise_for_status()
        stations = response.json()["data"]["stations"]
    except (requests.RequestException, ValueError, KeyError, TypeError) as error:
        raise CitiBikeError("Citi Bike data temporarily unavailable") from error
    _cache[name] = (time.time(), stations)
    return stations


def get_docks():
    """Every dock that is installed, with its live bike and space counts."""
    status = {s["station_id"]: s for s in _feed("station_status")}
    docks = []
    try:
        nyc_boundary.polygons()
    except (requests.RequestException, ValueError, KeyError, TypeError) as error:
        raise CitiBikeError("NYC borough boundaries unavailable") from error
    for info in _feed("station_information"):
        live = status.get(info["station_id"])
        if not live or not live.get("is_installed"):
            continue
        if not nyc_boundary.contains(info["lon"], info["lat"]):
            continue
        docks.append({
            "id": info["station_id"],
            "name": info["name"],
            "lat": info["lat"],
            "lon": info["lon"],
            "bikes": live.get("num_bikes_available", 0) if live.get("is_renting") else 0,
            "ebikes": live.get("num_ebikes_available", 0) if live.get("is_renting") else 0,
            "spaces": live.get("num_docks_available", 0) if live.get("is_returning") else 0,
        })
    return docks


def _miles(a, b):
    """Straight-line distance in miles."""
    lat1, lon1 = math.radians(a["lat"]), math.radians(a["lon"])
    lat2, lon2 = math.radians(b["lat"]), math.radians(b["lon"])
    h = (math.sin((lat2 - lat1) / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2)
    return 3958.8 * 2 * math.asin(math.sqrt(h))


def nearest_dock(place, docks, need):
    """Closest dock to `place` that has at least one of `need` ("bikes" or "spaces")."""
    usable = [d for d in docks if d[need] > 0]
    if not usable:
        return None
    dock = min(usable, key=lambda d: _miles(place, d))
    if _miles(place, dock) > MAX_WALK_TO_DOCK_MILES:
        return None
    return dock


def estimate_price(ride_minutes):
    over = max(0, math.ceil(ride_minutes - SINGLE_RIDE_MINUTES))
    return round(SINGLE_RIDE_USD + over * OVERTIME_USD_PER_MIN, 2)


def _ride(pickup, dropoff):
    """Ride distance and time: real cycling route if openrouteservice is set up,
    otherwise estimated from the straight-line distance."""
    try:
        route = routing.get_route(pickup, dropoff, "cycling-regular")
        return {
            "distance_miles": round(route["distance_m"] / routing.METERS_PER_MILE, 2),
            "minutes": round(route["duration_seconds"] / 60, 1),
            "coordinates": route.get("coordinates", []),
            "estimate_only": False,
        }
    except (requests.RequestException, KeyError, IndexError, TypeError, ValueError):
        miles = _miles(pickup, dropoff) * routing.GRID_DETOUR
        return {
            "distance_miles": round(miles, 2),
            "minutes": round(miles * BIKE_MIN_PER_MILE, 1),
            "coordinates": [[pickup["lon"], pickup["lat"]], [dropoff["lon"], dropoff["lat"]]],
            "estimate_only": True,
        }


def plan_ride(start, end):
    """Walk to a dock with a bike, ride, dock near the end, walk the rest."""
    docks = get_docks()
    pickup = nearest_dock(start, docks, "bikes")
    if not pickup:
        return {"available": False, "reason": "No Citi Bike with a free bike near the start"}
    dropoff = nearest_dock(end, docks, "spaces")
    if not dropoff:
        return {"available": False, "reason": "No Citi Bike dock with space near the destination"}
    if pickup["id"] == dropoff["id"]:
        return {"available": False, "reason": "Too close for a bike ride"}

    return ride_between(pickup, dropoff, start, end)


def ride_between(pickup, dropoff, start=None, end=None):
    walk_to = routing.estimate_walk(start, pickup)["total_eta_min"] if start else 0
    walk_from = routing.estimate_walk(dropoff, end)["total_eta_min"] if end else 0
    ride = _ride(pickup, dropoff)

    return {
        "available": True,
        "total_eta_min": round(walk_to + UNLOCK_MINUTES + ride["minutes"] + walk_from, 1),
        "walk_to_dock_min": walk_to,
        "ride_min": ride["minutes"],
        "walk_from_dock_min": walk_from,
        "distance_miles": ride["distance_miles"],
        "pickup": pickup,
        "dropoff": dropoff,
        "coordinates": ride["coordinates"],
        "estimate_only": ride["estimate_only"],
        "price_usd": estimate_price(ride["minutes"]),
        "price_note": "Single ride on a classic bike; members ride free for 45 min",
        "pricing_url": PRICING_URL,
        "source": "Citi Bike GBFS",
    }
