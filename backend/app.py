"""
app.py Himanika - Added optional route filtering to the status endpoint.

Start with:   python app.py
Server:       http://localhost:5001

Endpoints (all return JSON):
  GET /api/routes                          every subway line with its colors
  GET /api/arrivals?station=L03            next trains arriving at a station
  GET /api/stations?q=union                search stations by name
  GET /api/stations/nearby?lat=..&lon=..   closest stations to a location
  GET /api/trip?from=L03&to=127            next trips between two stations
  GET /api/route?from=L03&to=127           recommended and fastest live routes (Dijkstra)

Subway Map (GeoJSON):
  GET /api/subway/routes                   subway track geometry for all lines
  GET /api/subway/stops                    subway station locations
  GET /api/subway/trains?routes=1,2,3      live trains placed between their last and next stop

Service Alerts:
  GET /api/status                          service status of every subway line
  GET /api/status?routes=1,2,3             service status and alerts for selected lines

Notes:
  - All endpoints return JSON.
  - Subway map endpoints return GeoJSON FeatureCollections.
  - Train positions are estimated from arrival predictions, not actual GPS positions.
  - Service alerts are matched to journey legs when details are available.
"""

import os
import taxi
import citibike
import buses
import alert_translation
import multimodal
import time
import routing
import requests
import weather

from flask import Flask, jsonify, request

import database
import dijkstra
import mta

app = Flask(__name__)
app.register_blueprint(buses.api)
app.register_blueprint(alert_translation.api)
app.register_blueprint(multimodal.api)
app.json.compact = True  # no extra spaces in JSON: smaller and faster to send

# Allow the Vercel frontend to call this API in production.
@app.after_request
def add_cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = os.environ.get("FRONTEND_ORIGIN", "*")
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    response.headers["Access-Control-Allow-Methods"] = "GET, OPTIONS"
    return response

@app.get("/health")
def health():
    return {"status": "ok"}

if not os.path.exists(database.DB_PATH):
    raise SystemExit("No database yet. Run this first:  python import_data.py")

# Load the routes once: {"L": {"id": "L", "color": "#A7A9AC", ...}, ...}
ROUTES = {route["id"]: route for route in database.get_routes()}


def with_colors(route_id):
    """Color info for a line, so the frontend can draw its bullet."""
    route = ROUTES.get(route_id, {})
    return {"color": route.get("color", "#808183"), "text_color": route.get("text_color", "#FFFFFF")}


@app.get("/api/status")
def status():
    requested = request.args.get("routes")

    if requested:
        route_ids = [
            route.strip().upper()
            for route in requested.split(",")
            if route.strip().upper() in ROUTES
        ]
    else:
        route_ids = list(ROUTES)

    statuses = mta.get_status(route_ids)

    lines = [
        {
            "route": route_id,
            "name": ROUTES[route_id]["long_name"],
            **with_colors(route_id),
            **statuses[route_id],
        }
        for route_id in route_ids
    ]

    return jsonify({"updated_at": int(time.time()), "lines": lines})

@app.get("/api/citibike/docks")
def bike_docks():
    try:
        return jsonify({"docks": citibike.get_docks()})
    except citibike.CitiBikeError:
        return jsonify({"error": "Dock data unavailable"}), 503


@app.get("/api/citibike/ride")
def bike_ride():
    try:
        docks = {str(d["id"]): d for d in citibike.get_docks()}
    except citibike.CitiBikeError:
        return jsonify({"error": "Dock data unavailable"}), 503
    pickup, dropoff = (docks.get(request.args.get(key)) for key in ("from", "to"))
    if not pickup or not dropoff or pickup["id"] == dropoff["id"]:
        return jsonify({"error": "Choose two different docks"}), 400
    if not pickup["bikes"] or not dropoff["spaces"]:
        return jsonify({"error": "Bike or return space no longer available"}), 409
    return jsonify(citibike.ride_between(pickup, dropoff))


@app.get("/api/routes")
def routes():
    return jsonify({"routes": list(ROUTES.values())})


@app.get("/api/arrivals")
def arrivals():
    station_id = request.args.get("station")
    if not station_id:
        return jsonify({"error": "Add a station, e.g. /api/arrivals?station=L03"}), 400

    station = database.get_station(station_id)
    if not station:
        return jsonify({"error": f"Unknown station: {station_id}"}), 404

    trains = mta.get_arrivals(station_id, station["routes"], database.get_station_names())
    for train in trains:
        train.update(with_colors(train["route"]))

    return jsonify({"updated_at": int(time.time()), "station": station, "arrivals": trains[:20]})


