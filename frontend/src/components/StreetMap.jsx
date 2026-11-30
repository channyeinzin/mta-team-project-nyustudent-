import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, Maximize2, Minimize2 } from "lucide-react";
import { tr } from "../i18n.js";
import { createLiveBusTracker } from "../liveBusMarkers.js";
import { BUS_FAMILIES, busKey, busColor, busStroke, busBadge, uniqueBusLines, otherBusLines } from "../busColors.js";

const CENTER = [40.73, -73.94];
// Match the subway basemap; filter only tiles, never transit markers.
const TILE_FILTER = {
  light: "grayscale(100%) brightness(1.05) contrast(0.9)",
  dark: "grayscale(100%) invert(100%) brightness(0.85) contrast(0.9)",
};

// Leaflet circleMarker radii are screen pixels. Keep the city-wide view compact
// but increase marker size at street-level zooms instead of losing contrast.
function stopRadius(zoom, related) {
  const radius = zoom < 14 ? 3.5 : Math.min(10, 5 + (zoom - 14));
  return radius + (related ? 2 : 0);
}
const latlng = (p) => [p.lat, p.lon];
const points = (coords = []) => coords.map(([lon, lat]) => [lat, lon]);
const normalize = busKey;
const tooltip = (label) => Object.assign(document.createElement("span"), { textContent: label });

