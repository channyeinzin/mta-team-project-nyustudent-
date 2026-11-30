"""Regression tests for earliest-arrival routing on actual train predictions."""
import dijkstra


def trip(route, stops, direction="Northbound", trip_id=None, departures=None):
    result = {"route": route, "order": stops, "direction": direction, "trip_id": trip_id}
    if departures is not None:
        result["departures"] = departures
    return result


def solve(trips, start, goal, transfers=None, now=0):
    graph = dijkstra.build_graph(trips, transfers or {})
    return dijkstra.shortest_path(graph, {start}, {goal}, now=now)


def test_takes_faster_line_with_feasible_transfer():
    trips = [
        trip("A", [("X", 60), ("Z", 1200)]),
        trip("1", [("X", 30), ("Y", 150)]),
        trip("2", [("Y", 360), ("Z", 540)]),
    ]
    found = solve(trips, "X", "Z")
    assert found["seconds"] == 540
    legs = dijkstra.to_legs(found["steps"])
    assert [leg["line"] for leg in legs] == ["1", "2"]
    assert [leg["depart_time"] for leg in legs] == [30, 360]


def test_stays_on_same_train_and_includes_dwell():
    trips = [trip("L", [("A", 20), ("B", 80), ("C", 150)], departures=[30, 90, 150])]
    found = solve(trips, "A", "C")
    legs = dijkstra.to_legs(found["steps"])
    assert len(legs) == 1
    assert legs[0]["line"] == "L"
    assert legs[0]["stops"] == ["A", "B", "C"]
    assert legs[0]["seconds"] == 120
    assert found["seconds"] == 150
    assert legs[0]["depart_time"] == 30
    assert legs[0]["arrive_time"] == 150


def test_walks_between_connected_stations():
    trips = [trip("L", [("A", 10), ("B", 60)]), trip("6", [("C", 160), ("D", 220)])]
    found = solve(trips, "A", "D", {"B": [("C", 90)]})
    assert [leg["kind"] for leg in dijkstra.to_legs(found["steps"])] == ["ride", "walk", "ride"]
    assert found["seconds"] == 220


def test_no_route_when_nothing_connects():
    assert solve([trip("L", [("A", 0), ("B", 60)])], "A", "Z") is None


def test_does_not_invent_reverse_direction():
    # The only train goes S -> T. There is no evidence of a train going T -> S.
    assert solve([trip("1", [("S", 30), ("T", 120)])], "T", "S") is None


def test_same_line_reverse_direction_transfer_when_station_is_skipped():
    # Northbound R skips the origin. Southbound R reaches a transfer station
    # from which a real northbound R can be boarded. No hard-coded station logic.
    trips = [
        trip("R", [("25 St", 60), ("36 St", 180)], "Southbound", "south"),
        trip("R", [("36 St", 420), ("Manhattan", 900)], "Northbound", "north"),
    ]
    found = solve(trips, "25 St", "Manhattan")
    assert found["seconds"] == 900
    legs = dijkstra.to_legs(found["steps"])
    assert [leg["line"] for leg in legs] == ["R", "R"]
    assert [leg["direction"] for leg in legs] == ["Southbound", "Northbound"]
    assert [leg["stops"] for leg in legs] == [["25 St", "36 St"], ["36 St", "Manhattan"]]
    assert [leg["depart_time"] for leg in legs] == [60, 420]


def test_rejects_missed_or_too_short_transfer():
    trips = [trip("L", [("A", 30), ("B", 150)]), trip("6", [("B", 200), ("C", 300)])]
    assert solve(trips, "A", "C") is None


def test_rejects_departures_that_have_passed():
    assert solve([trip("R", [("A", 20), ("B", 100)])], "A", "B", now=30) is None


def test_any_platform_of_same_station_can_start():
    graph = dijkstra.build_graph([trip("N", [("R20", 30), ("R16", 330)])], {"L03": [("R20", 180)]})
    found = dijkstra.shortest_path(graph, {"L03", "R20"}, {"R16"}, now=0)
    assert found["seconds"] == 330
    assert [leg["kind"] for leg in dijkstra.to_legs(found["steps"])] == ["ride"]


def test_three_train_journey():
    trips = [trip("1", [("A", 60), ("B", 120)]),
             trip("2", [("B", 330), ("C", 390)]),
             trip("3", [("C", 600), ("D", 660)])]
    found = solve(trips, "A", "D")
    assert found["seconds"] == 660
    assert [leg["line"] for leg in dijkstra.to_legs(found["steps"])] == ["1", "2", "3"]


def test_fewest_transfers_and_fastest_use_different_objectives():
    trips = [
        trip("R", [("A", 60), ("B", 180)], "Southbound", "r1"),
        trip("R", [("B", 420), ("Z", 3420)], "Northbound", "r2"),
        trip("N", [("B", 420), ("C", 900)], trip_id="n"),
        trip("Q", [("C", 1140), ("D", 1500)], trip_id="q"),
        trip("C", [("D", 1740), ("Z", 3180)], trip_id="c"),
    ]
    graph = dijkstra.build_graph(trips, {})
    simple = dijkstra.shortest_path(graph, {"A"}, {"Z"}, now=0, preference="fewest_transfers")
    fastest = dijkstra.shortest_path(graph, {"A"}, {"Z"}, now=0, preference="fastest")
    assert simple["seconds"] == 3420
    assert simple["boardings"] == 2
    assert [leg["line"] for leg in dijkstra.to_legs(simple["steps"])] == ["R", "R"]
    assert fastest["seconds"] == 3180
    assert fastest["boardings"] == 4
    assert [leg["line"] for leg in dijkstra.to_legs(fastest["steps"])] == ["R", "N", "Q", "C"]


def test_faster_label_not_discarded_when_it_has_more_transfers():
    trips = [trip("R", [("A", 60), ("Y", 800)]),
             trip("L", [("A", 60), ("B", 120)]),
             trip("N", [("B", 310), ("Y", 400)]),
             trip("D", [("Y", 620), ("Z", 720)]),
             trip("D", [("Y", 1000), ("Z", 1100)])]
    graph = dijkstra.build_graph(trips, {})
    simple = dijkstra.shortest_path(graph, {"A"}, {"Z"}, now=0, preference="fewest_transfers")
    fastest = dijkstra.shortest_path(graph, {"A"}, {"Z"}, now=0)
    assert (simple["seconds"], simple["boardings"]) == (1100, 2)
    assert (fastest["seconds"], fastest["boardings"]) == (720, 3)
