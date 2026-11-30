"""Live train positions: trains are placed between the station they left and the
next one, by how much of the ride has passed. No internet needed."""

import os
import sys

import pytest
from google.transit import gtfs_realtime_pb2

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import mta  # noqa: E402

NOW = 1_800_000_000
STATIONS = {
    "L01": {"id": "L01", "name": "8 Av", "lat": 40.0, "lon": -74.0},
    "L02": {"id": "L02", "name": "6 Av", "lat": 40.0, "lon": -73.9},
    "L03": {"id": "L03", "name": "14 St-Union Sq", "lat": 40.1, "lon": -73.9},
}


def feed(stops):
    """One L train with (platform, time) stops."""
    message = gtfs_realtime_pb2.FeedMessage()
    message.header.gtfs_realtime_version = "2.0"
    message.header.timestamp = NOW
    trip = message.entity.add(id="1").trip_update
    trip.trip.trip_id, trip.trip.route_id = "T1", "L"
    for platform, when in stops:
        stop = trip.stop_time_update.add(stop_id=platform)
        stop.arrival.time = stop.departure.time = when
    return message


@pytest.fixture
def live(monkeypatch):
    monkeypatch.setattr(mta.time, "time", lambda: NOW)
    monkeypatch.setattr(mta, "_current_skipped_stops", lambda: set())
    monkeypatch.setattr(mta.database, "SEGMENTS", {"L02N": {"L": ["L01N", 120]}})
    monkeypatch.setattr(mta, "_route_shapes", lambda: {})  # no track: straight lines
    monkeypatch.setattr(mta, "_tracks", {})

    def use(stops):
        monkeypatch.setattr(mta, "_load_feeds", lambda routes=None: [feed(stops)])
        return mta.get_trains(STATIONS)
    return use


def test_halfway_through_the_ride_is_halfway_there(live):
    # The feed no longer lists the stop it left, so the timetable says the ride
    # from 8 Av takes 120 s: arriving in 60 s means it's halfway.
    [train] = live([("L02N", NOW + 60), ("L03N", NOW + 200)])
    assert train["previous_stop"] == "8 Av" and train["next_stop"] == "6 Av"
    assert train["lon"] == pytest.approx(-73.95)
    assert train["path"] == [[-74.0, 40.0], [-73.9, 40.0]]
    assert train["arrives_at"] - train["left_at"] == 120


def test_uses_the_feed_when_it_still_lists_the_stop_just_left(live):
    # Left 6 Av 30 s ago, arrives at 14 St in 90 s: a quarter of the way.
    [train] = live([("L02N", NOW - 30), ("L03N", NOW + 90)])
    assert train["previous_stop"] == "6 Av" and train["next_stop"] == "14 St-Union Sq"
    assert train["lat"] == pytest.approx(40.025)


def test_unknown_previous_stop_stays_at_the_next_stop(live):
    # A train waiting at the start of its trip: no station before it.
    [train] = live([("L03N", NOW + 300)])
    assert (train["lat"], train["lon"]) == (40.1, -73.9)
    assert train["path"] == [[-73.9, 40.1]]


def test_late_train_waits_at_the_previous_station(live):
    # Arrives in 5 min but the ride is only 2 min: it hasn't left 8 Av yet.
    [train] = live([("L02N", NOW + 300)])
    assert (train["lat"], train["lon"]) == (40.0, -74.0)


def test_train_follows_its_own_track_around_a_curve(live, monkeypatch):
    # The L track bends: 8 Av -> a corner north of the straight line -> 6 Av.
    # A second line's track nearby must not be used.
    corner = [-73.95, 40.002]
    monkeypatch.setattr(mta, "_route_shapes", lambda: {
        "L": [[[-74.0, 40.0], corner, [-73.9, 40.0], [-73.9, 40.1]]],
        "6": [[[-74.0, 40.0], [-73.9, 40.0]]],
    })
    [train] = live([("L02N", NOW + 60), ("L03N", NOW + 200)])
    assert train["path"] == [[-74.0, 40.0], corner, [-73.9, 40.0]]
    assert [train["lon"], train["lat"]] == pytest.approx(corner)


def test_stations_off_the_track_fall_back_to_a_straight_line(live, monkeypatch):
    monkeypatch.setattr(mta, "_route_shapes", lambda: {"L": [[[-75.0, 41.0], [-75.1, 41.0]]]})
    [train] = live([("L02N", NOW + 60)])
    assert train["path"] == [[-74.0, 40.0], [-73.9, 40.0]]