@app.get("/api/stations")
def stations():
    query = request.args.get("q", "").strip()
    if not query:
        return jsonify({"error": "Add a search, e.g. /api/stations?q=union"}), 400
    return jsonify({"stations": database.search_stations(query, accessible=request.args.get("accessible") == "1")})


@app.get("/api/stations/nearby")
def nearby():
    try:
        lat = float(request.args["lat"])
        lon = float(request.args["lon"])
    except (KeyError, ValueError):
        return jsonify({"error": "Add lat and lon, e.g. /api/stations/nearby?lat=40.73&lon=-73.99"}), 400
    return jsonify({"stations": database.nearby_stations(lat, lon)})


def _trip_options(start, end):
    """One routing snapshot, with the same geometry and alerts on every option."""
    transfers = database.get_transfers()
    names = database.get_station_names()
    options = mta.plan_trip(start["id"], end["id"], transfers, names)
    route_ids = list({leg["route"] for option in options for leg in option["legs"]})
    try:
        statuses = mta.get_status(route_ids) if route_ids else {}
    except mta.MTAError as error:
        app.logger.warning("MTA alerts unavailable: %s", error)
        statuses = {}
    points = {station["id"]: [station["lat"], station["lon"]]
              for station in database.get_all_stations()}

    for option in options:
        for leg in option["legs"]:
            leg.update(with_colors(leg["route"]))
            leg["alerts"] = mta.match_trip_alerts(leg, statuses.get(leg["route"], {}).get("alerts", []))
        # Preserve the existing /api/trip ride-only legs for compatibility;
        # the journey property contains the full itinerary including walks.
        ride_index = 0
        for leg in option.get("journey", []):
            if leg["kind"] == "ride":
                leg.update(with_colors(leg["line"]))
                leg["points"] = [points[s] for s in leg["stops"] if s in points]
                leg["from_id"], leg["to_id"] = leg["stops"][0], leg["stops"][-1]
                leg["from"] = names.get(leg["from_id"], leg["from_id"])
                leg["to"] = names.get(leg["to_id"], leg["to_id"])
                leg["toward"] = names.get(leg["toward"], leg["toward"])
                leg["stop_count"] = len(leg["stops"]) - 1
                leg["alerts"] = option["legs"][ride_index]["alerts"]
                ride_index += 1
            else:
                leg["from_id"], leg["to_id"] = leg["from"], leg["to"]
                leg["points"] = [points[s] for s in (leg["from_id"], leg["to_id"]) if s in points]
                leg["from"] = names.get(leg["from_id"], leg["from_id"])
                leg["to"] = names.get(leg["to_id"], leg["to_id"])
            leg["minutes"] = round(leg["seconds"] / 60, 1)
    return options


def _selected_stations():
    from_id, to_id = request.args.get("from"), request.args.get("to")
    if not from_id or not to_id:
        return None, None, (jsonify({"error": "Add a start and a destination"}), 400)
    start, end = database.get_station(from_id), database.get_station(to_id)
    if not start or not end:
        return None, None, (jsonify({"error": "Unknown station"}), 404)
    if from_id == to_id:
        return None, None, (jsonify({"error": "Start and destination are the same station"}), 400)
    return start, end, None


@app.get("/api/trip")
def trip():
    start, end, error = _selected_stations()
    if error is not None:
        return error
    transfers = database.get_transfers()
    if any(other == end["id"] for other, _ in transfers.get(start["id"], [])):
        return jsonify({"updated_at": int(time.time()), "from": start, "to": end, "options": [], "walk": True})
    options = _trip_options(start, end)
    return jsonify({"updated_at": int(time.time()), "from": start, "to": end, "options": options})


@app.get("/api/route")
def fastest_route():
    """Recommended (fewest transfers), fastest, and other selectable journeys."""
    start, end, error = _selected_stations()
    if error is not None:
        return error
    options = _trip_options(start, end)
    if not options:
        return jsonify({"found": False, "from": start, "to": end, "options": [],
                        "reason": "No feasible subway journey in the current MTA predictions"})
    # The old top-level fields still describe the default route. Each option
    # now has the identical full-leg representation for rendering on the map.
    journeys = [{**{k: v for k, v in option.items() if k != "journey"},
                 "found": True, "legs": option["journey"]} for option in options]
    return jsonify({**journeys[0], "from": start, "to": end, "options": journeys,
                    "updated_at": int(time.time())})


