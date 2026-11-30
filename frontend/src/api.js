import { getBrowserWeather } from "./weatherClient.js";

// api.js — every call to the Flask backend lives here.
// Local development uses Vite's proxy. Production uses VITE_API_BASE_URL.

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

function apiUrl(path) {
  return API_BASE_URL + path;
}

async function getJson(url, options) {
  const response = await fetch(apiUrl(url), options);
  let data;
  try { data = await response.json(); } catch {
    throw new Error(`${url.split("?")[0]}: HTTP ${response.status} (invalid response)`);
  }
  if (!response.ok) {
    throw new Error(data.error || `${url.split("?")[0]}: HTTP ${response.status}`);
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
export const compareCommute = (fromId, toId, lang = "en", includeBike = true) =>
  getJson(
    `/api/commute/compare?lang=${lang}&include_bike=${Number(includeBike)}&from=${encodeURIComponent(fromId)}&to=${encodeURIComponent(toId)}`
  );

// FR-06: current conditions. The backend answers 503 with a usable body
// ({ available: false, reason }) when the weather provider is down, so we read
// the body instead of treating that as a hard failure.
const getBackendWeather = async (lat, lon) => {
  const response = await fetch(apiUrl("/api/weather?lat=" + lat + "&lon=" + lon), { signal: AbortSignal.timeout(10000) });
  const data = await response.json();
  if (!response.ok && data.available === undefined) {
    throw new Error(data.error || "Weather unavailable");
  }
  return data;
};

export const getWeather = (lat, lon) => getBrowserWeather(lat, lon, getBackendWeather);

// Map data (GeoJSON)
export const getSubwayRoutes = () => getJson("/api/subway/routes");

export const getSubwayStops = () => getJson("/api/subway/stops", { cache: "no-store" });

export const getSubwayTrains = () => getJson("/api/subway/trains");

export const getBikeDocks = () => getJson("/api/citibike/docks");
export const getDockRide = (from, to) => getJson("/api/citibike/ride?" + new URLSearchParams({ from, to }));

export const getBusStops = () => getJson("/api/bus/stops");
export const getBusVehicles = () => getJson("/api/bus/vehicles");
export const getBusPlan = (from, to, endpoints) =>
  getJson("/api/bus/plan?" + new URLSearchParams({ from, to, endpoints }));

// Street-mode endpoints accept geographic coordinates, not subway station IDs.
const placeParams = (from, to) => new URLSearchParams({ from_lat: from.lat, from_lon: from.lon, to_lat: to.lat, to_lon: to.lon });
export const searchPlaces = (query, focus) => {
  const params = new URLSearchParams({ q: query });
  if (focus) { params.set("focus_lat", focus.lat); params.set("focus_lon", focus.lon); }
  return getJson("/api/places?" + params);
};
export const planStreetTrip = (mode, from, to) => getJson(`/api/${mode === "bus" ? "bus" : "citibike"}/address-plan?` + placeParams(from, to));
export const getTaxiEstimate = (from, to) => getJson("/api/taxi/estimate?" + placeParams(from, to));
export const getBusLines = () => getJson("/api/bus/lines");
export const getBusLine = (line) => getJson("/api/bus/line?" + new URLSearchParams({ line }));
export const getBusStatus = () => getJson("/api/bus/status");

export const translateAlert = (text) => getJson("/api/alerts/translate?" + new URLSearchParams({ q: text }));
