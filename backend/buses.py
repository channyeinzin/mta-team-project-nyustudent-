"""Earliest scheduled bus arrival using MTA connections and walking transfers."""
from collections import defaultdict
from contextlib import closing
from datetime import datetime, timedelta
from functools import lru_cache
import heapq
import json
import math
import os
import sqlite3
import time
from threading import Lock
from zoneinfo import ZoneInfo

from flask import Blueprint, jsonify, request
from google.protobuf.message import DecodeError
from google.transit import gtfs_realtime_pb2
import requests

import database
from import_bus import DB

api = Blueprint("buses", __name__, url_prefix="/api/bus")
NY = ZoneInfo("America/New_York")
HORIZON = 4 * 3600
GRID = 0.005


def connect():
    return sqlite3.connect(DB.as_uri() + "?mode=ro", uri=True)


@lru_cache(maxsize=1)
def catalog():
    with closing(connect()) as db:
        stops = {i: dict(id=i, name=n, lat=y, lon=x) for i,n,y,x in db.execute("SELECT id,name,lat,lon FROM stops")}
    cells = defaultdict(list)
    for s in stops.values():
        cells[cell(s)].append(s)
    return stops, cells


def cell(p):
    return math.floor(p["lat"] / GRID), math.floor(p["lon"] / GRID)


def nearby(place, miles):
    y, x = cell(place)
    rad = math.ceil(miles / 0.24)
    cells = catalog()[1]
    for iy in range(y-rad, y+rad+1):
        for ix in range(x-rad, x+rad+1):
            for s in cells.get((iy, ix), ()):
                dist = database.distance_miles(place["lat"], place["lon"], s["lat"], s["lon"])
                if dist <= miles:
                    yield s["id"], math.ceil(dist * 1.3 * 1200)


@lru_cache(maxsize=18000)
def transfers(stop):
    return tuple(nearby(catalog()[0][stop], 0.13))


def edges(db, now, end, offset, day):
    for dep,trip,seq,arr,a,b,pick,dropoff in db.execute("""
        SELECT dep,trip,seq,arr,origin,dest,pick,dropoff FROM edges
        WHERE service IN (SELECT service FROM days WHERE day=?) AND dep BETWEEN ? AND ?
        ORDER BY dep,trip,seq""", (day, now-offset, end-offset)):
        yield dep+offset, trip, seq, arr+offset, a, b, pick, dropoff, offset


def ride_leg(db, trip, first, last, depart, arrive):
    line, shape, headsign = db.execute("SELECT line,shape,headsign FROM trips WHERE id=?", (trip,)).fetchone()
    edges = list(db.execute("SELECT origin,dest FROM edges WHERE trip=? AND seq BETWEEN ? AND ? ORDER BY seq",
                            (trip,first,last)))
    stops = [catalog()[0][i] for i in [edges[0][0]]+[r[1] for r in edges]]
    points = [[s["lon"], s["lat"]] for s in stops]
    row = db.execute("SELECT coords FROM shapes WHERE id=?", (shape,)).fetchone()
    if row:
        coords = json.loads(row[0])
        # Match the complete ordered stop sequence so loops cannot snap the end behind the origin.
        i = 0
        indices = []
        for lon, lat in points:
            i = min(range(i,len(coords)), key=lambda k: (0.76*(coords[k][0]-lon))**2+(coords[k][1]-lat)**2)
            indices.append(i)
        if indices[-1] > indices[0]:
            points = coords[indices[0]:indices[-1]+1]
    return dict(line=line, headsign=headsign, stops=stops, coordinates=points, depart=depart, arrive=arrive)


def plan(db, origin, dest, exact, now, nearest_limit=None, max_rides=None):
    starts = dict([(origin["id"], 0)] if exact else nearby(origin, .45))
    ends = dict([(dest["id"], 0)] if exact else nearby(dest, .45))
    if nearest_limit is not None:
        starts = dict(sorted(starts.items(), key=lambda p: p[1])[:nearest_limit])
        ends = dict(sorted(ends.items(), key=lambda p: p[1])[:nearest_limit])
    if max_rides is not None:
        return plan_limited(db, starts, ends, now, max_rides)
    # Each label holds when a rider can board and an immutable history of completed rides.
    ready = {s: (now+walk, None) for s,walk in starts.items()}
    if not ready or not ends:
        return None
    streams = []
    today = datetime.fromtimestamp(now, NY).date()
    for delta in (-1,0,1):
        day = today + timedelta(days=delta)
        noon = datetime.combine(day, datetime.min.time(), NY).replace(hour=12)
        offset = int(noon.timestamp()) - 43200
        streams.append(edges(db, now, now+HORIZON, offset, day.strftime("%Y%m%d")))
    onboard, reached = {}, {}
    best, history = now + HORIZON + 1, None
    for dep, trip, seq, arr, a, b, pick, dropoff, offset in heapq.merge(*streams):
        if dep >= best:
            break
        run = (trip, offset)
        if run not in onboard:
            if not pick or a not in ready or ready[a][0] > dep:
                continue
            onboard[run] = (seq, dep, ready[a][1])
        if not dropoff or arr >= reached.get(b, best):
            continue
        reached[b] = arr
        first, depart, previous = onboard[run]
        path = ((trip,first,seq,depart,arr), previous)
        if b in ends and arr + ends[b] < best:
            best, history = arr + ends[b], path
        for other, walk in transfers(b):
            next_time = arr + max(60, walk)
            if next_time < ready.get(other, (best,))[0]:
                ready[other] = (next_time, path)
    return finish_plan(db, starts, ends, now, best, history)