@app.get("/api/commute/compare")
def compare_commute():
    from_id = request.args.get("from")
    to_id = request.args.get("to")

    if not from_id or not to_id:
        return jsonify({"error": "Missing origin or destination"}), 400

    start = database.get_station(from_id)
    end = database.get_station(to_id)

    if not start or not end:
        return jsonify({"error": "Unknown station"}), 404

    if from_id == to_id:
        return jsonify({
            "error": "Start and destination are the same station"
        }), 400

    # --- Subway journey planning and MTA source freshness ---
    subway_error = None
    subway_options = []
    trip_freshness = {
        "source_updated_at": None,
        "age_seconds": None,
        "fresh": False,
        "freshness_threshold_seconds": mta.MAX_TRAIN_FEED_AGE_SECONDS,
        "reason": "MTA trip-feed timestamps unavailable",
    }

    try:
        transfers = database.get_transfers()
        subway_options = mta.plan_trip(
            from_id, to_id, transfers, database.get_station_names()
        )
        # Reads cached feed headers; does not request MTA feeds again.
        trip_freshness = mta.get_trip_feed_freshness()
        if not trip_freshness["fresh"]:
            subway_options = []
            subway_error = trip_freshness["reason"]
    except mta.MTAError as error:
        app.logger.warning("Subway planning unavailable: %s", error)
        subway_options = []
        subway_error = str(error) if str(error) in (
            "MTA trip data is stale",
            "MTA feed timestamp unavailable",
            "MTA feed timestamp is in the future",
        ) else "MTA service temporarily unavailable"

    # --- Route-relevant service alerts ---
    route_ids = list({
        leg["route"]
        for option in subway_options
        for leg in option["legs"]
    })

    alerts_available = False
    statuses = {}
    if route_ids:
        try:
            statuses = mta.get_status(route_ids)
            alerts_available = True
        except mta.MTAError as error:
            app.logger.warning("MTA alerts unavailable: %s", error)

    for option in subway_options:
        for leg in option["legs"]:
            leg.update(with_colors(leg["route"]))
            route_alerts = statuses.get(leg["route"], {}).get("alerts", [])
            leg["alerts"] = mta.match_trip_alerts(leg, route_alerts)

        option["total_eta_min"] = option["minutes"]
        option["fare_usd"] = 3.00
        option["fare_source"] = "MTA standard subway base fare"

    # --- Walking route ---
    try:
        walking = routing.get_route(
            start, end, "foot-walking", **({"language": "es"} if request.args.get("lang") == "es" else {})
        )

        walking["available"] = True
        walking["total_eta_min"] = round(
            walking["duration_seconds"] / 60, 1
        )
        walking["distance_miles"] = round(
            walking["distance_m"] / routing.METERS_PER_MILE, 2
        )

    except (
        requests.RequestException,
        KeyError,
        IndexError,
        TypeError,
        ValueError
    ) as error:
        # No route from openrouteservice: estimate the walk from the
        # straight-line distance instead, and say it's an estimate.
        app.logger.warning("Walking route unavailable, estimating: %s", error)

        walking = routing.estimate_walk(start, end)
        walking["available"] = True

    # --- Driving route ---
    try:
        driving = routing.get_route(
            start, end, "driving-car"
        )

        driving["available"] = True

    except (
        requests.RequestException,
        KeyError,
        IndexError,
        TypeError,
        ValueError
    ) as error:
        app.logger.warning("Driving route unavailable: %s", error)

        driving = {
            "available": False,
            "reason": "Driving route temporarily unavailable",
        }

    # --- Taxi fare and ETA ---
    pickup_minutes = 5
    taxi_fare = None
    taxi_total_minutes = None

    if driving["available"]:
        coordinates = driving.get("coordinates", [])

        nys_zone = taxi.crosses_nys_congestion_zone(
            coordinates
        )

        mta_zone = taxi.crosses_mta_congestion_zone(
            coordinates
        )

        # Do not include unverified congestion charges.
        taxi_fare = taxi.estimate_fare(
            driving["distance_m"],
            driving["duration_seconds"],
        )

        taxi_fare["congestion_zones"] = {
            "nys": "possible" if nys_zone else "unknown",
            "mta": "possible" if mta_zone else "unknown",
        }

        taxi_fare["assumptions"].append(
            "Congestion charges are not included because "
            "zone applicability has not been verified."
        )

        taxi_total_minutes = round(
            driving["duration_seconds"] / 60
            + pickup_minutes,
            1
        )

    # --- Citi Bike: walk to a dock, ride, walk the rest ---
    try:
        bike = citibike.plan_ride(start, end) if request.args.get("include_bike", "1") != "0" else {"available": False, "reason": "Not requested"}
    except citibike.CitiBikeError as error:
        app.logger.warning("Citi Bike unavailable: %s", error)
        bike = {"available": False, "reason": "Citi Bike data temporarily unavailable"}

    # --- Final comparison response ---
    return jsonify({
        "from": start,
        "to": end,

        "subway": {
            "available": bool(subway_options),
            "reason": subway_error,
            "alerts_available": alerts_available,
            "options": subway_options,
            "source": "MTA GTFS-Realtime",
            "source_updated_at": trip_freshness["source_updated_at"],
            "source_age_seconds": trip_freshness["age_seconds"],
            "fresh": trip_freshness["fresh"],
            "freshness_threshold_seconds": trip_freshness["freshness_threshold_seconds"],
            "retrieved_at": int(time.time()),
        },

        "walking": walking,

        "driving": driving,

        "taxi": {
            "available": taxi_fare is not None,
            "total_eta_min": taxi_total_minutes,
            "pickup_assumption_min": pickup_minutes,
            "fare": taxi_fare,
            "source": "openrouteservice + NYC TLC",
            "reason": (
                None if taxi_fare is not None
                else "Driving route temporarily unavailable"
            ),
        },

        "citibike": bike,

        "updated_at": int(time.time()),
    })

