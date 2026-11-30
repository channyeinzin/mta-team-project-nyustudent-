"""MTA live train predictions and service alerts."""

import time
import json
from concurrent.futures import ThreadPoolExecutor

import requests
from google.transit import gtfs_realtime_pb2

import dijkstra

MTA_BASE = "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds"
ALERTS_URL = f"{MTA_BASE}/camsys%2Fsubway-alerts.json"
FEEDS = {
    f"{MTA_BASE}/nyct%2Fgtfs": ["1", "2", "3", "4", "5", "6", "6X", "7", "7X", "GS"],
    f"{MTA_BASE}/nyct%2Fgtfs-ace": ["A", "C", "E", "FS", "H"],
    f"{MTA_BASE}/nyct%2Fgtfs-bdfm": ["B", "D", "F", "FX", "M"],
    f"{MTA_BASE}/nyct%2Fgtfs-nqrw": ["N", "Q", "R", "W"],
    f"{MTA_BASE}/nyct%2Fgtfs-jz": ["J", "Z"],
    f"{MTA_BASE}/nyct%2Fgtfs-l": ["L"],
    f"{MTA_BASE}/nyct%2Fgtfs-g": ["G"],
    f"{MTA_BASE}/nyct%2Fgtfs-si": ["SI"],
}
CACHE_SECONDS = 10
MAX_TRAIN_FEED_AGE_SECONDS = 180
DEFAULT_TRANSFER_SECONDS = dijkstra.WAIT_SECONDS
_cache = {}


class MTAError(Exception):
    """The MTA feed couldn't be downloaded or read."""


def _cached(url, download):
    saved = _cache.get(url)
    if saved and time.time() - saved[0] < CACHE_SECONDS:
        return saved[1]
    try:
        data = download(url)
    except Exception as error:
        raise MTAError(f"Could not load {url}: {error}") from error
    _cache[url] = (time.time(), data)
    return data


def _download_trains(url):
    response = requests.get(url, timeout=10)
    response.raise_for_status()
    feed = gtfs_realtime_pb2.FeedMessage()
    feed.ParseFromString(response.content)
    return feed


def _download_json(url):
    response = requests.get(url, timeout=10)
    response.raise_for_status()
    return response.json()


def _load_feeds(routes=None):
    urls = [url for url, lines in FEEDS.items() if routes is None or any(r in lines for r in routes)]
    with ThreadPoolExecutor() as pool:
        return list(pool.map(lambda url: _cached(url, _download_trains), urls))


def _train_feed_freshness(feeds, now=None):
    """The oldest GTFS-RT header determines whether the feeds are safe to use."""
    now = time.time() if now is None else now
    timestamps = [int(feed.header.timestamp) for feed in feeds]
    result = {
        "source_updated_at": min(timestamps) if timestamps and all(timestamps) else None,
        "age_seconds": None,
        "fresh": False,
        "freshness_threshold_seconds": MAX_TRAIN_FEED_AGE_SECONDS,
        "reason": None,
    }
    if not timestamps or any(not timestamp for timestamp in timestamps):
        result["reason"] = "MTA feed timestamp unavailable"
        return result
    ages = [now - timestamp for timestamp in timestamps]
    if any(age < -60 for age in ages):
        result["reason"] = "MTA feed timestamp is in the future"
        return result
    result["age_seconds"] = max(0, round(max(ages)))
    if any(age > MAX_TRAIN_FEED_AGE_SECONDS for age in ages):
        result["reason"] = "MTA trip data is stale"
        return result
    result["fresh"] = True
    return result


def get_trip_feed_freshness():
    feeds = []
    for url in FEEDS:
        saved = _cache.get(url)
        if saved is None:
            return {
                "source_updated_at": None, "age_seconds": None, "fresh": False,
                "freshness_threshold_seconds": MAX_TRAIN_FEED_AGE_SECONDS,
                "reason": "MTA trip-feed timestamps unavailable",
            }
        feeds.append(saved[1])
    return _train_feed_freshness(feeds)


