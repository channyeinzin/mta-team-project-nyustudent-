import { useEffect, useState } from "react";
import L from "leaflet";
import { BusFront } from "lucide-react";
import { getBusStops, getBusVehicles } from "../api.js";
import { tr, language } from "../i18n.js";
import BusPlanner from "./BusPlanner.jsx";

const button = "rounded border px-2 py-1";
export default function BusMap({ map, streetRoute, onStreetRoute }) {
  const [browse, setBrowse] = useState(false);
  const [stops, setStops] = useState([]);
  const [feed, setFeed] = useState(null);
  const [stopError, setStopError] = useState(false);
  const [focus, setFocus] = useState(null);
  const [from, setFrom] = useState(null);
  const [to, setTo] = useState(null);
  const [zoom, setZoom] = useState(0);
  const bus = streetRoute?.bus;
  const show = browse || Boolean(bus);
  const locale = language();

  useEffect(() => {
    if (!show) return;
    let active = true;
    setStopError(false);
    getBusStops().then((data) => { if (active) setStops(data.stops); })
      .catch(() => { if (active) setStopError(true); });
    async function refresh() {
      try {
        const data = await getBusVehicles();
        if (active) setFeed(data);
      } catch { if (active) setFeed({ available: false, vehicles: [] }); }
    }
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => { active = false; clearInterval(timer); };
  }, [show]);

  useEffect(() => {
    if (!map || !show) return;
    const pane = map.getPane("busStops") || map.createPane("busStops");
    pane.style.zIndex = "626";
    const renderer = L.canvas({ pane: "busStops", padding: 0.15 }).addTo(map);
    const group = L.layerGroup().addTo(map);
    const onRoute = new Set(bus?.legs.flatMap((leg) => leg.stops.map((s) => s.id)));
    const lines = new Set(bus?.legs.map((l) => l.line.toUpperCase()));
    function draw() {
      group.clearLayers();
      const bounds = map.getBounds().pad(0.05);
      const z = map.getZoom();
      setZoom(z);
      for (const s of stops) {
        const related = onRoute.has(s.id);
        if ((!related && z < 14) || !bounds.contains([s.lat, s.lon])) continue;
        const chosen = [focus?.id, from?.id, to?.id].includes(s.id);
        const text = document.createElement("span");
        text.textContent = s.name;
        L.circleMarker([s.lat,s.lon], { pane:"busStops", renderer, radius: chosen ? 7 : related ? 5 : 3.5,
          color: chosen ? "#111827" : "#fff", weight: chosen ? 3 : 1, fillColor: related ? "#5b21b6" : "#7c3aed",
          fillOpacity: bus && !related ? 0.4 : 1, bubblingMouseEvents: false })
          .bindTooltip(text).on("click", () => setFocus(s)).addTo(group);
      }
      for (const v of feed?.vehicles || []) {
        if ((bus && !lines.has(v.line.toUpperCase())) || !bounds.contains([v.lat,v.lon])) continue;
        const label = document.createElement("span");
        label.textContent = v.line + tr(" · Live bus", " · Autobús en vivo");
        const icon = L.divIcon({ className: "", html: '<span style="display:block;background:#452687;color:white;text-align:center;border-radius:4px;line-height:18px">🚌</span>',
          iconSize: [21,18], iconAnchor:[10,9] });
        L.marker([v.lat,v.lon], { icon, pane:"busStops", title:label.textContent, keyboard:false })
          .bindTooltip(label).addTo(group);
      }
    }
    draw();
    map.on("moveend zoomend", draw);
    return () => { map.off("moveend zoomend",draw); group.remove(); renderer.remove(); };
  }, [map, show, bus, stops, feed, focus, from, to, locale]);

  function reset() {
    setFrom(null); setTo(null); setFocus(null);
    if (bus) onStreetRoute(null);
  }
  return <div className="bg-white px-3 py-1 text-sm">
    <label className="inline-flex items-center gap-2"><input type="checkbox" checked={show}
      onChange={(e) => { setBrowse(e.target.checked); if (!e.target.checked) reset(); }} />
      <BusFront size={16}/>{tr("Bus stops and live buses", "Paradas y autobuses en vivo")}</label>
    {show && <div aria-live="polite">
      {stopError ? tr("Stop data unavailable", "Paradas no disponibles") : zoom < 14 ?
        tr("Zoom in to choose a bus stop.", "Acerca el mapa para elegir una parada.") :
        tr("Select a purple stop.", "Selecciona una parada morada.")}
      {feed && !feed.available && <span> · {tr("Live positions unavailable", "Posiciones en vivo no disponibles")}</span>}
      {focus && <div className="flex flex-wrap items-center gap-2"><b>{focus.name}</b>
        <button className={button} onClick={() => { setBrowse(true); reset(); setFrom(focus); }}>{tr("Start here", "Salir de aquí")}</button>
        {from && <button className={button} disabled={focus.id === from.id} onClick={() => {
          if (bus) onStreetRoute(null); setTo(focus);
        }}>{tr("Travel here", "Viajar hasta aquí")}</button>}</div>}
      {from && <p>{from.name} → {to?.name || tr("Choose destination", "Elige el destino")} <button className={button} onClick={reset}>{tr("Reset", "Restablecer")}</button></p>}
      <BusPlanner from={from} to={to} exact streetRoute={streetRoute} onStreetRoute={onStreetRoute}/>
    </div>}
  </div>;
}
