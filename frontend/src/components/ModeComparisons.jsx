import { Bike, BusFront } from "lucide-react";
import useStreetOptions, { placeKey } from "../useStreetOptions.js";
import { tr } from "../i18n.js";

function ComparisonRow({ mode, from, to, onMode }) {
  const result = useStreetOptions(mode, from, to);
  const best = result?.options?.[0];
  const bus = mode === "bus", Icon = bus ? BusFront : Bike;
  const label = bus ? tr("Bus", "Autobús") : "Citi Bike";
  return <div className="flex items-center gap-2 border-t border-gray-200 py-2 text-sm">
    <Icon size={16} aria-hidden="true" />
    <div className="min-w-0 flex-1"><b>{label}</b><p>{!result ? tr("Estimating…", "Calculando…") : result.error ? tr("Estimate unavailable", "Estimación no disponible") : !best ? tr("No suitable route found", "No se encontró ruta") : bus ? `${best.minutes} min · ${best.legs.map(l => l.line).join(" → ")} · ${tr("scheduled", "programado")}` : `~${Math.round(best.total_eta_min)} min · $${best.price_usd.toFixed(2)}`}</p></div>
    <button type="button" className="shrink-0 rounded-lg border border-gray-300 px-3 py-1.5 font-semibold" onClick={() => onMode(mode)}>{bus ? tr("View bus", "Ver autobús") : tr("View Citi Bike", "Ver Citi Bike")}</button>
  </div>;
}
export default function ModeComparisons({ from, to, mode, onMode }) {
  if (!placeKey(from, to)) return null;
  return <>{mode !== "bus" && <ComparisonRow mode="bus" from={from} to={to} onMode={onMode}/>} {mode !== "bike" && <ComparisonRow mode="bike" from={from} to={to} onMode={onMode}/>}</>;
}
