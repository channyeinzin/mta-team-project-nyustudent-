"""Build the five-borough MTA bus timetable atomically from the six GTFS feeds."""
import csv
import io
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import zipfile
from collections import defaultdict
from itertools import groupby
from datetime import date, timedelta

import requests

DB = Path(__file__).with_name("bus.db")
FEEDS = ("m", "b", "bx", "q", "si", "busco")
WEEK = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


def rows(z, name):
    if name + ".txt" in z.namelist():
        with z.open(name + ".txt") as raw:
            yield from csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig"))


def seconds(clock):
    if not clock:
        return None
    h, m, s = map(int, clock.split(":"))
    return 3600 * h + 60 * m + s


def service_days(z):
    days = set()
    for row in rows(z, "calendar"):
        day, end = (date.fromisoformat(row[k]) for k in ("start_date", "end_date"))
        while day <= end:
            if row[WEEK[day.weekday()]] == "1":
                days.add((row["service_id"], day.strftime("%Y%m%d")))
            day += timedelta(days=1)
    for row in rows(z, "calendar_dates"):
        key = (row["service_id"], row["date"])
        if row["exception_type"] == "1":
            days.add(key)
        else:
            days.discard(key)
    return days


def timed_calls(calls):
    """Interpolate missing intermediate times between GTFS timepoints."""
    calls.sort(key=lambda c: c[0])
    timed = [i for i, c in enumerate(calls) if c[2] is not None]
    for a, b in zip(timed, timed[1:]):
        start, end = calls[a][3], calls[b][2]
        for i in range(a + 1, b):
            calls[i][2] = calls[i][3] = round(start + (end - start) * (i - a) / (b - a))
    return calls


def import_feed(db, feed, z):
    routes = {r["route_id"]: r["route_short_name"] or r["route_id"] for r in rows(z, "routes")}
    stops = {}
    for r in rows(z, "stops"):
        if r.get("location_type") not in ("", None, "0"):
            continue
        # Adjacent borough feeds can publish the same physical boarding stop.
        stop_key = (r["stop_id"], float(r["stop_lat"]), float(r["stop_lon"]))
        db.execute("INSERT OR IGNORE INTO stops(code,lat,lon,name) VALUES(?,?,?,?)",
                   (*stop_key, r["stop_name"]))
        stops[r["stop_id"]] = db.execute(
            "SELECT id FROM stops WHERE code=? AND lat=? AND lon=?", stop_key
        ).fetchone()[0]
    service = {}
    for sid, day in service_days(z):
        if sid not in service:
            service[sid] = db.execute("INSERT INTO services DEFAULT VALUES").lastrowid
        db.execute("INSERT INTO days VALUES(?,?)", (day, service[sid]))
    shapes = defaultdict(list)
    for r in rows(z, "shapes"):
        shapes[r["shape_id"]].append((int(r["shape_pt_sequence"]), float(r["shape_pt_lon"]), float(r["shape_pt_lat"])))
    for sid, pts in shapes.items():
        coords = [(lon, lat) for _, lon, lat in sorted(pts)]
        db.execute("INSERT INTO shapes VALUES(?,?)", (feed + ":" + sid, json.dumps(coords, separators=(",", ":"))))
    trips = {}
    for r in rows(z, "trips"):
        sid = service.get(r["service_id"])
        if not sid:
            continue
        trips[r["trip_id"]] = (db.execute("INSERT INTO trips(line,shape,headsign) VALUES(?,?,?)",
            (routes[r["route_id"]], feed + ":" + r.get("shape_id", ""), r.get("trip_headsign", ""))).lastrowid, sid)

    # Stage on disk so the build's memory does not grow with every scheduled stop.
    db.execute("CREATE TEMP TABLE calls(trip INTEGER,seq INTEGER,stop INTEGER,arr INTEGER,dep INTEGER,pick INTEGER,dropoff INTEGER,PRIMARY KEY(trip,seq)) WITHOUT ROWID")
    def calls():
        for r in rows(z, "stop_times"):
            trip = trips.get(r["trip_id"])
            stop = stops.get(r["stop_id"])
            if trip and stop:
                arr, dep = seconds(r["arrival_time"]), seconds(r["departure_time"])
                yield (trip[0], int(r["stop_sequence"]), stop, arr if arr is not None else dep,
                       dep if dep is not None else arr, r.get("pickup_type", "0") in ("", "0"),
                       r.get("drop_off_type", "0") in ("", "0"))
    db.executemany("INSERT INTO calls VALUES(?,?,?,?,?,?,?)", calls())
    service_by_trip = dict(trips.values())
    def connections():
        for trip, group in groupby(db.execute("SELECT * FROM calls ORDER BY trip,seq"), key=lambda r: r[0]):
            calls = timed_calls([list(r[1:]) for r in group])
            for a, b in zip(calls, calls[1:]):
                if a[3] is not None and b[2] is not None and a[3] <= b[2]:
                    yield (service_by_trip[trip], a[3], b[2], trip, a[0], a[1], b[1], a[4], b[5])
    db.executemany("INSERT INTO edges VALUES(?,?,?,?,?,?,?,?,?)", connections())
    db.execute("DROP TABLE calls")
    db.commit()


def main():
    with tempfile.TemporaryDirectory(dir=DB.parent) as directory:
        target = Path(directory) / "bus.db"
        db = sqlite3.connect(target)
        try:
            db.executescript("""
                PRAGMA temp_store=FILE;
                CREATE TABLE stops(id INTEGER PRIMARY KEY,name TEXT,lat REAL,lon REAL,code TEXT,UNIQUE(code,lat,lon));
                CREATE TABLE trips(id INTEGER PRIMARY KEY,line,shape,headsign);
                CREATE TABLE shapes(id TEXT PRIMARY KEY,coords);
                CREATE TABLE services(id INTEGER PRIMARY KEY);
                CREATE TABLE days(day TEXT,service INTEGER,PRIMARY KEY(day,service)) WITHOUT ROWID;
                CREATE TABLE edges(service INTEGER,dep INTEGER,arr INTEGER,trip INTEGER,seq INTEGER,
                    origin INTEGER,dest INTEGER,pick INTEGER,dropoff INTEGER);
            """)
            for feed in FEEDS:
                print("Importing bus feed", feed, flush=True)
                url = f"https://rrgtfsfeeds.s3.amazonaws.com/gtfs_{feed}.zip"
                with requests.get(url, stream=True, timeout=90) as resp, tempfile.TemporaryFile() as archive:
                    resp.raise_for_status()
                    for chunk in resp.iter_content(1024 * 1024):
                        archive.write(chunk)
                    with zipfile.ZipFile(archive) as z:
                        import_feed(db, feed, z)
            db.executescript("CREATE INDEX board ON edges(service,dep,trip,seq); CREATE INDEX ride ON edges(trip,seq);")
        finally:
            db.close()
        os.replace(target, DB)


if __name__ == "__main__":
    main()