def finish_plan(db, starts, ends, now, best, history):
    if not history:
        return None
    legs = []
    while history:
        ride, history = history
        legs.append(ride_leg(db, *ride))
    legs.reverse()
    # Door-to-door duration includes the initial wait, transfer gaps and walks.
    origin_walk = starts.get(legs[0]["stops"][0]["id"], 0)
    destination_walk = ends.get(legs[-1]["stops"][-1]["id"], 0)
    return dict(minutes=math.ceil((best-now)/60), arrive=best, legs=legs,
                origin_walk_sec=origin_walk, destination_walk_sec=destination_walk,
                initial_wait_sec=max(0, legs[0]["depart"] - now - origin_walk),
                ride_sec=sum(leg["arrive"] - leg["depart"] for leg in legs),
                coordinates=[pt for leg in legs for pt in leg["coordinates"]])


def plan_limited(db, starts, ends, now, max_rides):
    """Earliest arrival with a boarding cap. Labels retain ride count so an
    earlier arrival with too many transfers cannot suppress a feasible option."""
    if not starts or not ends or max_rides < 1:
        return None
    ready = {(s, 0): (now + walk, None) for s, walk in starts.items()}
    streams = []
    today = datetime.fromtimestamp(now, NY).date()
    for delta in (-1, 0, 1):
        day = today + timedelta(days=delta)
        noon = datetime.combine(day, datetime.min.time(), NY).replace(hour=12)
        offset = int(noon.timestamp()) - 43200
        streams.append(edges(db, now, now + HORIZON, offset, day.strftime("%Y%m%d")))
    onboard, reached = {}, {}
    best, history = now + HORIZON + 1, None
    for dep, trip, seq, arr, a, b, pick, dropoff, offset in heapq.merge(*streams):
        if dep >= best:
            break
        for rides in range(1, max_rides + 1):
            run = (trip, offset, rides)
            if run not in onboard:
                label = ready.get((a, rides - 1))
                if not pick or label is None or label[0] > dep:
                    continue
                onboard[run] = (seq, dep, label[1])
            if not dropoff or arr >= reached.get((b, rides), best):
                continue
            reached[b, rides] = arr
            first, depart, previous = onboard[run]
            path = ((trip, first, seq, depart, arr), previous)
            if b in ends and arr + ends[b] < best:
                best, history = arr + ends[b], path
            if rides < max_rides:
                for other, walk in transfers(b):
                    next_time = arr + max(60, walk)
                    if next_time < ready.get((other, rides), (best,))[0]:
                        ready[other, rides] = (next_time, path)
    return finish_plan(db, starts, ends, now, best, history)


@api.before_request
def imported():
    if request.endpoint != "buses.vehicles" and not DB.is_file():
        return jsonify(error="Bus timetable unavailable"), 503


@api.get("/stops")
def stops():
    return jsonify(stops=list(catalog()[0].values()))


@api.get("/plan")
def planner():
    exact = request.args.get("endpoints") == "bus"
    if exact:
        ids = [request.args.get(k, type=int) for k in ("from","to")]
        endpoints = [catalog()[0].get(i) for i in ids]
    else:
        endpoints = [database.get_station(request.args.get(k)) for k in ("from","to")]
    if not all(endpoints) or endpoints[0]["id"] == endpoints[1]["id"]:
        return jsonify(error="Choose two different stops"), 400
    with closing(connect()) as db:
        route = plan(db, *endpoints, exact, int(time.time()))
    return jsonify(route=route)


vehicle_cache = (0, [])
vehicle_lock = Lock()


@api.after_request
def prevent_vehicle_cache(response):
    if request.endpoint == "buses.vehicles":
        response.headers["Cache-Control"] = "no-store"
    return response


@api.get("/vehicles")
def vehicles():
    global vehicle_cache
    key = os.environ.get("MTA_BUS_TIME_API_KEY", "").strip()
    if not key or key.startswith("INSERT_"):
        return jsonify(available=False, reason="key", vehicles=[])
    with vehicle_lock:
        now = int(time.time())
        if now - vehicle_cache[0] >= 15:
            try:
                res = requests.get("https://gtfsrt.prod.obanyc.com/vehiclePositions", params={"key":key}, timeout=7)
                res.raise_for_status()
                feed = gtfs_realtime_pb2.FeedMessage()
                feed.ParseFromString(res.content)
                items = []
                for entity in feed.entity:
                    if not entity.HasField("vehicle"):
                        continue
                    v = entity.vehicle
                    stamp = v.timestamp or feed.header.timestamp
                    if v.HasField("position") and v.trip.route_id and stamp and -15 <= now-stamp < 180:
                        line = v.trip.route_id.split("_")[-1]
                        # Stable vehicle identity is required across feed snapshots.
                        vehicle_id = v.vehicle.id or entity.id
                        if not vehicle_id:
                            continue
                        items.append(dict(id=str(vehicle_id), line=line, lat=v.position.latitude,
                                          lon=v.position.longitude, timestamp=stamp))
                vehicle_cache = (now, items)
            except (requests.RequestException, DecodeError):
                return jsonify(available=False, reason="feed", vehicles=[])
        current = [v for v in vehicle_cache[1] if -15 <= now-v["timestamp"] < 180]
        return jsonify(available=bool(current), reason=None if current else "no_fresh_positions", vehicles=current)
