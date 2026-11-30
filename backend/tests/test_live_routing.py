"""Feed parsing, real-time options, and direction-specific alerts."""
from types import SimpleNamespace

import mta


def fake_trip(route, direction, order, trip_id):
    return {
        "route": route, "direction": direction, "order": order, "trip_id": trip_id,
        "stops": {station: (i, t) for i, (station, t) in enumerate(order)},
    }


def test_same_line_reverse_transfer_in_departure_options(monkeypatch):
    monkeypatch.setattr(mta.time, "time", lambda: 1000)
    monkeypatch.setattr(mta, "_live_trips", lambda: [
        fake_trip("R", "Southbound", [("R35", 1060), ("R36", 1180)], "s"),
        fake_trip("R", "Northbound", [("R36", 1420), ("M", 1900)], "n"),
    ])
    options = mta.plan_trip("R35", "M", {}, {"R35": "25 St", "R36": "36 St", "M": "Manhattan"})
    assert len(options) >= 1
    best = options[0]
    assert best["depart_time"] == 1060
    assert best["arrive_time"] == 1900
    assert best["transfers"] == 1
    assert [leg["route"] for leg in best["legs"]] == ["R", "R"]
    assert [leg["direction"] for leg in best["legs"]] == ["Southbound", "Northbound"]


def test_direct_route_suppresses_slower_transfer(monkeypatch):
    monkeypatch.setattr(mta.time, "time", lambda: 1000)
    monkeypatch.setattr(mta, "_live_trips", lambda: [
        fake_trip("L", "Northbound", [("A", 1060), ("B", 1180), ("C", 1300)], "direct"),
        fake_trip("L", "Northbound", [("A", 1030), ("B", 1150)], "short"),
        fake_trip("6", "Northbound", [("B", 1400), ("D", 1520), ("C", 1640)], "transfer"),
    ])
    options = mta.plan_trip("A", "C", {}, {})
    assert [leg["route"] for leg in options[0]["legs"]] == ["L"]
    assert len(options) == 1
    assert options[0]["labels"] == ["Recommended", "Fewest transfers", "Fastest"]


def test_skipped_and_no_data_stops_not_boardable():
    def stop(stop_id, arrival, departure, relationship):
        return SimpleNamespace(stop_id=stop_id, arrival=SimpleNamespace(time=arrival),
                               departure=SimpleNamespace(time=departure), schedule_relationship=relationship)
    trip = SimpleNamespace(stop_time_update=[
        stop("R35N", 1100, 1110, 1),
        stop("R34N", 1200, 1210, 2),
        stop("R33N", 1300, 1310, 0),
        stop("R32N", 1400, 1410, 0),
    ])
    assert list(mta._served_stops(trip, 1000)) == [("R33N", 1300, 1310), ("R32N", 1400, 1410)]


def test_direction_specific_alert_matches_platform_suffix_only():
    alert = {"id": "test", "type": "Planned - Stops Skipped", "text": "Northbound R trains skip 25 St.",
             "affected_entities": [{"route_id": "R", "stop_id": "R35N", "direction_id": None}]}
    leg = {"route": "R", "direction": "Northbound", "stop_ids": ["R35", "R34"]}
    assert mta.match_trip_alerts(leg, [alert])[0]["id"] == "test"
    assert mta.match_trip_alerts({**leg, "direction": "Southbound"}, [alert]) == []
    assert mta._explicit_skipped_stops({"R": {"alerts": [alert]}}) == {("R", "R35", "Northbound")}


def test_route_level_selector_does_not_override_specific_stop():
    alert = {"id": "test", "affected_entities": [
        {"route_id": "R", "stop_id": None}, {"route_id": "R", "stop_id": "R35N"},
    ]}
    leg = {"route": "R", "direction": "Northbound", "stop_ids": ["R33", "R34"]}
    assert mta.match_trip_alerts(leg, [alert]) == []


