import { t, tr, language } from "../i18n.js";
// Person 3: the live subway map. A selected itinerary is drawn in its own
// Leaflet pane so the entire background network can be dimmed independently.
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, Maximize2, Minimize2, X } from "lucide-react";
import { getSubwayRoutes, getSubwayStops, getSubwayTrains } from "../api.js";
import BusMap from "./BusMap.jsx";
import BikeDocks from "./BikeDocks.jsx";
import RouteBullet from "./RouteBullet.jsx";

const DARK_TEXT_ROUTES = ["N", "Q", "R", "W"];
const LINE_ORDER = ["1", "2", "3", "4", "5", "6", "7", "A", "C", "E", "B", "D", "F", "M", "G", "J", "Z", "L", "N", "Q", "R", "W", "GS", "FS", "H", "SI"];
const lineOf = (route) => route.replace(/X$/, "");
const TILE_FILTER = {
  light: "grayscale(100%) brightness(1.05) contrast(0.9)",
  dark: "grayscale(100%) invert(100%) brightness(0.85) contrast(0.9)",
};
const NYC_BOUNDS = [[40.45, -74.3], [40.95, -73.65]];

const SELECTED_CSS = `
  .street-preview .leaflet-overlay-pane,
  .street-preview .leaflet-marker-pane { opacity: .2; filter: grayscale(.75); }
  .journey-preview .leaflet-overlay-pane,
  .journey-preview .leaflet-marker-pane { opacity: .09; filter: grayscale(1); }
  .journey-preview .leaflet-journeyPreview-pane,
  .street-preview .leaflet-streetPreview-pane { opacity: 1; filter: none; }
  .street-preview .train-in, .street-preview .train-moved,
  .street-preview .selected-station,
  .journey-preview .train-in, .journey-preview .train-moved,
  .journey-preview .selected-station { animation: none; }
  .street-preview .selected-label,
  .journey-preview .selected-label,
  .journey-preview .closest-label { visibility: hidden; }
  .selected-station {
    width: 26px; height: 26px; border-radius: 50%;
    background: #0d9488; border: 4px solid #fff;
    animation: station-pulse 1.4s ease-out infinite;
  }
  @keyframes station-pulse {
    0% { box-shadow: 0 0 0 0 rgba(13, 148, 136, 0.7), 0 2px 6px rgba(0, 0, 0, 0.4); }
    100% { box-shadow: 0 0 0 22px rgba(13, 148, 136, 0), 0 2px 6px rgba(0, 0, 0, 0.4); }
  }
  .leaflet-container .leaflet-tooltip.selected-label {
    background: #0d9488; color: #fff; border: none;
    font-weight: 700; font-size: 13px; padding: 4px 10px; border-radius: 999px;
    box-shadow: 0 2px 8px rgba(13, 148, 136, 0.5);
  }
  .leaflet-container .leaflet-tooltip-top.selected-label::before { border-top-color: #0d9488; }
  .leaflet-container .leaflet-tooltip.journey-label {
    background: #fff; color: #111827; border: 1px solid #9ca3af;
    font-weight: 600; font-size: 12px; padding: 4px 8px; border-radius: 8px;
  }
  .my-location {
    width: 18px; height: 18px; border-radius: 50%;
    background: #0ea5e9; border: 3px solid #fff;
    animation: me-pulse 2s ease-out infinite;
  }
  @keyframes me-pulse {
    0% { box-shadow: 0 0 0 0 rgba(14, 165, 233, 0.6), 0 1px 4px rgba(0, 0, 0, 0.4); }
    100% { box-shadow: 0 0 0 18px rgba(14, 165, 233, 0), 0 1px 4px rgba(0, 0, 0, 0.4); }
  }
  .closest-station {
    width: 18px; height: 18px; border-radius: 50%;
    background: #fff; border: 4px solid #0ea5e9;
  }
  .leaflet-container .leaflet-tooltip.closest-label {
    background: #0ea5e9; color: #fff; border: none;
    font-weight: 600; font-size: 12px; padding: 3px 9px; border-radius: 999px;
  }
  .leaflet-container .leaflet-tooltip-top.closest-label::before { border-top-color: #0ea5e9; }
  .train-moved { animation: train-moved 2.6s ease-out; }
  @keyframes train-moved {
    0% { transform: scale(1.5); filter: brightness(1.5); box-shadow: 0 0 14px 6px var(--glow); }
    70% { transform: scale(1.15); filter: brightness(1.2); box-shadow: 0 0 10px 3px var(--glow); }
    100% { transform: scale(1); filter: brightness(1); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4); }
  }
  .train-in { animation: train-in 0.6s ease-out; }
  @keyframes train-in { 0% { transform: scale(0); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) {
    .train-moved, .train-in { animation: none; }
  }
`;

