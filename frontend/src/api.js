// api.js — every call to the Flask backend lives here.
// Local development uses Vite's proxy. Production uses VITE_API_BASE_URL.

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

function apiUrl(path) {
  return API_BASE_URL + path;
}

async function getJson(url) {
  const response = await fetch(apiUrl(url));
  const data = await response.json();
  if (!response.ok) {
    // The backend always sends { "error": "..." } when something goes wrong.
    throw new Error(data.error || "Something went wrong");
  }
  return data;
}

export const getStatus = () => getJson("/api/status");

export const getRoutes = () => getJson("/api/routes");

export const getArrivals = (stationId) =>
  getJson(`/api/arrivals?station=${encodeURIComponent(stationId)}`);

export const searchStations = (query, accessible = false) =>
  getJson(`/api/stations?q=${encodeURIComponent(query)}&accessible=${Number(accessible)}`);

export const getNearbyStations = (lat, lon) =>
  getJson(`/api/stations/nearby?lat=${lat}&lon=${lon}`);

export const planTrip = (fromId, toId) =>
  getJson(`/api/trip?from=${encodeURIComponent(fromId)}&to=${encodeURIComponent(toId)}`);

// The fastest route with any number of transfers (Dijkstra's algorithm on the backend).
export const getFastestRoute = (fromId, toId) =>
  getJson(`/api/route?from=${encodeURIComponent(fromId)}&to=${encodeURIComponent(toId)}`);

// FR-04/FR-05: subway vs taxi vs walking for the same journey.
export const compareCommute = (fromId, toId, lang = "en") =>
  getJson(
    `/api/commute/compare?lang=${lang}&from=${encodeURIComponent(fromId)}&to=${encodeURIComponent(toId)}`
  );

// FR-06: current conditions. The backend answers 503 with a usable body
// ({ available: false, reason }) when the weather provider is down, so we read
// the body instead of treating that as a hard failure.
export const getWeather = async (lat, lon) => {
  const response = await fetch(apiUrl("/api/weather?lat=" + lat + "&lon=" + lon));
  const data = await response.json();
  if (!response.ok && data.available === undefined) {
    throw new Error(data.error || "Weather unavailable");
  }
  return data;
};

// Map data (GeoJSON)
export const getSubwayRoutes = () => getJson("/api/subway/routes");

export const getSubwayStops = () => getJson("/api/subway/stops");

export const getSubwayTrains = () => getJson("/api/subway/trains");

export const getBikeDocks = () => getJson("/api/citibike/docks");
export const getDockRide = (from, to) => getJson("/api/citibike/ride?" + new URLSearchParams({ from, to }));

export const getBusStops = () => getJson("/api/bus/stops");
export const getBusVehicles = () => getJson("/api/bus/vehicles");
export const getBusPlan = (from, to, endpoints) =>
  getJson("/api/bus/plan?" + new URLSearchParams({ from, to, endpoints }));
