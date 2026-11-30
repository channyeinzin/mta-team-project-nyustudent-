import { useEffect, useState } from "react";
import { BusFront } from "lucide-react";
import { getBusPlan } from "../api.js";
import { tr, language } from "../i18n.js";

export default function BusPlanner({ from, to, exact = false, streetRoute, onStreetRoute }) {
  const [result, setResult] = useState(null);
  const start = from?.id, end = to?.id;
  const key = JSON.stringify([start, end, exact]);
  useEffect(() => {
    if (start == null || end == null || start === end) return;
    let active = true;
    getBusPlan(start, end, exact ? "bus" : "subway")
      .then(({ route }) => { if (active) setResult({ key, route }); })
      .catch(() => { if (active) setResult({ key, error: true }); });
    return () => { active = false; };
  }, [start, end, exact, key]);
  if (start == null || end == null || start === end) return null;
  const current = result?.key === key ? result : null;
  const route = current?.route;
  const selected = streetRoute?.busKey === key;
  const clock = (n) => new Date(n * 1000).toLocaleTimeString(language(), {
    timeZone: "America/New_York", hour: "numeric", minute: "2-digit",
  });
  return <section className="border-t border-gray-200 py-2 text-sm">
    <div className="flex items-center gap-2"><BusFront size={16} />
      <b>{tr("Bus", "Autobús")}</b>
      {route && <button type="button" aria-pressed={selected} className="ml-auto rounded-lg border px-3 py-1"
        onClick={() => onStreetRoute(selected ? null : { mode: "bus", busKey: key, bus: route, coordinates: route.coordinates })}>
        {selected ? tr("Hide route", "Ocultar ruta") : tr("View bus", "Ver autobús")}</button>}
    </div>
    {!current ? tr("Looking up bus schedules…", "Consultando horarios…") : current.error ?
      tr("Bus timetable unavailable", "Horarios de autobús no disponibles") : !route ?
      tr("No scheduled connection in the next four hours.", "No hay conexión programada en las próximas cuatro horas.") :
      <><p>{route.legs.map((l) => l.line).join(" → ")} · {route.minutes} min · {tr("Scheduled arrival", "Llegada prevista según horario")} {clock(route.arrive)}</p>
        {selected && <ol className="mt-1 space-y-1">{route.legs.map((l, i) => <li key={i}>
          <b>{l.line}</b> {l.headsign} · {l.stops[0].name} ({clock(l.depart)}) → {l.stops.at(-1).name} ({clock(l.arrive)})
        </li>)}</ol>}</>}
  </section>;
}