export default function StreetMap({ mode, stops, vehicles, lines, line, lineData, onLine, failedTrip, from, to, route, journey = route, taxi, showTaxi, onPick, location, theme }) {
  const el = useRef(null), mapRef = useRef(null), layers = useRef(null), tiles = useRef(null);
  const pick = useRef(onPick); pick.current = onPick;
  const [full, setFull] = useState(false);
  const [ready, setReady] = useState(false);
  const [lineQuery, setLineQuery] = useState("");
  const isBus = mode === "bus";
  const color = isBus ? "#64748b" : "#16a34a";
  const pinned = isBus ? uniqueBusLines((journey?.legs || []).map(l => l.line)) : [];
  const pinnedKeys = new Set(pinned.map(normalize));
  const tripSignature = JSON.stringify([from?.lat, from?.lon, to?.lat, to?.lon, journey?.id, (journey?.legs || []).map(l => [l.line, l.stops[0]?.id, l.stops.at(-1)?.id])]);
  const [focus, setFocus] = useState(null);
  const focusLine = !line && !showTaxi && route?.legs?.length && focus?.trip === tripSignature && pinnedKeys.has(focus.key) ? focus.key : null;
  const deck = useRef(null);
  useEffect(() => { if (deck.current) deck.current.scrollLeft = 0; }, [tripSignature, lineQuery]);
  function selectPinned(l) {
    const key = normalize(l);
    onLine(null);
    setFocus(focusLine === key ? null : { trip: tripSignature, key });
  }
  function selectBrowse(l) {
    setFocus(null);
    onLine(l);
  }

  useEffect(() => {
    const map = L.map(el.current, { preferCanvas: true, minZoom: 10, maxZoom: 19,
      maxBounds: [[40.43, -74.34], [40.98, -73.60]], maxBoundsViscosity: .8 }).setView(location.position ? latlng(location.position) : CENTER, location.position ? 15 : 12);
    mapRef.current = map;
    map.on("click", e => {
      const { lat, lng: lon } = e.latlng;
      pick.current({ id: `point:${lat},${lon}`, kind: "point", name: `${tr("Map point", "Punto del mapa")} (${lat.toFixed(5)}, ${lon.toFixed(5)})`, lat, lon });
    });
    tiles.current = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    map.createPane("streetShapes").style.zIndex = "410";
    map.createPane("streetStops").style.zIndex = "420";
    map.createPane("streetVehicles").style.zIndex = "430";
    map.createPane("streetEndpoints").style.zIndex = "440";
    const groups = {};
    for (const name of ["shapes", "stops", "vehicles", "endpoints"]) groups[name] = L.layerGroup().addTo(map);
    layers.current = groups;
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(el.current);
    setReady(true);
    return () => { observer.disconnect(); map.remove(); mapRef.current = null; layers.current = null; };
  }, []);

  useEffect(() => {
    const node = tiles.current?.getContainer();
    if (node) node.style.filter = TILE_FILTER[theme] || TILE_FILTER.light;
  }, [theme, ready]);

  // Draw only the active mode and its selected route. Refreshing positions never changes the viewport.
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const map = mapRef.current, { shapes, endpoints } = layers.current;
    shapes.clearLayers(); endpoints.clearLayers();
    const stroke = (coords, options = {}) => {
      if (coords?.length > 1) L.polyline(points(coords), { pane: "streetShapes", color, weight: 5, opacity: .95, interactive: false, ...options }).addTo(shapes);
    };
    const walk = (a, b) => { if (a && b) stroke([[a.lon, a.lat], [b.lon, b.lat]], { color: "#64748b", weight: 3, dashArray: "5 7" }); };
    if (showTaxi) stroke(taxi?.coordinates, { color: "#d97706" });
    else if (isBus && route?.legs?.length) {
      // Draw non-focused legs first so the emphasized leg stays on top.
      const ordered = [...route.legs].sort((a, b) => Number(normalize(a.line) === focusLine) - Number(normalize(b.line) === focusLine));
      for (const leg of ordered) {
        const focused = normalize(leg.line) === focusLine;
        stroke(leg.coordinates, { color: busStroke(leg.line, theme), weight: focused ? 7 : 5, opacity: focusLine && !focused ? .25 : .95 });
      }
      walk(from, route.legs[0].stops[0]);
      for (let i = 1; i < route.legs.length; i++) walk(route.legs[i-1].stops.at(-1), route.legs[i].stops[0]);
      walk(route.legs.at(-1).stops.at(-1), to);
    } else if (!isBus && route?.available) {
      stroke(route.coordinates, route.estimate_only ? { dashArray: "7 8" } : {});
      walk(from, route.pickup); walk(route.dropoff, to);
    } else if (isBus && lineData?.line === line) {
      for (const shape of lineData.shapes) stroke(shape, { color: busStroke(line, theme), weight: 4, opacity: .9 });
    }
    const mark = (p, c, text) => {
      if (p) L.circleMarker(latlng(p), { pane: "streetEndpoints", radius: 8, color: "white", weight: 2, fillColor: c, fillOpacity: 1 })
        .bindTooltip(tooltip(text)).addTo(endpoints);
    };
    mark(from, "#2563eb", from ? `${tr("From", "Desde")}: ${from.name}` : "");
    mark(failedTrip && !showTaxi ? null : to, "#dc2626", to ? `${tr("To", "Hasta")}: ${to.name}` : "");
  }, [ready, mode, route, taxi, showTaxi, line, lineData, from, to, failedTrip, focusLine, theme]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const map = mapRef.current, group = layers.current.stops;
    // During a bus trip, show only the stops where the rider boards or alights.
    // Use itinerary stops themselves so a key stop is not lost if the browse feed is incomplete.
    const busTrip = isBus && !showTaxi && Boolean(route?.legs?.length);
    const keyStops = new Map();
    if (busTrip) {
      const add = (stop, label, busLine) => {
        if (!stop) return;
        const id = String(stop.id);
        if (!keyStops.has(id)) keyStops.set(id, { stop, labels: new Set(), lines: new Set() });
        keyStops.get(id).labels.add(label);
        keyStops.get(id).lines.add(busLine);
      };
      route.legs.forEach((leg, i) => {
        add(leg.stops[0], `${i === 0 ? tr("Board", "Sube a") : tr("Transfer to", "Cambia a")} ${leg.line}`, leg.line);
        add(leg.stops.at(-1), `${tr("Alight from", "Baja de")} ${leg.line}`, leg.line);
      });
    }
    const involved = new Set(isBus ? keyStops.keys() : [route?.pickup?.id, route?.dropoff?.id].filter(Boolean).map(String));
    const lineIds = new Set(lineData?.line === line ? lineData.stop_ids.map(String) : []);
    const routeActive = isBus ? Boolean(route?.legs?.length) : Boolean(route?.available);
    const filtered = showTaxi || routeActive || Boolean(isBus && line && lineData?.line === line);
    function draw() {
      group.clearLayers();
      const bounds = map.getBounds().pad(.08), zoom = map.getZoom();
      const foreground = [];
      // A selected bus itinerary is intentionally free of intermediate stop dots.
      const visibleStops = busTrip ? Array.from(keyStops.values(), item => item.stop) : stops;
      for (const s of visibleStops) {
        // Failed trips leave ordinary browse markers visible, without a route highlight.
        const related = !showTaxi && (routeActive ? involved.has(String(s.id)) : lineIds.has(String(s.id)));
        if (!bounds.contains(latlng(s)) || (isBus && zoom < 14 && !related)) continue;
        const servedBy = [...(keyStops.get(String(s.id))?.lines || [])];
        const focusedStop = !focusLine || servedBy.some(l => normalize(l) === focusLine);
        const opacity = focusLine && busTrip && !focusedStop ? .3 : filtered && !related ? .12 : 1;
        const markerLine = servedBy.find(l => normalize(l) === focusLine) || (servedBy.length === 1 ? servedBy[0] : related ? line : null);
        const fill = isBus ? (markerLine ? busStroke(markerLine, theme) : color) : s.bikes > 0 ? color : "#64748b";
        const label = busTrip ? `${s.name} · ${[...keyStops.get(String(s.id)).labels].join(" / ")}` : isBus ? s.name : `${s.name} · ${s.bikes} ${tr("bikes", "bicis")} · ${s.spaces} ${tr("spaces", "espacios")}`;
        const marker = L.circleMarker(latlng(s), { pane: "streetStops", radius: stopRadius(zoom, related),
          color: "#fff", weight: related || zoom >= 15 ? 2 : 1.5, opacity, fillColor: fill, fillOpacity: opacity, bubblingMouseEvents: false })
          .bindTooltip(tooltip(label)).on("click", () => pick.current(s)).addTo(group);
        if (related && focusedStop) foreground.push(marker);
      }
      // Keep selected route stops above dimmed neighboring stops.
      foreground.forEach(marker => marker.bringToFront());
    }
    draw(); map.on("moveend zoomend", draw);
    return () => { map.off("moveend zoomend", draw); group.clearLayers(); };
  }, [ready, stops, mode, route, line, lineData, showTaxi, failedTrip, to, focusLine, theme]);

  // Keep vehicle markers alive across GPS snapshots. Route and viewport changes
  // update visibility, but do not destroy and recreate the entire vehicle layer.
  const busTracker = useRef(null);
  const busInputs = useRef(null);
  busInputs.current = { vehicles, showTaxi, activeLines: new Set(focusLine ? [focusLine] :
    route?.legs?.length ? route.legs.map(l => normalize(l.line)) : line ? [normalize(line)] : []) };
  useEffect(() => {
    if (!ready || !mapRef.current || !isBus) return;
    const map = mapRef.current, group = layers.current.vehicles;
    let bounds = map.getBounds().pad(.08);
    const tracker = createLiveBusTracker({
      visible: (v, position) => {
        const { showTaxi, activeLines } = busInputs.current;
        return !showTaxi && bounds.contains(position) && (!activeLines.size || activeLines.has(normalize(v.line)));
      },
      makeMarker: (v, position) => {
        const label = tooltip(String(v.line));
        label.className = "block rounded border border-white px-1 text-[10px] font-bold leading-4 text-white text-center";
        Object.assign(label.style, busBadge(v.line));
        return L.marker(position, { pane: "streetVehicles", icon: L.divIcon({ className: "", html: label, iconSize: [38, 18], iconAnchor: [19, 9] }) })
          .bindTooltip(tooltip(`${v.line} · ${tr("Live bus", "Autobús en vivo")}`)).addTo(group);
      },
      removeMarker: marker => group.removeLayer(marker),
    });
    busTracker.current = tracker;
    function draw() {
      bounds = map.getBounds().pad(.08);
      tracker.sync(busInputs.current.vehicles);
    }
    draw(); map.on("moveend zoomend", draw);
    return () => { map.off("moveend zoomend", draw); tracker.dispose(); busTracker.current = null; };
  }, [ready, isBus]);
  useEffect(() => {
    busTracker.current?.sync(vehicles);
  }, [vehicles, route, line, showTaxi, focusLine]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const map = mapRef.current;
    const geometry = showTaxi ? points(taxi?.coordinates) : isBus && route?.legs?.length ? route.legs.flatMap(l => points(l.coordinates)) : !isBus && route?.available ? points(route.coordinates) : isBus && lineData?.line === line ? lineData.shapes.flatMap(points) : [];
    if (geometry.length || (from && to && !line)) {
      const all = [...geometry, ...[from, to].filter(Boolean).map(latlng)];
      if (all.length > 1) map.fitBounds(L.latLngBounds(all), { padding: [45, 45], maxZoom: 16 });
    } else if (from) map.setView(latlng(from), 15);
    else if (to) map.setView(latlng(to), 15);
  }, [ready, from, to, route, lineData, line, showTaxi]);

  const pos = location.position;
  const firstPosition = useRef(false);
  useEffect(() => {
    if (ready && pos && !firstPosition.current && !from && !to && !line) {
      mapRef.current?.setView(latlng(pos), 15); firstPosition.current = true;
    }
  }, [ready, pos, from, to, line]);
  useEffect(() => {
    if (!ready || !pos || !mapRef.current) return;
    const dot = L.circleMarker(latlng(pos), { pane: "streetEndpoints", radius: 7, color: "white", weight: 2, fillColor: "#0284c7", fillOpacity: 1 }).addTo(mapRef.current);
    return () => dot.remove();
  }, [ready, pos]);
  useEffect(() => {
    function close(e) { if (e.key === "Escape") setFull(false); }
    window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close);
  }, []);

  const visibleLines = [...pinned, ...otherBusLines(lines, pinned, lineQuery)];
  const journeyActive = Boolean(pinned.length && !line && !showTaxi);
  function lineButton(l, isPinned = false) {
    const key = normalize(l);
    const selected = isPinned ? journeyActive && (!focusLine || focusLine === key) : normalize(line) === key;
    const family = busColor(l);
    const muted = isPinned ? !selected : journeyActive || Boolean(line && !selected);
    return <button key={key} type="button" aria-pressed={Boolean(selected)}
      title={`${l} · ${tr(family.en, family.es)} · ${isPinned ? tr("Highlight journey segment", "Resaltar tramo del viaje") : tr("View full line", "Ver línea completa")}`}
      onClick={() => isPinned ? selectPinned(l) : selectBrowse(line === l ? null : l)}
      style={busBadge(l)}
      className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold transition ${selected ? "ring-2 ring-gray-900 ring-offset-2 ring-offset-white" : ""} ${muted ? "opacity-50 hover:opacity-100" : ""}`}>{l}</button>;
  }
  return <section className={`flex flex-col overflow-hidden bg-white shadow-sm ${full ? "fixed inset-0 z-40" : "h-full rounded-2xl"}`}>
    <div className="relative min-h-0 flex-1">
      <div ref={el} className="relative z-0 h-full w-full" />
      <button type="button" onClick={() => setFull(!full)} title={tr("Full screen", "Pantalla completa")} className="absolute top-3 right-3 z-10 rounded-xl bg-white p-2 shadow-lg">{full ? <Minimize2 size={18}/> : <Maximize2 size={18}/>}</button>
      <button type="button" onClick={() => pos ? mapRef.current?.setView(latlng(pos), 15) : location.start()} title={tr("My location", "Mi ubicación")} className="absolute top-14 right-3 z-10 rounded-xl bg-white p-2 shadow-lg"><LocateFixed size={18}/></button>
      {isBus && !line && !route && <span className="absolute bottom-6 left-3 z-10 rounded bg-white px-2 py-1 text-xs shadow">{tr("Zoom in to see bus stops", "Acerca el mapa para ver las paradas")}</span>}
      {!isBus && <span className="absolute bottom-6 left-3 z-10 rounded bg-white px-2 py-1 text-xs shadow">{tr("Green: bikes available · Gray: empty", "Verde: bicis disponibles · Gris: vacía")}</span>}
    </div>
    {isBus && <div className="space-y-2 border-t border-gray-200 px-3 py-2">
      <div className="flex items-center gap-2">
        <input aria-label={tr("Filter bus lines", "Filtrar líneas de autobús")} placeholder={tr("Find line", "Buscar línea")} className="w-24 shrink-0 rounded-lg border border-gray-300 px-2 py-1 text-sm" value={lineQuery} onChange={e => setLineQuery(e.target.value)} />
        <div ref={deck} className="flex min-w-0 flex-1 gap-2 overflow-x-auto py-1.5 px-1">
          {!pinned.length && <button type="button" onClick={() => selectBrowse(null)} aria-pressed={!line} className={`shrink-0 rounded-full border px-3 py-1 text-xs ${!line ? "bg-gray-900 text-white" : "border-gray-300"}`}>{tr("All", "Todas")}</button>}
          {visibleLines.map(l => lineButton(l, pinnedKeys.has(normalize(l))))}
          {!visibleLines.length && lineQuery && <span className="whitespace-nowrap text-xs text-gray-500">{tr("No matching lines", "No hay líneas coincidentes")}</span>}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-gray-600" aria-label={tr("Bus route families", "Familias de rutas de autobús")}>
        {Object.values(BUS_FAMILIES).map(f => <span key={f.en} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{backgroundColor: f.badge}} />{tr(f.en, f.es)}</span>)}
      </div>
    </div>}
  </section>;
}
