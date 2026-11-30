"""Address-based bus, Citi Bike and taxi planning, without subway IDs."""
from contextlib import closing
from functools import lru_cache
import math
import os
import time
from threading import Lock

import requests
from flask import Blueprint, jsonify, request
from google.protobuf.message import DecodeError
from google.transit import gtfs_realtime_pb2

import buses
import citibike
import routing
import taxi
import trip_options
import place_lookup
from bus_alert_format import format_alert
from import_bus import DB

api = Blueprint("multimodal", __name__, url_prefix="/api")
GEOSEARCH = "https://geosearch.planninglabs.nyc/v2/autocomplete"


def place(prefix):
    lat = request.args.get(prefix + "_lat", type=float)
    lon = request.args.get(prefix + "_lon", type=float)
    if lat is None or lon is None or not (40.47 <= lat <= 40.93 and -74.30 <= lon <= -73.65):
        raise ValueError("Choose a location in New York City")
    return {"lat": lat, "lon": lon}


def endpoints():
    start, end = place("from"), place("to")
    if start == end:
        raise ValueError("Choose a different destination")
    return start, end


@api.get("/places")
def places():
    query = request.args.get("q", "").strip()
    if len(query) < 3:
        return jsonify(places=[])
    if len(query) > 200:
        return jsonify(error="Address is too long"), 400
    params = {"text": query, "size": 8}
    focus = None
    try:
        focus = place("focus")
        params.update({"focus.point.lat": focus["lat"], "focus.point.lon": focus["lon"]})
    except ValueError:
        pass
    local = place_lookup.local_places(query, focus)
    try:
        response = requests.get(GEOSEARCH, params=params, timeout=6)
        response.raise_for_status()
        results = []
        for feature in response.json()["features"]:
            lon, lat = feature["geometry"]["coordinates"]
            props = feature["properties"]
            results.append({"id": props.get("gid") or f"{lat},{lon}", "name": props["label"], "lat": lat, "lon": lon})
        # For street/station names, local named stops are useful before address guesses.
        # A specific house number should favor the geocoder.
        import re
        specific = bool(re.match(r"^\d+\s+(?!st\b|street\b|ave\b|avenue\b)\D", query.lower()))
        merged = results + local if specific else local + results
        return jsonify(places=merged[:12])
    except (requests.RequestException, KeyError, TypeError, ValueError):
        if local:
            return jsonify(places=local)
        return jsonify(error="Address search unavailable"), 503


@api.get("/bus/address-plan")
def bus_address_plan():
    try:
        start, end = endpoints()
    except ValueError as error:
        return jsonify(error=str(error)), 400
    if not DB.is_file():
        return jsonify(error="Bus timetable unavailable"), 503
    now = int(time.time())
    with closing(buses.connect()) as db:
        options = trip_options.bus_options(db, start, end, now)
    return jsonify(route=options[0] if options else None, options=options, planned_at=now, source="MTA GTFS scheduled timetable")


@api.get("/bus/lines")
def bus_lines():
    if not DB.is_file():
        return jsonify(error="Bus timetable unavailable"), 503
    with closing(buses.connect()) as db:
        lines = [r[0] for r in db.execute("SELECT DISTINCT line FROM trips ORDER BY line")]
    return jsonify(lines=lines)


@api.get("/bus/line")
def bus_line():
    line = request.args.get("line", "")
    if not line or len(line) > 20:
        return jsonify(error="Select a bus line"), 400
    if not DB.is_file():
        return jsonify(error="Bus timetable unavailable"), 503
    import json
    with closing(buses.connect()) as db:
        shapes = [json.loads(r[0]) for r in db.execute("""
            SELECT DISTINCT s.coords FROM shapes s
            JOIN (SELECT DISTINCT shape FROM trips WHERE line=?) t ON s.id=t.shape
        """, (line,))]
        if not shapes:
            return jsonify(error="Bus line not found"), 404
        stop_ids = [r[0] for r in db.execute("""
            SELECT e.origin FROM edges e JOIN trips t ON t.id=e.trip WHERE t.line=?
            UNION SELECT e.dest FROM edges e JOIN trips t ON t.id=e.trip WHERE t.line=?
        """, (line, line))]
    return jsonify(line=line, shapes=shapes, stop_ids=stop_ids)


_alert_cache = (0, None)
_alert_lock = Lock()


def _spanish(field):
    return next((t.text for t in field.translation if t.language.lower().startswith("es") and t.text), None)


def _translated(field):
    translations = list(field.translation)
    return next((t.text for t in translations if t.language in ("en", "en-US")), translations[0].text if translations else "")


@api.get("/bus/status")
def bus_status():
    global _alert_cache
    key = os.environ.get("MTA_BUS_TIME_API_KEY", "").strip()
    if not key or key.startswith("INSERT_"):
        return jsonify(available=False, reason="key", alerts=[])
    with _alert_lock:
        now = int(time.time())
        if _alert_cache[1] is not None and now - _alert_cache[0] < 60:
            return jsonify(available=True, alerts=_alert_cache[1])
        try:
            response = requests.get("https://gtfsrt.prod.obanyc.com/alerts", params={"key": key}, timeout=7)
            response.raise_for_status()
            feed = gtfs_realtime_pb2.FeedMessage()
            feed.ParseFromString(response.content)
            alerts = []
            for entity in feed.entity:
                if not entity.HasField("alert"):
                    continue
                alert = entity.alert
                if alert.active_period and not any((not p.start or p.start <= now) and (not p.end or p.end >= now) for p in alert.active_period):
                    continue
                alerts.append({"id": entity.id, "lines": sorted({e.route_id.split("_")[-1] for e in alert.informed_entity if e.route_id}),
                               "title": _translated(alert.header_text), "description": _translated(alert.description_text),
                               "title_es": _spanish(alert.header_text), "description_es": _spanish(alert.description_text)})
            alerts = [format_alert(a) for a in alerts]
            _alert_cache = now, alerts
            return jsonify(available=True, alerts=alerts)
        except (requests.RequestException, DecodeError):
            return jsonify(available=False, reason="feed", alerts=[])


@api.get("/citibike/address-plan")
def bike_address_plan():
    try:
        start, end = endpoints()
        return jsonify(trip_options.bike_options(start, end))
    except ValueError as error:
        return jsonify(error=str(error)), 400
    except citibike.CitiBikeError:
        return jsonify(error="Citi Bike data unavailable"), 503


@api.get("/taxi/estimate")
def taxi_estimate():
    try:
        start, end = endpoints()
    except ValueError as error:
        return jsonify(error=str(error)), 400
    try:
        drive = routing.get_route(start, end, "driving-car")
        distance_m, duration = drive["distance_m"], drive["duration_seconds"]
        points = drive.get("coordinates", [])
        estimated = False
    except (requests.RequestException, KeyError, IndexError, TypeError, ValueError):
        # Do not present a straight line as a real drivable route.
        distance_m = routing.estimate_walk(start, end)["distance_miles"] * routing.METERS_PER_MILE
        duration = distance_m / routing.METERS_PER_MILE * 60 * 60 / 12
        points, estimated = [], True
    fare = taxi.estimate_fare(distance_m, duration)
    return jsonify(available=True, total_eta_min=round(duration / 60 + 5, 1), fare=fare,
                   coordinates=points, estimate_only=estimated, pickup_assumption_min=5)
