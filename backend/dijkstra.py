"""Transfer-aware Dijkstra over live, direction-specific train events.

A platform can board only a train with a predicted departure at that platform.
Each run has its own arrival/departure nodes: switching runs (even on the same
line) requires a feasible transfer. No reverse segments are invented.
"""

import heapq
import itertools
import time
from dataclasses import dataclass

WAIT_SECONDS = 180  # minimum same-station transfer buffer, not an invented wait
WALK_DEFAULT_SECONDS = 180


@dataclass(frozen=True)
class Edge:
    target: tuple
    seconds: float
    kind: str
    line: str = None
    run: int = None
    direction: str = None
    trip_id: str = None
    toward: str = None
    depart_time: float = None
    arrive_time: float = None


def platforms(station_id, transfers, names):
    """Platforms of the same named station; other transfers retain their cost."""
    name = names.get(station_id)
    return {station_id} | {
        other for other, _ in transfers.get(station_id, [])
        if name is not None and names.get(other) == name
    }


def build_graph(trips, transfers):
    graph = {}

    def add(node, edge):
        graph.setdefault(node, []).append(edge)
        graph.setdefault(edge.target, [])

    stations = set(transfers)
    for others in transfers.values():
        stations.update(other for other, _ in others)

    for run, trip in enumerate(trips):
        order = trip["order"]
        if len(order) < 2:
            continue
        departures = trip.get("departures", [t for _, t in order])
        line = trip["route"]
        details = {
            "line": line,
            "run": run,
            "direction": trip.get("direction"),
            "trip_id": trip.get("trip_id"),
            "toward": order[-1][0],
        }
        for i, (station, arrival) in enumerate(order):
            stations.add(station)
            departure = max(arrival, departures[i])
            arrival_node = (station, "train_arrival", run, i)
            departure_node = (station, "train_departure", run, i)
            # Getting off is permitted only at an observed, served stop.
            if i > 0:
                add(arrival_node, Edge((station, "arrived"), 0, "get off"))
            if i == len(order) - 1:
                continue
            next_station, next_arrival = order[i + 1]
            if next_arrival < departure:
                continue  # inconsistent prediction: do not invent a ride time
            add((station, "ready"), Edge(departure_node, 0, "board",
                                       depart_time=departure, **details))
            if i > 0:
                add(arrival_node, Edge(departure_node, departure - arrival, "dwell"))
            add(departure_node, Edge((next_station, "train_arrival", run, i + 1),
                                     next_arrival - departure, "ride",
                                     depart_time=departure, arrive_time=next_arrival,
                                     **details))

    for station in stations:
        ready = (station, "ready")
        arrived = (station, "arrived")
        add(arrived, Edge(ready, WAIT_SECONDS, "transfer"))
        for other, seconds in transfers.get(station, []):
            if other == station:
                continue
            walk = max(0, seconds or WALK_DEFAULT_SECONDS)
            # A rider arriving by train can walk directly to the next platform.
            add(arrived, Edge((other, "ready"), walk, "walk"))
            add(ready, Edge((other, "ready"), walk, "walk"))
    return graph


def shortest_path(graph, starts, goals, now=None, preference="fastest", excluded_runs=()):
    """Dijkstra over (node, boardings) with real, nondecreasing event times.

    Keep non-dominated labels: a later arrival with fewer boardings may be
    preferable, but must not erase a faster label with more boardings.
    Boarding counts and absolute times are never mixed into a fake timestamp.
    """
    if preference not in ("fastest", "fewest_transfers"):
        raise ValueError("Unknown routing preference")
    now = time.time() if now is None else now
    excluded_runs = set(excluded_runs)
    targets = {(goal, kind) for goal in goals for kind in ("ready", "arrived")}
    labels, came_from = {}, {}
    tie = itertools.count()
    queue = []

    def enqueue(node, boardings, timestamp, previous=None):
        at_node = labels.setdefault(node, {})
        if any(b <= boardings and t <= timestamp for b, t in at_node.items()):
            return
        for b, t in list(at_node.items()):
            if b >= boardings and t >= timestamp:
                del at_node[b]
        at_node[boardings] = timestamp
        state = (node, boardings, timestamp)
        if previous is not None:
            came_from[state] = previous
        priority = (boardings, timestamp) if preference == "fewest_transfers" else (timestamp, boardings)
        heapq.heappush(queue, (*priority, next(tie), state))

    for start in starts:
        enqueue((start, "ready"), 0, now)
    explored = 0
    target = None
    while queue:
        _, _, _, state = heapq.heappop(queue)
        node, boardings, timestamp = state
        if labels.get(node, {}).get(boardings) != timestamp:
            continue
        explored += 1
        if node in targets:
            target = state
            break
        for edge in graph.get(node, []):
            if edge.kind == "board":
                if edge.run in excluded_runs or edge.depart_time < timestamp:
                    continue
                new_time = edge.depart_time
                new_boardings = boardings + 1
            else:
                new_time = timestamp + edge.seconds
                new_boardings = boardings
            enqueue(edge.target, new_boardings, new_time, (state, edge, new_time - timestamp))

    if target is None:
        return None
    steps = []
    state = target
    while state in came_from:
        previous, edge, seconds = came_from[state]
        steps.append((previous[0], edge, seconds))
        state = previous
    steps.reverse()
    return {"seconds": target[2] - now, "arrive_time": target[2],
            "steps": steps, "explored": explored, "boardings": target[1]}


def to_legs(steps):
    """Convert path events to ride/walk legs without merging different trains."""
    legs = []
    active_run = None
    for node, edge, seconds in steps:
        if edge.kind == "board":
            active_run = None
        elif edge.kind == "ride":
            last = legs[-1] if legs else None
            if active_run == edge.run and last and last["kind"] == "ride":
                last["stops"].append(edge.target[0])
                last["arrive_time"] = edge.arrive_time
                last["seconds"] = last["arrive_time"] - last["depart_time"]
            else:
                legs.append({"kind": "ride", "line": edge.line,
                             "stops": [node[0], edge.target[0]],
                             "direction": edge.direction, "trip_id": edge.trip_id,
                             "toward": edge.toward, "depart_time": edge.depart_time,
                             "arrive_time": edge.arrive_time, "seconds": seconds})
            active_run = edge.run
        elif edge.kind == "walk":
            legs.append({"kind": "walk", "from": node[0], "to": edge.target[0],
                         "seconds": seconds})
            active_run = None
        elif edge.kind in ("get off", "transfer"):
            active_run = None
    return legs