const GLIDE_MS = 2500;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const myLocationIcon = L.divIcon({ className: "", html: `<div class="my-location"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
const closestIcon = L.divIcon({ className: "", html: `<div class="closest-station"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
const selectedIcon = L.divIcon({
  className: "", html: `<div class="selected-station"></div>`,
  iconSize: [26, 26], iconAnchor: [13, 13],
});

function trainIcon(route, color, showLetter, faded, effect = "") {
  const size = showLetter ? 15 : 9;
  const textColor = DARK_TEXT_ROUTES.includes(route) ? "#000" : "#fff";
  return L.divIcon({
    className: "",
    html: `<div class="${effect}" style="
      --glow:${color};opacity:${faded ? 0.15 : 1};
      width:${size}px;height:${size}px;border-radius:50%;
      background:${color};color:${textColor};
      border:${showLetter ? 1.5 : 1}px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.4);
      display:flex;align-items:center;justify-content:center;
      font:700 8px/1 Helvetica,Arial,sans-serif;">${showLetter ? lineOf(route) : ""}</div>`,
    iconSize: [size, size], iconAnchor: [size / 2, size / 2],
  });
}

function stationRadius(zoom) {
  if (zoom >= 15) return 6;
  if (zoom >= 13) return 4;
  return 2;
}

export default function SubwayMap({ accessible, onCatalog, selectedStation, onSelectStation, myLocation, journey, streetRoute, onBackToSubway, tripKey, onStreetRoute, theme = "light" }) {
  const journeyActive = Boolean(!streetRoute && journey?.some((leg) => leg.points?.length > 1));
  const previewActive = useRef(false);
  previewActive.current = Boolean(streetRoute);
  const journeyActiveRef = useRef(false);
  journeyActiveRef.current = journeyActive;
  const mapDiv = useRef(null);
  const map = useRef(null);
  const [mapInstance, setMapInstance] = useState(null);
  const tiles = useRef(null);
  const stationDots = useRef([]);
  const stations = useRef({});
  const selectedMarker = useRef(null);
  const onSelect = useRef(onSelectStation);
  onSelect.current = onSelectStation;
  const [mapReady, setMapReady] = useState(false);
  const [lines, setLines] = useState([]);
  const [selectedLine, setSelectedLine] = useState(null);
  const selectedLineRef = useRef(null);
  const zoomToLine = useRef(false);
  const layers = useRef({});
  const drawTrainsRef = useRef(() => {});
  const [fullScreen, setFullScreen] = useState(false);
  const framed = useRef(null);
  const fitSignature = useRef(null);

  useEffect(() => {
    const m = L.map(mapDiv.current, {
      preferCanvas: true, renderer: L.canvas({ tolerance: 8 }),
      maxBounds: NYC_BOUNDS, maxBoundsViscosity: 0.8, minZoom: 10,
    }).setView([40.73, -73.94], 12);
    map.current = m;
    setMapInstance(m);
    const journeyPane = m.createPane("journeyPreview");
    journeyPane.style.zIndex = "610";
    journeyPane.style.pointerEvents = "none";
    m.createPane("streetPreview").style.zIndex = "620";
    const journeyRenderer = L.canvas({ pane: "journeyPreview" });
    const streetRenderer = L.canvas({ pane: "streetPreview" });

    tiles.current = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(m);
    tiles.current.getContainer().style.filter = TILE_FILTER[document.documentElement.classList.contains("dark") ? "dark" : "light"];

    const stationLayer = L.layerGroup();
    const trainLayer = L.layerGroup();
    const highlightLayer = L.layerGroup().addTo(m);
    const myLocationLayer = L.layerGroup().addTo(m);
    const journeyLayer = L.layerGroup().addTo(m);
    layers.current = { stationLayer, highlightLayer, myLocationLayer, journeyLayer, journeyRenderer, streetRenderer };
    m.on("click", () => setSelectedLine(null));

    const userMovedMap = () => { if (framed.current !== null) framed.current = "done"; };
    m.on("dragstart", userMovedMap);
    m.getContainer().addEventListener("wheel", userMovedMap, { passive: true });
    m.getContainer().addEventListener("touchstart", userMovedMap, { passive: true });

    const resizeWatcher = new ResizeObserver(() => m.invalidateSize());
    resizeWatcher.observe(mapDiv.current);
    let timer;
    let stopped = false;
    const trains = new Map();

    function resizeStations() {
      stationLayer.eachLayer((dot) => dot.setRadius(stationRadius(m.getZoom())));
    }
    function iconFor(t, effect) {
      const highlighted = selectedLineRef.current;
      const faded = highlighted !== null && lineOf(t.route) !== highlighted;
      return trainIcon(t.route, t.color, m.getZoom() >= 13, faded, effect);
    }
    const zIndexFor = (t) => (selectedLineRef.current === lineOf(t.route) ? 500 : 0);

    function drawTrains() {
      for (const { marker, props } of trains.values()) {
        marker.setIcon(iconFor(props));
        marker.setZIndexOffset(zIndexFor(props));
      }
    }
    drawTrainsRef.current = drawTrains;

    // Trains move continuously: each one knows its stretch of track from the
    // station it left to the one it's heading to, and when it left/arrives, so every frame we place it by how much
    // of that ride has passed. A refresh that moves a train (new prediction) is
    // eased in over GLIDE_MS instead of jumping.
    let clockOffset = 0; // server clock - browser clock, in ms
    function livePosition(t, nowMs) {
      const path = t.path;
      if (!path || path.length < 2) return t.fallback;
      const ride = t.arrives_at - t.left_at;
      const serverNow = (nowMs + clockOffset) / 1000;
      const p = ride <= 0 ? 1 : Math.min(1, Math.max(0, (serverNow - t.left_at) / ride));
      // Walk along the track (path is [lon, lat] points) until we've covered p of it.
      let left = t.pathLength * p;
      for (let i = 1; i < path.length; i++) {
        const leg = t.legs[i - 1];
        if (left <= leg && leg > 0) {
          const f = left / leg;
          return [path[i - 1][1] + (path[i][1] - path[i - 1][1]) * f, path[i - 1][0] + (path[i][0] - path[i - 1][0]) * f];
        }
        left -= leg;
      }
      return [path.at(-1)[1], path.at(-1)[0]];
    }
    function measure(t) {
      // 0.76: a degree of longitude is shorter than a degree of latitude in NYC.
      t.legs = (t.path || []).slice(1).map(([lon, lat], i) => Math.hypot((lon - t.path[i][0]) * 0.76, lat - t.path[i][1]));
      t.pathLength = t.legs.reduce((sum, leg) => sum + leg, 0);
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame;
    let lastMove = 0;
    function tick() {
      frame = requestAnimationFrame(tick);
      if (stopped || previewActive.current) return;
      const now = Date.now();
      // Zoomed out, a train moves less than a pixel per frame: fewer updates are enough.
      const zoom = m.getZoom();
      const every = reduceMotion ? 1000 : zoom >= 14 ? 0 : zoom >= 12 ? 100 : 250;
      if (now - lastMove < every) return;
      lastMove = now;
      const view = m.getBounds().pad(0.3);
      for (const train of trains.values()) {
        let [lat, lon] = livePosition(train.props, now);
        const blend = train.blend;
        if (blend) {
          const e = easeInOut(Math.min(1, (now - blend.start) / GLIDE_MS));
          lat = blend.from.lat + (lat - blend.from.lat) * e;
          lon = blend.from.lng + (lon - blend.from.lng) * e;
          if (e >= 1) train.blend = null;
        }
        if (blend || view.contains([lat, lon])) train.marker.setLatLng([lat, lon]);
      }
    }
    frame = requestAnimationFrame(tick);

    function updateTrains(data) {
      if (data.updated_at) clockOffset = data.updated_at * 1000 - Date.now();
      const now = Date.now();
      const seen = new Set();
      data.features.forEach((f, i) => {
        const t = f.properties;
        const id = t.trip_id || `${t.route}-${i}`;
        const [lon, lat] = f.geometry.coordinates;
        t.fallback = [lat, lon];
        measure(t);
        const where = t.previous_stop && t.previous_stop !== t.next_stop
          ? `${tr("Between ", "Entre ")}${t.previous_stop}${tr(" and ", " y ")}${t.next_stop}` : `${tr("At ", "En ")}${t.next_stop}`;
        const tip = `${t.route}${tr(" train to ", " hacia ")}${t.destination}<br>${where}<br>${tr("Next stop: ", "Próxima parada: ")}${t.next_stop} · ${t.minutes_away ? `${t.minutes_away} min` : "now"}`;
        seen.add(id);
        const train = trains.get(id);
        const position = livePosition(t, now);
        if (!train) {
          const marker = L.marker(position, { icon: iconFor(t, "train-in"), zIndexOffset: zIndexFor(t) })
            .bindTooltip(tip).addTo(trainLayer);
          trains.set(id, { marker, props: t, blend: null });
          return;
        }
        const arrived = train.props.next_stop !== t.next_stop;
        train.props = t;
        train.marker.setTooltipContent(tip);
        if (arrived) train.marker.setIcon(iconFor(t, "train-moved"));
        const current = train.marker.getLatLng();
        const jump = current.distanceTo(position);
        if (reduceMotion || jump > 3000 || previewActive.current) {
          train.blend = null;
          train.marker.setLatLng(position);
        } else if (jump > 5) {
          train.blend = { from: current, start: now };
        }
      });
      for (const [id, { marker }] of trains) {
        if (!seen.has(id)) {
          trainLayer.removeLayer(marker);
          trains.delete(id);
        }
      }
    }

    m.on("zoomend", () => { resizeStations(); drawTrains(); });

    async function loadTrains() {
      if (previewActive.current) return;
      try {
        const data = await getSubwayTrains();
        if (stopped || previewActive.current) return;
        updateTrains(data);
      } catch {
        // Keep the existing map when a refresh fails.
      }
    }

    async function load() {
      const routes = await getSubwayRoutes();
      if (stopped) return;
      layers.current.routeLayer = L.geoJSON(routes, {
        style: (f) => ({ color: f.properties.color, weight: 4, opacity: 0.9, lineCap: "round" }),
        onEachFeature: (f, layer) => layer.on("click", () => {
          if (journeyActiveRef.current || previewActive.current) return;
          zoomToLine.current = false;
          setSelectedLine(lineOf(f.properties.route));
        }),
      }).addTo(m);
      const byLine = {};
      for (const f of routes.features) {
        const line = lineOf(f.properties.route);
        byLine[line] ??= { route: line, color: f.properties.color, textColor: f.properties.text_color };
      }
      const rank = (line) => LINE_ORDER.includes(line) ? LINE_ORDER.indexOf(line) : LINE_ORDER.length;
      setLines(Object.values(byLine).sort((a, b) => rank(a.route) - rank(b.route)));

      const stops = await getSubwayStops();
      if (stopped) return;
      const catalog = {};
      stationDots.current = [];
      for (const stop of stops.features) {
        const [lon, lat] = stop.geometry.coordinates;
        const station = { ...stop.properties, lat, lon };
        stations.current[station.id] = [lat, lon];
        catalog[station.id] = station;
        const dot = L.circleMarker([lat, lon], {
          radius: stationRadius(m.getZoom()), color: "#333", weight: 1,
          fillColor: station.ada === "1" ? "#38bdf8" : "#fff", fillOpacity: 1, lines: station.routes.map(lineOf),
        }).bindTooltip(document.createTextNode([station.name, station.borough, station.ada === "1" ? "♿" : null].filter(Boolean).join(" · ")).textContent)
          .on("click", () => onSelect.current(station)).addTo(stationLayer);
        stationDots.current.push({ dot, station });
      }
      onCatalog(catalog);
      stationLayer.addTo(m);
      if (!journeyActiveRef.current && !previewActive.current && Object.keys(stations.current).length) {
        m.fitBounds(L.latLngBounds(Object.values(stations.current)), { padding: [20, 20] });
      }
      setMapReady(true);
      trainLayer.addTo(m);
      await loadTrains();
      if (!stopped) timer = setInterval(loadTrains, 10000);
    }
    load().catch(() => {});

    return () => {
      stopped = true;
      clearInterval(timer);
      cancelAnimationFrame(frame);
      resizeWatcher.disconnect();
      m.getContainer().removeEventListener("wheel", userMovedMap);
      m.getContainer().removeEventListener("touchstart", userMovedMap);
      m.remove();
      map.current = null;
      stations.current = {};
      layers.current = {};
      fitSignature.current = null;
      selectedMarker.current = null;
      drawTrainsRef.current = () => {};
    };
  }, []);

  useEffect(() => {
    selectedMarker.current?.remove();
    selectedMarker.current = null;
    const position = selectedStation && stations.current[selectedStation.id];
    if (!position || !map.current) return;
    if (!journeyActiveRef.current && !previewActive.current) map.current.flyTo(position, 15);
    const marker = L.marker(position, { icon: selectedIcon, zIndexOffset: 1000, interactive: false });
    if (selectedStation.name) {
      marker.bindTooltip(selectedStation.name, { permanent: true, direction: "top", offset: [0, -16], className: "selected-label" });
    }
    marker.addTo(map.current);
    selectedMarker.current = marker;
  }, [selectedStation, mapReady]);

  useEffect(() => {
    const container = tiles.current?.getContainer();
    if (container) container.style.filter = TILE_FILTER[theme];
  }, [theme]);

  // When a trip is displayed, a previous manual line selection must not
  // highlight an entire unrelated line on top of the recommended itinerary.
  useEffect(() => {
    if (journeyActive) {
      zoomToLine.current = false;
      setSelectedLine(null);
    }
  }, [journeyActive]);

  useEffect(() => {
    const activeLine = journeyActive ? null : selectedLine;
    selectedLineRef.current = activeLine;
    const { routeLayer, stationLayer, highlightLayer } = layers.current;
    if (!routeLayer || !stationLayer || !highlightLayer) return;
    for (const { dot, station } of stationDots.current) {
      if (accessible && station.ada !== "1") stationLayer.removeLayer(dot);
      else if (!stationLayer.hasLayer(dot)) stationLayer.addLayer(dot);
    }
    highlightLayer.clearLayers();
    routeLayer.setStyle({ opacity: activeLine ? 0.12 : 0.9 });
    stationLayer.eachLayer((dot) => {
      const onLine = !activeLine || dot.options.lines.includes(activeLine);
      dot.setStyle({ opacity: onLine ? 1 : 0.15, fillOpacity: onLine ? 1 : 0.15 });
    });
    drawTrainsRef.current();
    if (!activeLine) return;
    routeLayer.eachLayer((layer) => {
      if (lineOf(layer.feature.properties.route) !== activeLine) return;
      const shape = layer.getLatLngs();
      const color = layer.feature.properties.color;
      L.polyline(shape, { color: "#fff", weight: 12, opacity: 1, lineCap: "round", interactive: false }).addTo(highlightLayer);
      L.polyline(shape, { color, weight: 6, opacity: 1, lineCap: "round", interactive: false }).addTo(highlightLayer);
    });
    stationLayer.eachLayer((dot) => dot.options.lines.includes(activeLine) && dot.bringToFront());
    if (zoomToLine.current && highlightLayer.getLayers().length) {
      const bounds = L.featureGroup(highlightLayer.getLayers()).getBounds();
      map.current.flyToBounds(bounds, { padding: [30, 30], duration: 0.8 });
    }
  }, [selectedLine, journeyActive, mapReady, accessible]);

  function pickLine(line) {
    if (journeyActive || streetRoute) return;
    zoomToLine.current = true;
    setSelectedLine(selectedLine === line ? null : line);
  }

  const { position, nearby } = myLocation;
  useEffect(() => {
    const layer = layers.current.myLocationLayer;
    if (!layer) return;
    layer.clearLayers();
    if (!position) {
      framed.current = null;
      return;
    }
    const here = [position.lat, position.lon];
    L.circle(here, { radius: position.accuracy, color: "#0ea5e9", weight: 1, fillOpacity: 0.08, interactive: false }).addTo(layer);
    const closest = nearby[0];
    if (closest) {
      const there = [closest.lat, closest.lon];
      L.polyline([here, there], { color: "#0ea5e9", weight: 3, dashArray: "2 8", lineCap: "round", interactive: false }).addTo(layer);
      L.marker(there, { icon: closestIcon, zIndexOffset: 800, interactive: false })
        .bindTooltip(`${tr("Closest: ", "Más cercana: ")}${closest.name} · ~${Math.round(closest.distance_miles * 20)}${tr(" min walk", " min a pie")}`, {
          permanent: true, direction: "top", offset: [0, -12], className: "closest-label",
        }).addTo(layer);
    }
    L.marker(here, { icon: myLocationIcon, zIndexOffset: 900, interactive: false }).addTo(layer);
    if (journeyActiveRef.current || previewActive.current) return;
    if (framed.current === null) {
      map.current.flyTo(here, 16);
      framed.current = "me";
    }
    if (framed.current === "me" && closest) {
      showMeAndClosest();
      framed.current = "done";
    }
  }, [position, nearby]);

  function showMeAndClosest() {
    if (!position || !map.current) return;
    const here = [position.lat, position.lon];
    const closest = nearby[0];
    if (closest) map.current.flyToBounds([here, [closest.lat, closest.lon]], { padding: [80, 80], maxZoom: 17 });
    else map.current.flyTo(here, 16);
  }

  // Draw only the chosen journey in a separate pane. The CSS above dims the
  // original full-network canvas and train markers without dimming this pane.
  useEffect(() => {
    const { journeyLayer: layer, journeyRenderer, streetRenderer } = layers.current;
    if (!layer || !map.current) return;
    layer.clearLayers();
    if (streetRoute) {
      const points = streetRoute.coordinates.map(([lon, lat]) => [lat, lon]);
      if (points.length < 2) return;
      if (streetRoute.mode === "bus") {
        const style = { pane: "streetPreview", renderer: streetRenderer, interactive: false };
        let previous;
        for (const leg of streetRoute.bus.legs) {
          const coords = leg.coordinates.map(([lon, lat]) => [lat, lon]);
          if (previous) L.polyline([previous, coords[0]], { ...style, color: "#475569", dashArray: "3 6" }).addTo(layer);
          L.polyline(coords, { ...style, color: "#6d28d9", weight: 6 }).addTo(layer);
          previous = coords.at(-1);
        }
        if (fitSignature.current !== streetRoute.busKey) {
          map.current.stop().fitBounds(points, { padding: [36,36], maxZoom: 16 });
          fitSignature.current = streetRoute.busKey;
        }
        return;
      }
      const walking = streetRoute.mode === "walking";
      const style = { pane: "streetPreview", renderer: streetRenderer, interactive: false, lineCap: "round" };
      L.polyline(points, { ...style, color: "#fff", weight: 9 }).addTo(layer);
      const path = L.polyline(points, { ...style, color: walking ? "#0369a1" : streetRoute.mode === "bike" ? "#15803d" : "#b45309", weight: 6, dashArray: walking ? "4 7" : undefined }).addTo(layer);
      for (const [point, label] of [[points[0], t("Start")], [points.at(-1), t("End")]]) {
        L.circleMarker(point, { pane: "streetPreview", renderer: streetRenderer, radius: 5, color: "#222", fillColor: "#fff", fillOpacity: 1 })
          .bindTooltip(label, { permanent: true, direction: "top" }).addTo(layer);
      }
      const signature = JSON.stringify([streetRoute.mode, points]);
      if (signature !== fitSignature.current) {
        map.current.stop().fitBounds(path.getBounds(), { padding: [36, 36], maxZoom: 17 });
        fitSignature.current = signature;
      }
      return;
    }
    const displayed = (journey || []).filter((leg) => leg.points?.length > 1);
    if (displayed.length === 0) {
      fitSignature.current = null;
      return;
    }
    const style = { pane: "journeyPreview", renderer: journeyRenderer, interactive: false, lineCap: "round" };
    for (const leg of displayed) {
      if (leg.kind === "ride") {
        L.polyline(leg.points, { ...style, color: "#fff", weight: 13, opacity: 1 }).addTo(layer);
        L.polyline(leg.points, { ...style, color: leg.color || "#374151", weight: 8, opacity: 1 }).addTo(layer);
      } else {
        L.polyline(leg.points, { ...style, color: "#fff", weight: 9 }).addTo(layer);
        L.polyline(leg.points, { ...style, color: "#374151", weight: 5, dashArray: "3 8" }).addTo(layer);
      }
    }
    function labelPoint(point, label, color, radius = 6) {
      if (!point) return;
      // Use a text node rather than interpreting station names as HTML.
      const text = document.createElement("span");
      text.textContent = label;
      L.circleMarker(point, { ...style, radius, color: "#fff", weight: 2, fillColor: color, fillOpacity: 1 })
        .bindTooltip(text, { permanent: true, direction: "top", offset: [0, -7], className: "journey-label" }).addTo(layer);
    }
    const first = displayed[0];
    const last = displayed.at(-1);
    labelPoint(first.points[0], `${tr("Start: ", "Origen: ")}${first.from}`, "#0d9488", 7);
    for (let i = 1; i < displayed.length; i++) {
      const prev = displayed[i - 1];
      const next = displayed[i];
      if (prev.kind === "ride" && next.kind === "ride") {
        labelPoint(next.points[0], `${tr("Transfer: ", "Transbordo: ")}${next.from}`, "#374151");
      }
    }
    labelPoint(last.points.at(-1), `${tr("End: ", "Destino: ")}${last.to}`, "#0d9488", 7);
    const signature = JSON.stringify(displayed.map((leg) => [leg.kind, leg.line, leg.points]));
    if (signature !== fitSignature.current) {
      map.current.stop().flyToBounds(displayed.flatMap((leg) => leg.points), { padding: [60, 60], duration: 0.8, maxZoom: 16 });
      fitSignature.current = signature;
    }
  }, [journey, streetRoute, language()]);

  useEffect(() => {
    if (!fullScreen) return;
    const onKey = (e) => { if (e.key === "Escape") setFullScreen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullScreen]);

  const highlighted = !journeyActive && lines.find((l) => l.route === selectedLine);
  const journeyLines = new Set((journey || []).filter((leg) => leg.kind === "ride").map((leg) => lineOf(leg.line)));

  return (
    <section className={`flex flex-col overflow-hidden bg-white shadow-sm ${fullScreen ? "fixed inset-0 z-40" : "h-full rounded-2xl"}`}>
      <style>{SELECTED_CSS}</style>
      <BusMap key={"bus" + tripKey} map={mapInstance} streetRoute={streetRoute} onStreetRoute={onStreetRoute} />
      <BikeDocks key={tripKey} map={mapInstance} streetRoute={streetRoute} onStreetRoute={onStreetRoute} />
      <div className={`relative min-h-0 flex-1 ${streetRoute ? "street-preview" : journeyActive ? "journey-preview" : ""}`}>
        <div ref={mapDiv} className="relative z-0 h-full w-full" />
        <button onClick={() => setFullScreen(!fullScreen)} title={fullScreen ? t("Exit full screen (Esc)") : t("Full screen map")}
          className="absolute top-3 right-3 z-10 rounded-xl bg-white p-2 shadow-lg ring-1 ring-gray-200 hover:bg-gray-100 hover:shadow-xl">
          {fullScreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
        </button>
        {streetRoute && (
          <div className="absolute bottom-6 left-3 z-10 flex items-center gap-2 rounded bg-white px-2 py-1 text-xs shadow">
            <span>{{ walking: t("Walking route"), bus: tr("Bus route", "Ruta de autobús"), bike: t("Citi Bike ride") }[streetRoute.mode] ?? t("Estimated taxi route")}</span>
            <button type="button" onClick={onBackToSubway} className="rounded p-1 font-semibold underline">{t("Back to subway")}</button>
          </div>
        )}
        {journeyActive && (
          <div className="absolute top-3 left-3 z-10 rounded bg-white px-3 py-2 text-xs font-semibold shadow">{t("Selected subway journey")}</div>
        )}
        <button onClick={position ? showMeAndClosest : myLocation.status === "finding" ? undefined : myLocation.start}
          title={position ? t("Back to my location") : t("Show my location and the closest station")}
          className={`absolute top-14 right-3 z-10 rounded-xl p-2 shadow-lg ring-1 ${myLocation.status === "on" || myLocation.status === "finding" ? "bg-sky-500 text-[#fff] ring-sky-500 hover:bg-sky-600" : "bg-white ring-gray-200 hover:bg-gray-100"}`}>
          <LocateFixed size={18} className={myLocation.status === "finding" ? "animate-pulse" : ""} />
        </button>
        {(myLocation.status === "on" || myLocation.status === "finding") && (
          <button onClick={myLocation.stop} title={t("Turn off my location")}
            className="absolute top-[6.25rem] right-3 z-10 rounded-xl bg-white p-2 text-gray-600 shadow-lg ring-1 ring-gray-200 hover:bg-gray-100 hover:text-gray-900">
            <X size={18} />
          </button>
        )}
        {highlighted && !streetRoute && (
          <div className="absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full bg-white py-1 pr-2 pl-1 shadow-lg ring-1 ring-gray-200">
            <RouteBullet route={highlighted.route} color={highlighted.color} textColor={highlighted.textColor} size="sm" />
            <span className="text-sm font-semibold whitespace-nowrap">{highlighted.route} line</span>
            <button onClick={() => setSelectedLine(null)} title={t("Show every line")} className="rounded-full p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900"><X size={14} /></button>
          </div>
        )}
      </div>
      <div className="flex gap-1.5 overflow-x-auto px-3 py-2.5">
        {lines.map((line) => (
          <button key={line.route} onClick={() => pickLine(line.route)} disabled={journeyActive || Boolean(streetRoute)}
            title={journeyActive ? `${tr("Clear the selected trip to highlight the full ", "Borra el viaje para resaltar la línea ")}${line.route}${tr(" line", "")}` : `${tr("Highlight the ", "Resaltar la línea ")}${line.route}${tr(" line", "")}`}
            className={`shrink-0 rounded-full transition ${journeyActive ? journeyLines.has(line.route) ? "ring-2 ring-gray-900 ring-offset-2" : "opacity-30" : streetRoute ? "opacity-30" : selectedLine === line.route ? "scale-110 ring-2 ring-gray-900 ring-offset-2 ring-offset-white" : selectedLine ? "opacity-40 hover:opacity-100" : "hover:scale-110"}`}>
            <RouteBullet route={line.route} color={line.color} textColor={line.textColor} size="md" />
          </button>
        ))}
      </div>
    </section>
  );
}