def test_options_keep_recommended_and_absolute_fastest_with_stable_ids(monkeypatch):
    monkeypatch.setattr(mta.time, "time", lambda: 0)
    trains = [
        fake_trip("R", "Southbound", [("A", 60), ("B", 180)], "r1"),
        fake_trip("R", "Northbound", [("B", 420), ("Z", 3420)], "r2"),
        fake_trip("D", "Northbound", [("B", 540), ("Z", 3500)], "d"),
        fake_trip("N", "Northbound", [("B", 420), ("C", 900)], "n"),
        fake_trip("Q", "Northbound", [("C", 1140), ("D", 1500)], "q"),
        fake_trip("C", "Northbound", [("D", 1740), ("Z", 3180)], "c"),
    ]
    monkeypatch.setattr(mta, "_live_trips", lambda: trains)
    options = mta.plan_trip("A", "Z", {}, {})
    assert options[0]["labels"] == ["Recommended", "Fewest transfers"]
    assert options[0]["transfers"] == 1 and options[0]["minutes"] == 57
    fast = next(o for o in options if "Fastest" in o["labels"])
    assert fast["transfers"] == 3 and fast["minutes"] == 53
    assert len(options) == 2
    assert not any([leg["route"] for leg in o["legs"]] == ["R", "D"] for o in options)
    assert all(o["journey"] and o["id"] for o in options)
    original_id = options[0]["id"]
    trains[1]["order"] = [("B", 430), ("Z", 3430)]
    assert mta.plan_trip("A", "Z", {}, {})[0]["id"] == original_id


def test_walk_geometry_data_in_alternative(monkeypatch):
    monkeypatch.setattr(mta.time, "time", lambda: 0)
    monkeypatch.setattr(mta, "_live_trips", lambda: [
        fake_trip("R", "Northbound", [("A", 60), ("B", 120)], "r"),
        fake_trip("D", "Northbound", [("C", 400), ("Z", 500)], "d"),
    ])
    options = mta.plan_trip("A", "Z", {"B": [("C", 120)]}, {})
    assert options[0]["journey"][1] == {"kind": "walk", "from": "B", "to": "C", "seconds": 120}
    assert options[0]["labels"] == ["Recommended", "Fewest transfers", "Fastest"]


def test_equal_arrival_and_transfers_only_one_journey(monkeypatch):
    monkeypatch.setattr(mta.time, "time", lambda: 0)
    monkeypatch.setattr(mta, "_live_trips", lambda: [
        fake_trip("1", "Northbound", [("A", 60), ("B", 120)], "early"),
        fake_trip("1", "Northbound", [("A", 100), ("B", 160)], "later"),
        fake_trip("2", "Northbound", [("B", 400), ("C", 500)], "middle"),
        fake_trip("3", "Northbound", [("C", 750), ("Z", 900)], "last"),
    ])
    options = mta.plan_trip("A", "Z", {}, {})
    assert len(options) == 1
    assert options[0]["legs"][0]["trip_id"] in {"early", "later"}
    assert all(option["transfers"] == 2 for option in options)


def test_explicit_direction_on_parent_station_can_be_skipped():
    alert = {"type": "Planned - Stops Skipped", "affected_entities": [
        {"route_id": "R", "stop_id": "R35", "direction_id": 0},
        {"route_id": "R", "stop_id": "R36", "direction_id": None},
    ]}
    assert mta._explicit_skipped_stops({"R": {"alerts": [alert]}}) == {("R", "R35", "Northbound")}


def test_screenshot_slower_one_transfer_routes_are_not_returned(monkeypatch):
    monkeypatch.setattr(mta.time, "time", lambda: 0)
    monkeypatch.setattr(mta, "_live_trips", lambda: [
        fake_trip("R", "Southbound", [("A", 420), ("B", 540), ("C", 780)], "out"),
        fake_trip("N", "Northbound", [("B", 900), ("Z", 2280)], "n-fast"),
        fake_trip("N", "Northbound", [("B", 1740), ("Z", 3120)], "n-late"),
        fake_trip("R", "Northbound", [("C", 1140), ("B", 1380), ("Z", 4140)], "r-back"),
    ])
    options = mta.plan_trip("A", "Z", {}, {})
    assert len(options) == 1
    assert options[0]["minutes"] == 38
    assert options[0]["transfers"] == 1
    assert [leg["route"] for leg in options[0]["legs"]] == ["R", "N"]
    assert options[0]["labels"] == ["Recommended", "Fewest transfers", "Fastest"]


def test_no_feasible_trip_returns_no_options(monkeypatch):
    monkeypatch.setattr(mta.time, "time", lambda: 0)
    monkeypatch.setattr(mta, "_live_trips", lambda: [
        fake_trip("R", "Southbound", [("A", 60), ("B", 180)], "out"),
        fake_trip("N", "Northbound", [("B", 200), ("Z", 600)], "missed"),
    ])
    assert mta.plan_trip("A", "Z", {}, {}) == []