def _station_id(stop_id):
    # GTFS subway platform IDs end in N/S; parent station IDs do not.
    return stop_id[:-1] if stop_id and stop_id[-1] in "NS" else stop_id


def _direction(stop_id):
    if stop_id.endswith("N"):
        return "Northbound"
    if stop_id.endswith("S"):
        return "Southbound"
    return None


def _active_trips(feeds):
    for feed in feeds:
        for entity in feed.entity:
            if not entity.HasField("trip_update"):
                continue
            trip = entity.trip_update
            # GTFS-RT TripDescriptor.CANCELED and DELETED.
            if trip.trip.schedule_relationship in (3, 7):
                continue
            yield trip


def _served_stops(trip, now):
    """Only served stops with a usable future prediction; distinguish arrival/departure."""
    for stop in trip.stop_time_update:
        # GTFS-RT StopTimeUpdate.SKIPPED and NO_DATA are not live boarding predictions.
        if stop.schedule_relationship in (1, 2):
            continue
        arrival = stop.arrival.time or stop.departure.time
        departure = stop.departure.time or stop.arrival.time
        if not arrival or not departure or departure < now:
            continue
        yield stop.stop_id, arrival, max(arrival, departure)


MIN_SEGMENT_SECONDS = 30   # shortest believable ride between two stations
MAX_SEGMENT_SECONDS = 600  # longest (e.g. the A over Broad Channel)
STOPPED_AT = gtfs_realtime_pb2.VehiclePosition.STOPPED_AT


def _served(stop):
    # GTFS-RT StopTimeUpdate.SKIPPED and NO_DATA are not real stops for this trip.
    return stop.schedule_relationship not in (1, 2)


