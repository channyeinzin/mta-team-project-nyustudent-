"""Tests for live train movement (get_trains). No internet: we build fake MTA feeds."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from google.transit import gtfs_realtime_pb2  # noqa: E402

import mta  # noqa: E402

NOW = 1_800_000_000

STATIONS = {
    "L03": {"id": "L03", "name": "14 St-Union Sq", "lat": 40.7348, "lon": -73.9907},
    "L02": {"id": "L02", "name": "6 Av", "lat": 40.7377, "lon": -73.9969},
    "L01": {"id": "L01", "name": "8 Av", "lat": 40.7398, "lon": -74.0025},
}


def make_feed(trips, stopped=None):
    """trips: {trip id: [(platform, time), ...]}; stopped: {trip id: platform}"""
    feed = gtfs_realtime_pb2.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    feed.header.timestamp = NOW
    for trip_id, stops in trips.items():
        entity = feed.entity.add(id=trip_id)
        entity.trip_update.trip.trip_id = trip_id
        entity.trip_update.trip.route_id = "L"
        for platform, t in stops:
            update = entity.trip_update.stop_time_update.add(stop_id=platform)
            update.arrival.time = t
            update.departure.time = t
    for trip_id, platform in (stopped or {}).items():
        entity = feed.entity.add(id=trip_id + "-v")
        entity.vehicle.trip.trip_id = trip_id
        entity.vehicle.stop_id = platform
        entity.vehicle.current_status = gtfs_realtime_pb2.VehiclePosition.STOPPED_AT
    return feed


def trains_for(feed, monkeypatch):
    monkeypatch.setattr(mta, "_load_feeds", lambda routes=None: [feed])
    monkeypatch.setattr(mta.time, "time", lambda: NOW)
    monkeypatch.setattr(mta, "_current_skipped_stops", lambda: set())
    return {t["trip_id"]: t for t in mta.get_trains(STATIONS, ["L"])}


def test_previous_stop_learned_from_train_behind(monkeypatch):
    # Train "front" only lists its next stop (L01). Train "back" shows L02 -> L01 takes 90 s.
    feed = make_feed({
        "front": [("L01N", NOW + 30)],
        "back": [("L02N", NOW + 300), ("L01N", NOW + 390)],
    })
    front = trains_for(feed, monkeypatch)["front"]

    assert front["from_stop"] == "6 Av"
    assert (front["from_lat"], front["from_lon"]) == (40.7377, -73.9969)
    assert front["arrival_time"] == NOW + 30
    assert front["depart_time"] == NOW + 30 - 90  # left 60 s ago, 2/3 of the way there


def test_previous_stop_from_own_trip_when_feed_keeps_it(monkeypatch):
    feed = make_feed({"t": [("L03N", NOW - 40), ("L02N", NOW + 80)]})
    t = trains_for(feed, monkeypatch)["t"]
    assert t["from_stop"] == "14 St-Union Sq"
    assert t["depart_time"] == NOW - 40


def test_unknown_previous_stop_falls_back_to_next_station(monkeypatch):
    feed = make_feed({"lonely": [("L03N", NOW + 60), ("L02N", NOW + 150)]})
    t = trains_for(feed, monkeypatch)["lonely"]
    assert t["from_lat"] is None and t["depart_time"] is None
    assert (t["lat"], t["lon"]) == (40.7348, -73.9907)


def test_train_stopped_at_next_station_sits_there(monkeypatch):
    feed = make_feed(
        {"front": [("L01N", NOW + 20)], "back": [("L02N", NOW + 300), ("L01N", NOW + 390)]},
        stopped={"front": "L01N"},
    )
    t = trains_for(feed, monkeypatch)["front"]
    assert (t["from_lat"], t["from_lon"]) == (t["lat"], t["lon"])


def test_silly_ride_times_are_clamped(monkeypatch):
    feed = make_feed({"t": [("L03N", NOW - 5000), ("L02N", NOW + 60)]})
    t = trains_for(feed, monkeypatch)["t"]
    assert t["arrival_time"] - t["depart_time"] == mta.MAX_SEGMENT_SECONDS
