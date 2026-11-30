# NYC Mole

NYC Mole is a trip planner for New York City. It uses live MTA data to help riders find nearby subway stations, check arrivals and service changes, and compare subway trips with walking and yellow taxi options.

[Open NYC Mole](https://nyc-mole.vercel.app/)

## Features

- Search for stations by name or use your location to find nearby stops.
- View upcoming trains by direction and check service alerts for your journey.
- Compare available subway itineraries by arrival time and number of transfers, and display the selected route on the map.
- View walking directions and estimated yellow taxi routes and fares when street routing is available.
- Save stations and trips in your browser and view weather near a station.

## Architecture

```mermaid
flowchart LR
    Browser["Browser"] --> Vercel["Vercel · React and Leaflet"]
    Vercel -->|"/api/* rewrite"| Render["Render · Gunicorn and Flask"]
    Render --> SQLite[("SQLite · stations, shapes, transfers")]
    Static["MTA static GTFS and NY Open Data"] -->|Build-time import| SQLite
    Render --> MTA["MTA live trip updates and service alerts"]
    Render --> ORS["openrouteservice · walking and driving"]
    Render --> Weather["Open-Meteo · weather"]
```

| Layer | Responsibility |
| --- | --- |
| React, Vite and Leaflet on **Vercel** | Renders station search, arrivals and trip options. Leaflet draws subway lines, stops and selected routes from API responses. Saved stations and trips are stored in the browser. |
| Flask and Gunicorn on **Render** | Serves JSON for trip planning, arrivals, service status and weather, plus GeoJSON for map layers. Render checks service health at `/health`. |
| SQLite | Stores stations, boroughs, line metadata, track geometry and station transfers. The Render build runs `backend/import_data.py` to populate the database from MTA static GTFS and NY Open Data. |

The browser requests `/api/...` on the app’s origin. In production, Vercel forwards those requests to Render using `frontend/vercel.json`. Locally, Vite proxies the same paths to Flask on port 5001.

### Trip planning and live data

- **Subway.** The backend uses MTA GTFS Realtime trip updates and service alerts. It evaluates predicted boarding and arrival times with feasible transfer windows. Direction-specific skipped stops identified in service alerts are excluded as boarding and alighting points. Train markers are approximated from predicted stops.
- **Walking and taxi.** The backend requests walking and driving routes from openrouteservice. Walking results can include turn-by-turn directions. Taxi estimates combine the driving route with a pickup-time assumption and a fare calculation. `ORS_API_KEY` is read by the backend.
- **Weather.** The backend queries Open-Meteo for conditions near the selected station.

### Subway request flow

1. The frontend sends the selected station IDs to `GET /api/route`. Flask validates the IDs and reads station and transfer data from SQLite.
2. The backend loads predicted stop times from MTA trip updates and checks service alerts for skipped stops. The MTA client reuses downloaded feeds and alerts for up to 10 seconds in memory. [MTA client](backend/mta.py)
3. The routing graph represents predicted arrivals and departures for individual train runs. A time-aware Dijkstra search checks whether riders can board each train or make each connection, including walking time between linked stations. [Routing algorithm](backend/dijkstra.py)
4. Flask returns itinerary options with ride and transfer legs, map coordinates and relevant alerts. The frontend renders the selected option. It requests walking and taxi estimates separately through `GET /api/commute/compare`. [Flask API](backend/app.py)

### Deployment configuration

Vercel builds the frontend from `frontend/`. Render builds the backend from `backend/`, installs its Python dependencies, imports the station database and starts Gunicorn on the port assigned by Render. The street-routing key is configured on the backend service. [Vercel rewrites](frontend/vercel.json) · [Render service configuration](render.yaml)

## Run locally

Use Python 3.12 and Node.js 24 to match CI. From the repository root, open two terminals.

**Terminal 1 — Backend**

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python import_data.py
python app.py
```

On Windows PowerShell, create the environment with `py -3.12 -m venv .venv` and activate it with `.\.venv\Scripts\Activate.ps1`.

The import downloads station data and creates the SQLite database. To enable walking directions and taxi estimates, set `ORS_API_KEY` in the backend terminal before starting Flask.

**Terminal 2 — Frontend**

```bash
cd frontend
npm ci
npm run dev
```

Open the URL Vite prints, typically [http://localhost:5173](http://localhost:5173).

## Checks

From `backend`, run `python -m pytest -q` after initializing the database. From `frontend`, run `npm run build`. GitHub Actions runs both checks on pull requests and pushes to `main`.

## Team

Built at NYU by Himanika Muthukumar, Irmak Caglar, Noel Zin, Prachi Pradhan and Yingyun Zhan.

### Subway accessibility, Spanish, Citi Bike and buses

Run `python import_data.py` in `backend/` to refresh the subway station accessibility designations and entrance inventory. The wheelchair filter selects fully accessible origins and destinations. Transfer paths and live elevator status are unverified. Use the language button beside the theme switch to change between English and Spanish.

Turn on Citi Bike docks, select a pickup, then select a return dock with a free space. The bike layer also appears when previewing a station-to-station bike ride.

Run `python import_bus.py` in `backend/` before starting Flask to build the separate five-borough bus timetable. Repeat when the schedules change. The Render build runs both importers. The comparison includes the earliest scheduled bus arrival within four hours, including nearby walking connections and transfer time. To select individual bus stops, enable the bus layer and zoom in. Solid purple lines show bus rides; dotted transfer links are approximate.

For live bus markers, set `MTA_BUS_TIME_API_KEY` in the backend environment (see `backend/.env.example`). Obtain the key from [MTA Bus Time](https://bustime.mta.info/wiki/Developers/Index). The bus timetable and stop selection work independently of this key.