def _segment_times(trips):
    """Learn from every live train how the stations connect.

    The MTA feeds drop stops a train has already passed, so a train only tells
    us where it is GOING. But trains further back on the same line still list
    those stops, e.g. "... L02 at 10:00, L01 at 10:02". From that we learn: on
    the L, the stop before L01 is L02, and the ride takes about 2 minutes.

    Returns {(route, platform id): (previous platform id, typical seconds)}.
    Platform ids keep their N/S ending, so each direction is learned separately.
    """
    seen = {}  # (route, platform) -> {previous platform: [seconds, ...]}
    for trip in trips:
        stops = [s for s in trip.stop_time_update if _served(s)]
        for before, after in zip(stops, stops[1:]):
            leave = before.departure.time or before.arrival.time
            arrive = after.arrival.time or after.departure.time
            if leave and arrive and arrive > leave:
                key = (trip.trip.route_id, after.stop_id)
                seen.setdefault(key, {}).setdefault(before.stop_id, []).append(arrive - leave)

    result = {}
    for key, previous in seen.items():
        # If trains disagree (rare: reroutes), trust the most common answer.
        prev_stop, durations = max(previous.items(), key=lambda item: len(item[1]))
        durations.sort()
        result[key] = (prev_stop, durations[len(durations) // 2])  # median
    return result


def _vehicle_status(feeds):
    """{trip id: (status, platform id)} from the feeds' vehicle entities."""
    statuses = {}
    for feed in feeds:
        for entity in feed.entity:
            if entity.HasField("vehicle") and entity.vehicle.trip.trip_id:
                v = entity.vehicle
                statuses[v.trip.trip_id] = (v.current_status, v.stop_id)
    return statuses


def get_trains(stations_by_id, routes=None):
    """Every running train, with the stretch of track it is on right now.

    Each train gets:
      lat/lon            its next served station (where it will be at arrival_time)
      from_lat/from_lon  the station it just left (None if we couldn't tell)
      depart_time        when it left that station (Unix seconds)
      arrival_time       when it reaches the next station (Unix seconds)

    The map slides the train from "from" to "next" between those two times, so
    trains move smoothly instead of jumping from station to station. This is an
    estimate from predicted arrival times, not an actual GPS position.
    """
    now = time.time()
    feeds = _load_feeds(routes)
    trips = [t for t in _active_trips(feeds) if not routes or t.trip.route_id in routes]
    segments = _segment_times(trips)
    vehicles = _vehicle_status(feeds)
    skipped = _current_skipped_stops()
    trains = []

    for trip in trips:
        route = trip.trip.route_id
        upcoming = [(platform, arrival, departure) for platform, arrival, departure in _served_stops(trip, now)
                    if (route, _station_id(platform), _direction(platform)) not in skipped]
        if not upcoming:
            continue
        platform, arrival, departure = upcoming[0]
        next_stop = stations_by_id.get(_station_id(platform))
        last_stop = stations_by_id.get(_station_id(upcoming[-1][0]))
        if not next_stop:
            continue

        # Where did it come from, and when did it leave?
        served = [s for s in trip.stop_time_update if _served(s)]
        index = next((i for i, s in enumerate(served) if s.stop_id == platform), 0)
        prev_platform, depart_time = None, None
        if index > 0:
            # Best case: the feed still lists the stop it just left.
            before = served[index - 1]
            prev_platform = before.stop_id
            depart_time = before.departure.time or before.arrival.time
        elif (route, platform) in segments:
            # Otherwise: learn it from the trains behind this one.
            prev_platform, seconds = segments[(route, platform)]
            depart_time = arrival - seconds
        if depart_time is not None:
            ride = min(max(arrival - depart_time, MIN_SEGMENT_SECONDS), MAX_SEGMENT_SECONDS)
            depart_time = arrival - ride
        prev_station = stations_by_id.get(_station_id(prev_platform)) if prev_platform else None

        # The vehicle feed can say a train is still sitting at a station.
        status, at_platform = vehicles.get(trip.trip.trip_id, (None, None))
        if status == STOPPED_AT and at_platform == platform:
            prev_station, depart_time = next_stop, arrival  # parked at the next stop
        elif status == STOPPED_AT and prev_platform and at_platform == prev_platform and depart_time:
            depart_time = max(depart_time, now)  # hasn't left yet

        trains.append({
            "trip_id": trip.trip.trip_id, "route": route,
            "direction": _direction(platform), "next_stop": next_stop["name"],
            "destination": last_stop["name"] if last_stop else None,
            "minutes_away": max(0, round((arrival - now) / 60)),
            "lat": next_stop["lat"], "lon": next_stop["lon"],
            "from_stop": prev_station["name"] if prev_station else None,
            "from_lat": prev_station["lat"] if prev_station else None,
            "from_lon": prev_station["lon"] if prev_station else None,
            "depart_time": depart_time if prev_station else None,
            "arrival_time": arrival,
        })
    return trains


def get_arrivals(station_id, routes, stop_names):
    now = time.time()
    arrivals = []
    skipped = _current_skipped_stops()
    for trip in _active_trips(_load_feeds(routes)):
        upcoming = [(platform, arrival, departure) for platform, arrival, departure in _served_stops(trip, now)
                    if (trip.trip.route_id, _station_id(platform), _direction(platform)) not in skipped]
        if not upcoming:
            continue
        last_stop_id = _station_id(upcoming[-1][0])
        for platform, arrival, departure in upcoming:
            if _station_id(platform) != station_id:
                continue
            arrivals.append({
                "route": trip.trip.route_id, "direction": _direction(platform),
                "destination": stop_names.get(last_stop_id, last_stop_id),
                "minutes_away": max(0, round((departure - now) / 60)),
                "arrival_time": arrival, "departure_time": departure,
            })
    arrivals.sort(key=lambda a: a["departure_time"])
    return arrivals


def _status_of(alert_type):
    if "Delays" in alert_type:
        return "Delays"
    if "Suspended" in alert_type:
        return "Suspended"
    if alert_type.startswith("Planned"):
        return "Planned Work"
    return "Service Change"


STATUS_ORDER = ["Delays", "Suspended", "Service Change", "Planned Work", "Good Service"]


def get_status(route_ids):
    data = _cached(ALERTS_URL, _download_json)
    now = time.time()
    result = {route: {"status": "Good Service", "alerts": []} for route in route_ids}
    for entity in data.get("entity", []):
        alert = entity.get("alert", {})
        periods = alert.get("active_period", [])
        if periods and not any(float(p.get("start") or 0) <= now < float(p.get("end") or float("inf")) for p in periods):
            continue
        mercury = alert.get("transit_realtime.mercury_alert", {})
        alert_type = mercury.get("alert_type", "Service Change")
        status = _status_of(alert_type)
        texts = alert.get("header_text", {}).get("translation", [])
        text = next((t.get("text", "") for t in texts if t.get("language") == "en"), "")
        if not text and texts:
            text = texts[0].get("text", "")
        affected = [
            {"route_id": e.get("route_id"), "stop_id": e.get("stop_id"),
             "direction_id": e.get("direction_id")}
            for e in alert.get("informed_entity", [])
        ]
        routes = {e["route_id"] for e in affected if e["route_id"] is not None}
        for route in routes & result.keys():
            route_entities = [e for e in affected if e["route_id"] == route]
            # Some MTA alerts list a route and separate stop-only selectors.
            if len(routes) == 1:
                route_entities += [{**e, "route_id": route} for e in affected
                                   if e["route_id"] is None and e["stop_id"]]
            result[route]["alerts"].append({
                "id": entity.get("id"), "type": alert_type, "text": text,
                "updated_at": mercury.get("updated_at"), "affected_entities": route_entities,
            })
            if STATUS_ORDER.index(status) < STATUS_ORDER.index(result[route]["status"]):
                result[route]["status"] = status
    return result


def _entity_direction(entity):
    # A platform suffix is more specific than a route-level direction field.
    direction = _direction(entity.get("stop_id") or "")
    if direction:
        return direction
    value = entity.get("direction_id")
    if str(value) == "0":
        return "Northbound"
    if str(value) == "1":
        return "Southbound"
    return None


def _explicit_skipped_stops(statuses):
    """Do not board/alight at an explicitly skipped, direction-specific platform.

    Generic route alerts are not sufficient to remove stops from the graph.
    The GTFS-RT stop prediction remains the primary source.
    """
    skipped = set()
    for route, status in statuses.items():
        for alert in status.get("alerts", []):
            kind = alert.get("type", "").lower()
            if "skip" not in kind or "stop" not in kind:
                continue
            for entity in alert.get("affected_entities", []):
                stop = entity.get("stop_id")
                # A platform suffix or explicit direction on a station selector
                # is required. Never infer closures from broad route alerts.
                direction = _entity_direction(entity)
                if stop and direction and entity.get("route_id") == route:
                    skipped.add((route, _station_id(stop), direction))
    return skipped


def _current_skipped_stops():
    try:
        return _explicit_skipped_stops(get_status([r for lines in FEEDS.values() for r in lines]))
    except MTAError:
        return set()


def _live_trips():
    now = time.time()
    feeds = _load_feeds()
    freshness = _train_feed_freshness(feeds, now)
    if not freshness["fresh"]:
        raise MTAError(freshness["reason"])
    # Alerts are supplementary. A failed alert fetch must not discard fresh trains.
    skipped = _current_skipped_stops()
    trips = []
    for trip in _active_trips(feeds):
        order, departures = [], []
        direction = None
        for platform, arrival, departure in _served_stops(trip, now):
            stop = _station_id(platform)
            stop_direction = _direction(platform)
            direction = direction or stop_direction
            if (trip.trip.route_id, stop, stop_direction) in skipped:
                continue
            order.append((stop, arrival))
            departures.append(departure)
        if len(order) < 2:
            continue
        if any(order[i + 1][1] < departures[i] for i in range(len(order) - 1)):
            continue  # discard inconsistent trip predictions rather than invent travel times
        trips.append({
            "route": trip.trip.route_id, "trip_id": trip.trip.trip_id,
            "direction": direction, "order": order, "departures": departures,
            "stops": {station: (i, t) for i, (station, t) in enumerate(order)},
        })
    return trips


def live_trips():
    return _live_trips()


def plan_trip(from_id, to_id, transfers, stop_names, max_options=5):
    """Return only meaningful routing choices from one live prediction snapshot.

    Recommend the earliest arrival among routes with the fewest transfers.
    Offer the absolute fastest route only if it arrives sooner and requires
    more transfers. Do not pad the list with slower, equally convenient routes.
    """
    if max_options <= 0:
        return []
    trips = _live_trips()
    now = time.time()
    start_platforms = dijkstra.platforms(from_id, transfers, stop_names)
    end_platforms = dijkstra.platforms(to_id, transfers, stop_names)

    def option(journey, arrival):
        rides = [r for r in journey if r["kind"] == "ride"]
        legs = [{"route": r["line"], "direction": r["direction"], "trip_id": r["trip_id"],
                 "toward": stop_names.get(r["toward"], r["toward"]),
                 "from": stop_names.get(r["stops"][0], r["stops"][0]),
                 "to": stop_names.get(r["stops"][-1], r["stops"][-1]),
                 "from_id": r["stops"][0], "to_id": r["stops"][-1], "stop_ids": r["stops"],
                 "depart_time": r["depart_time"], "arrive_time": r["arrive_time"]} for r in rides]
        # Preserve a selected train and transfer stations across feed refreshes.
        identity = [(r["kind"], r["line"], r["direction"], r["trip_id"] or r["depart_time"], r["stops"][0], r["stops"][-1])
                    if r["kind"] == "ride" else ("walk", r["from"], r["to"]) for r in journey]
        return {"id": json.dumps(identity, separators=(",", ":")), "journey": journey,
                "legs": legs, "transfers": max(0, len(legs)-1),
                "depart_time": legs[0]["depart_time"] if legs else None,
                "arrive_time": arrival, "minutes": max(0, round((arrival-now)/60)),
                "labels": []}

    graph = dijkstra.build_graph(trips, transfers)
    recommended_path = dijkstra.shortest_path(
        graph, start_platforms, end_platforms, now=now,
        preference="fewest_transfers",
    )
    if recommended_path is None:
        return []

    recommended = option(dijkstra.to_legs(recommended_path["steps"]),
                         recommended_path["arrive_time"])
    recommended["labels"] = ["Recommended", "Fewest transfers"]
    fastest_path = dijkstra.shortest_path(
        graph, start_platforms, end_platforms, now=now,
        preference="fastest",
    )
    if fastest_path is None:
        return [recommended]

    fastest = option(dijkstra.to_legs(fastest_path["steps"]),
                     fastest_path["arrive_time"])
    # Use the real timestamps, not rounded display minutes. If both searches
    # have the same arrival time, the recommended path already has the fewest
    # transfers. A different train ID/line sequence alone adds no useful choice.
    if fastest["arrive_time"] >= recommended["arrive_time"]:
        recommended["labels"].append("Fastest")
        return [recommended]

    # The only extra option has a genuine trade-off: it arrives earlier but
    # requires more train changes. Both options remain independently selectable.
    if fastest["transfers"] > recommended["transfers"]:
        fastest["labels"] = ["Fastest"]
        return [recommended, fastest][:max_options]

    # Defensive handling for equal-transfer paths: retain only the faster one.
    fastest["labels"] = ["Recommended", "Fewest transfers", "Fastest"]
    return [fastest]


def match_trip_alerts(leg, alerts):
    """Match route, direction and actual station IDs, including N/S platforms."""
    route = leg["route"]
    direction = leg.get("direction")
    stops = {_station_id(stop) for stop in leg.get("stop_ids", [])}
    matched = []
    for alert in alerts:
        entities = [e for e in alert.get("affected_entities", []) if e.get("route_id") == route]
        if not alert.get("affected_entities"):
            matched.append({**alert, "relevance": "possible", "reason": "Route-level alert without station information"})
            continue
        # A broad route selector should not hide the presence of explicit stop selectors.
        specific = [e for e in entities if e.get("stop_id")]
        for entity in specific or entities:
            entity_direction = _entity_direction(entity)
            if entity_direction and direction and entity_direction != direction:
                continue
            stop = entity.get("stop_id")
            if stop and _station_id(stop) not in stops:
                continue
            matched.append({**alert, "relevance": "possible", "reason": "Alert matches the journey route, direction and/or stations"})
            break
    return matched