# --- FR-06: current weather and contextual cautions ---

@app.get("/api/weather")
def current_weather():
    try:
        lat = float(request.args["lat"])
        lon = float(request.args["lon"])
    except (KeyError, TypeError, ValueError):
        return jsonify({"error": "Provide numeric lat and lon"}), 400

    if not weather.valid_coordinates(lat, lon):
        return jsonify({"error": "Latitude or longitude out of range"}), 400

    try:
        result = weather.get_current_weather(lat, lon)
    except weather.WeatherError as error:
        app.logger.warning("Weather unavailable: %s", error)
        return jsonify({
            "available": False,
            "source": "Open-Meteo",
            "source_updated_at": None,
            "retrieved_at": int(time.time()),
            "weather": None,
            "cautions": [],
            "reason": str(error),
        }), 503

    return jsonify(result)


# --- map data, in GeoJSON (the standard format map libraries understand) ---

def point(lon, lat, properties):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]}, "properties": properties}


@app.get("/api/subway/routes")
def subway_routes():
    features = [
        {
            "type": "Feature",
            # A line can have several tracks (branches), so it's a MultiLineString.
            "geometry": {"type": "MultiLineString", "coordinates": tracks},
            "properties": {"route": route_id, **with_colors(route_id)},
        }
        for route_id, tracks in database.get_route_shapes().items()
    ]
    response = jsonify({"type": "FeatureCollection", "features": features})
    response.headers["Cache-Control"] = "public, max-age=86400"  # changes rarely: cache 24h
    return response


@app.get("/api/subway/stops")
def subway_stops():
    features = [
        point(s["lon"], s["lat"], {k: v for k, v in s.items() if k not in ("lat", "lon")})
        for s in database.get_all_stations()
    ]
    response = jsonify({"type": "FeatureCollection", "features": features})
    response.headers["Cache-Control"] = "public, max-age=300" if any(f["properties"].get("ada") == "1" for f in features) else "no-store"
    return response


@app.get("/api/subway/trains")
def subway_trains():
    routes = request.args.get("routes")
    routes = routes.split(",") if routes else None  # "1,2,3" -> ["1", "2", "3"]

    stations_by_id = {s["id"]: s for s in database.get_all_stations()}
    features = []
    for train in mta.get_trains(stations_by_id, routes):
        lat, lon = train.pop("lat"), train.pop("lon")
        features.append(point(lon, lat, {**train, **with_colors(train["route"])}))

    return jsonify({"type": "FeatureCollection", "updated_at": int(time.time()), "features": features})


# --- error handling: always answer with JSON, never an HTML error page ---

@app.errorhandler(mta.MTAError)
def mta_down(error):
    app.logger.error(error)
    known_reasons = {"MTA trip data is stale", "MTA feed timestamp unavailable",
                     "MTA feed timestamp is in the future"}
    message = str(error) if str(error) in known_reasons else "The MTA feed is not responding. Try again in a minute."
    return jsonify({"error": message}), 502


@app.errorhandler(404)
def not_found(error):
    return jsonify({"error": "Not found"}), 404


@app.errorhandler(500)
def server_error(error):
    return jsonify({"error": "Something went wrong on the server"}), 500


if __name__ == "__main__":
    # Port 5001 because macOS uses 5000 for AirPlay.
    app.run(port=5001, debug=True)
