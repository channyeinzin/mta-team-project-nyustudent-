import { useEffect, useState } from "react";
import L from "leaflet";
import { Bike } from "lucide-react";
import { getBikeDocks, getDockRide } from "../api.js";
import { language, tr } from "../i18n.js";

const button = "rounded border px-2 py-1";
export default function BikeDocks({ map, streetRoute, onStreetRoute }) {
  const [browse, setBrowse] = useState(false);
  const [docks, setDocks] = useState([]);
  const [focus, setFocus] = useState(null);
  const [pickup, setPickup] = useState(null);
  const [destination, setDestination] = useState(null);
  const [error, setError] = useState("");
  const visible = browse || streetRoute?.mode === "bike";
  const locale = language();
  const selected = docks.find((d) => d.id === focus);
  const origin = docks.find((d) => d.id === pickup);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    async function refresh() {
      try {
        const data = await getBikeDocks();
        if (active) { setDocks(data.docks); setError(""); }
      } catch {
        if (active) { setDocks([]); setError("feed"); }
      }
    }
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => { active = false; clearInterval(timer); };
  }, [visible]);

  useEffect(() => {
    if (!map || !visible) return;
    const pane = map.getPane("bikeDocks") || map.createPane("bikeDocks");
    pane.style.zIndex = "625";
    const renderer = L.canvas({ pane: "bikeDocks", padding: 0.2 }).addTo(map);
    const group = L.layerGroup().addTo(map);
    function draw() {
      group.clearLayers();
      const bounds = map.getBounds().pad(0.1);
      for (const d of docks) {
        if (!bounds.contains([d.lat, d.lon])) continue;
        const label = document.createElement("span");
        label.textContent = d.name + " · " + d.bikes + tr(" bikes · ", " bicis · ") + d.spaces + tr(" spaces", " espacios");
        const chosen = d.id === focus || d.id === pickup;
        L.circleMarker([d.lat, d.lon], { renderer, pane: "bikeDocks", radius: chosen ? 7 : map.getZoom() >= 14 ? 5 : 3,
          weight: chosen ? 3 : 1, color: chosen ? "#111827" : "#fff", fillOpacity: 0.9,
          fillColor: (pickup ? d.spaces : d.bikes) > 0 ? "#15803d" : "#64748b", bubblingMouseEvents: false })
          .bindTooltip(label).on("click", () => setFocus(d.id)).addTo(group);
      }
    }
    draw();
    map.on("moveend zoomend", draw);
    return () => { map.off("moveend zoomend", draw); group.remove(); renderer.remove(); };
  }, [map, visible, docks, focus, pickup, locale]);

  useEffect(() => {
    if (!visible || !pickup || !destination) return;
    let active = true;
    getDockRide(pickup, destination).then((ride) => {
      if (active) {
        setError("");
        onStreetRoute({ mode: "bike", customDock: ride, coordinates: ride.coordinates });
        setDestination(null);
      }
    }).catch(() => { if (active) { setDestination(null); setError("ride"); } });
    return () => { active = false; };
  }, [visible, pickup, destination, onStreetRoute, streetRoute]);

  function clear() {
    setFocus(null); setPickup(null); setDestination(null); setError("");
    if (streetRoute?.customDock) onStreetRoute(null);
  }
  const ride = streetRoute?.customDock;
  return <div className="bg-white px-3 py-1 text-sm">
    <label className="inline-flex items-center gap-2">
      <input type="checkbox" checked={visible} onChange={(e) => {
        setBrowse(e.target.checked);
        if (!e.target.checked) { clear(); if (streetRoute?.mode === "bike") onStreetRoute(null); }
      }} /><Bike size={16} />{tr("Citi Bike docks", "Estaciones de Citi Bike")}
    </label>
    {visible && <div className="flex flex-wrap items-center gap-2" aria-live="polite">
      {error === "feed" ? tr("Dock data unavailable", "Datos de estaciones no disponibles") :
        tr("Select a dock on the map.", "Selecciona una estación de bicis en el mapa.")}
      {origin && <b>{tr("Pickup", "Recogida")} · {origin.name}</b>}
      {selected && <><span>{selected.name} · {selected.bikes} {tr("bikes", "bicis")} ({selected.ebikes} {tr("electric", "eléctricas")}) · {selected.spaces} {tr("spaces", "espacios")}</span>
        <button className={button} disabled={!selected.bikes} onClick={() => { clear(); setPickup(selected.id); }}>
          {tr("Start here", "Salir de aquí")}</button>
        {pickup && <button className={button} disabled={!selected.spaces || pickup === selected.id || !!destination}
          onClick={() => setDestination(selected.id)}>{tr("Ride here", "Ir hasta aquí")}</button>}</>}
      {ride && <span>{ride.pickup.name} → {ride.dropoff.name} · {Math.round(ride.total_eta_min)} min · ${ride.price_usd.toFixed(2)}
        {ride.estimate_only && tr(" · Estimated path", " · Trayecto estimado")}</span>}
      {error === "ride" && tr("Ride unavailable. Check bikes and return spaces.", "Viaje no disponible. Comprueba las bicis y los espacios libres.")}
      {(pickup || focus) && <button className={button} onClick={clear}>{tr("Reset", "Restablecer")}</button>}
    </div>}
  </div>;
}
