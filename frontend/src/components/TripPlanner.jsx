import { t, tr, language } from "../i18n.js";
// Person 4: trip planner — choose stations and show live subway, walk, Citi Bike and taxi options.
import { useEffect, useState } from "react";
import { compareCommute } from "../api.js";
import { AlertCircle, ArrowUpDown, Bike, CarFront, Footprints, LocateFixed, Sparkle } from "lucide-react";
import RouteBullet from "./RouteBullet.jsx";
import FastestRoute from "./FastestRoute.jsx";
import BusPlanner from "./BusPlanner.jsx";
import StationInput from "./StationInput.jsx";
import { AlertText } from "./StatusDashboard.jsx";

const clock = (seconds) =>
  new Date(seconds * 1000).toLocaleTimeString(language(), { hour: "numeric", minute: "2-digit" });

const stationId = (id) => String(id ?? "").replace(/[NS]$/, "");
const normalizeName = (name) => String(name ?? "")
  .toLowerCase()
  .replace(/<[^>]*>/g, " ")
  .replace(/\b(\d+)(st|nd|rd|th)\b/g, "$1")
  .replace(/\bstreet\b/g, "st")
  .replace(/\bavenue\b/g, "av")
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

// Include alerts about the selected endpoints regardless of which direction the
// recommended trip takes. A skipped northbound stop still matters if the rider
// must board a southbound train first. Prefer explicit GTFS station IDs; a
// textual match is shown as an alert mentioning the station, not as proof of a skip.
function getStationAlerts(from, to, statusFor, selectedRoute) {
  const rides = (selectedRoute?.legs || []).filter((leg) => leg.kind === "ride");
  const lastRide = rides.at(-1);
  const matches = new Map();
  for (const station of [from, to].filter(Boolean)) {
    for (const route of station.routes || []) {
      const status = statusFor(route);
      for (const alert of status?.alerts || []) {
        // Only boarding/alighting disruptions deserve a prominent red banner.
        // A train merely running local or a station mentioned in a delay is not enough.
        if (!/skip|suspend|no service|station closed|not stopping|no trains|part suspended/i.test(`${alert.type || ""} ${alert.text || ""}`)) continue;
        if (station === to && lastRide && route !== lastRide.line) continue;
        const entities = alert.affected_entities || [];
        const exact = entities.some((entity) => entity.stop_id &&
          stationId(entity.stop_id) === stationId(station.id));
        const name = normalizeName(station.name);
        const textMatch = name && ` ${normalizeName(alert.text)} `.includes(` ${name} `);
        if (!exact && !textMatch) continue;
        if (station === to && lastRide?.direction) {
          const specific = entities.filter((e) => e.stop_id && stationId(e.stop_id) === stationId(station.id));
          const directions = specific.map((e) => /N$/.test(e.stop_id) ? "Northbound" : /S$/.test(e.stop_id) ? "Southbound" : String(e.direction_id) === "0" ? "Northbound" : String(e.direction_id) === "1" ? "Southbound" : null);
          if (directions.length && directions.every((d) => d && d !== lastRide.direction)) continue;
          if (!directions.length) {
            const north = /northbound|uptown|Manhattan-bound/i.test(alert.text || "");
            const south = /southbound|downtown|Brooklyn-bound/i.test(alert.text || "");
            if (north !== south && ((north && lastRide.direction === "Southbound") || (south && lastRide.direction === "Northbound"))) continue;
          }
        }
        const key = alert.id || `${alert.type}:${alert.text}`;
        if (!matches.has(key)) matches.set(key, { ...alert, stations: new Set(), routes: new Set(), exact: false });
        const match = matches.get(key);
        match.stations.add(station.name);
        match.routes.add(route);
        match.exact ||= exact;
      }
    }
  }
  return [...matches.values()].sort((a, b) =>
    Number(/skip|suspend|no service/i.test(b.type)) - Number(/skip|suspend|no service/i.test(a.type)) ||
    Number(b.exact) - Number(a.exact));
}

function TripOption({ option, selected, onSelect, streetRoute }) {
  const rides = option.legs.filter((leg) => leg.kind === "ride");
  const active = selected && !streetRoute;
  const leavesIn = option.depart_time == null ? null : Math.max(0, Math.ceil((option.depart_time * 1000 - Date.now()) / 60000));
  return (
    <button type="button" aria-pressed={active} onClick={() => onSelect(option)}
      className={`w-full rounded-xl border p-3 text-left transition ${active ? "border-teal-500 ring-1 ring-teal-500" : "border-gray-300 hover:border-teal-500"}`}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-xs font-semibold text-teal-600">{option.labels?.map(t).join(" · ") || t("Alternative")}</span>
        <span className="text-xs font-semibold">{active ? t("Selected on map") : t("View route")}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {rides.map((leg, i) => <span key={i} className="flex items-center gap-1.5">
          {i > 0 && <span aria-hidden="true">→</span>}
          <RouteBullet route={leg.line} color={leg.color} textColor={leg.text_color} size="sm" />
        </span>)}
        {!rides.length && <span>{t("Walk between connected stations")}</span>}
        <b className="ml-auto">{option.minutes} min</b>
      </div>
      <p className="mt-2 text-xs text-gray-500">
        {option.transfers === 0 ? t("No transfers") : `${option.transfers}${tr(" transfer", " transbordo")}${option.transfers === 1 ? "" : "s"}`}
        {leavesIn !== null && `${tr(" · Departs ", " · Sale a las ")}${clock(option.depart_time)} (${leavesIn} min)`}
        {option.arrive_time != null && `${tr(" · Arrives ", " · Llega a las ")}${clock(option.arrive_time)}`}
      </p>
    </button>
  );
}

export default function TripPlanner({ accessible, selectedRoute, options, onSelectRoute, selectionNotice, streetRoute, onStreetRoute, from, to, onFromChange, onToChange, routeColors, isSavedTrip, onToggleTrip, myLocation, statusFor, alertColors }) {
  const nearest = myLocation.nearby[0] ?? null;
  const [comparison, setComparison] = useState(null);
  const [comparisonError, setComparisonError] = useState(false);
  const walking = comparison?.walking;
  const taxi = comparison?.taxi;
  const bike = comparison?.citibike;
  // Fastest live subway option, so the bike row can say when riding beats it.
  const subwayMinutes = Math.min(...(comparison?.subway?.options || []).map((o) => o.total_eta_min));
  const validTrip = from && to && from.id !== to.id;
  const stationAlerts = getStationAlerts(from, to, statusFor, selectedRoute);
  const stationAlertKeys = new Set(stationAlerts.map((alert) => alert.id || `${alert.type}:${alert.text}`));
  // Surface matched alerts along the chosen route as well as alerts at endpoints.
  const journeyAlerts = new Map();
  for (const leg of selectedRoute?.legs || []) {
    for (const alert of leg.alerts || []) {
      const key = alert.id || `${alert.type}:${alert.text}`;
      if (!stationAlertKeys.has(key) && !journeyAlerts.has(key)) journeyAlerts.set(key, { ...alert, route: leg.line });
    }
  }

  useEffect(() => {
    setComparison(null);
    setComparisonError(false);
    if (!from || !to || from.id === to.id) return;
    let active = true;
    compareCommute(from.id, to.id, language())
      .then((data) => { if (active) setComparison(data); })
      .catch(() => { if (active) setComparisonError(true); });
    return () => { active = false; };
  }, [from, to, language()]);

  function routeButton(mode, coordinates) {
    if (!coordinates || coordinates.length < 2) return null;
    const selected = streetRoute?.mode === mode && !streetRoute.customDock;
    return (
      <button type="button" aria-pressed={selected}
        className="shrink-0 rounded-lg border border-gray-300 px-3 py-1.5 font-semibold"
        onClick={() => onStreetRoute(selected ? null : { mode, coordinates })}>
        {selected ? t("Hide") : t("View")} {{ walking: t("walk"), bike: t("ride") }[mode] ?? t("taxi")}
      </button>
    );
  }

  function startFromMyLocation() {
    if (nearest) onFromChange(nearest);
    else myLocation.start();
  }

  function swap() {
    onFromChange(to);
    onToChange(from);
  }

  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <h2 className="mb-3 text-lg font-bold">{t("Plan a trip")}</h2>

      <div className="space-y-2">
        <StationInput accessible={accessible} label={t("From")} station={from} onChange={onFromChange} routeColors={routeColors}>
          <button onClick={startFromMyLocation} title={t("Start from the station nearest me (GPS)")}
            className="rounded-xl border border-gray-300 px-3 py-2 hover:bg-gray-100">
            <LocateFixed size={18} />
          </button>
        </StationInput>
        <StationInput accessible={accessible} label={t("To")} station={to} onChange={onToChange} routeColors={routeColors}>
          <button onClick={swap} title={t("Swap start and destination")}
            className="rounded-xl border border-gray-300 px-3 py-2 hover:bg-gray-100">
            <ArrowUpDown size={18} />
          </button>
        </StationInput>
      </div>

      {stationAlerts.length > 0 && (
        <section aria-label={t("Service alerts at selected stations")} className="mt-3 space-y-2" role="status">
          {stationAlerts.map((alert) => (
            <div key={alert.id || `${alert.type}:${alert.text}`} className="flex gap-2 rounded-xl border border-red-300 p-3 text-sm">
              <AlertCircle size={20} className="mt-0.5 shrink-0 text-red-600" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold text-red-600">{[...alert.stations].join(" / ")} · {[...alert.routes].join(", ")}</p>
                <p className="mt-0.5 text-xs font-semibold">{t(alert.type)}{!alert.exact && tr(" · Station mentioned in alert", " · Estación mencionada en la alerta")}</p>
                <p className="mt-1 leading-6"><AlertText spanish={alert.text_es} text={alert.text || "Service disruption reported."} colors={alertColors} /></p>
              </div>
            </div>
          ))}
        </section>
      )}

      {validTrip && onToggleTrip && (
        <button onClick={() => onToggleTrip(from, to)}
          className="mt-3 flex items-center gap-1.5 rounded-xl border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-100">
          <Sparkle size={14} className={isSavedTrip(from, to) ? "fill-current" : ""} />
          {isSavedTrip(from, to) ? t("Saved trip") : t("Save trip")}
        </button>
      )}

      {myLocation.status === "finding" && !from && <p className="mt-3 text-sm text-gray-500">{t("Finding your location…")}</p>}
      {myLocation.status === "error" && !from && <p className="mt-3 text-sm text-gray-500">{t("Location not available. Type your start station instead.")}</p>}
      {!from && !to && myLocation.status === "off" && <p className="mt-3 text-sm text-gray-500">{t("Tap the GPS button to start from the station nearest you, or tap a station on the map.")}</p>}
      {from && to && from.id === to.id && <p className="mt-3 text-sm text-gray-600">{t("Select a different destination.")}</p>}

      {validTrip && options.length > 0 && (
        <section className="mt-4 space-y-2" aria-label={t("Selectable subway itineraries")}>
          <h3 className="font-bold">{options.length === 1 ? t("Subway route") : `${tr("Subway route options", "Opciones de metro")} (${options.length})`}</h3>
          <p className="text-xs text-gray-500">{options.length === 1 ? t("Best available route from live train predictions.") : t("Choose fewer transfers or an earlier arrival. Select a route to view its map and itinerary.")}</p>
          {selectionNotice && <p role="status" className="text-xs text-gray-600">{t(selectionNotice)}</p>}
          {options.map((option) => <TripOption key={option.id} option={option}
            selected={selectedRoute?.id === option.id} onSelect={onSelectRoute} streetRoute={streetRoute} />)}
        </section>
      )}
      {validTrip && <FastestRoute route={selectedRoute} />}
      {validTrip && journeyAlerts.size > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-semibold">{t("Service alerts for the selected journey")}</summary>
          {[...journeyAlerts.values()].map((alert) => (
            <div key={alert.id || `${alert.type}:${alert.text}`} className="mt-2 flex gap-2">
              <AlertCircle size={16} className="mt-1 shrink-0 text-red-600" />
              <div><b>{alert.route} · {t(alert.type)}</b><p className="leading-6"><AlertText spanish={alert.text_es} text={alert.text} colors={alertColors} /></p></div>
            </div>
          ))}
        </details>
      )}

      {validTrip && <section className="mt-4 border-t border-gray-200 pt-3">
        <h3 className="mb-1 font-bold">{t("Compare")}</h3>
        <BusPlanner from={from} to={to} streetRoute={streetRoute} onStreetRoute={onStreetRoute} />
      </section>}
      {comparison && (
        <section className="mt-4 border-t border-gray-200 pt-3 text-sm">

          <div className="flex items-center gap-2 py-2">
            <Footprints size={16} aria-hidden="true" />
            <div className="flex-1"><b>{t("Walk")}</b><p>{walking?.available
              ? `${tr("About ", "Aprox. ")}${Math.round(walking.total_eta_min)} min · ${walking.distance_miles} mi${tr(" · Free", " · Gratis")}`
              : t("Walking estimate unavailable")}</p></div>
            {routeButton("walking", walking?.coordinates)}
          </div>
          {walking?.estimate_only && <p className="text-xs">{t("Estimated from distance. Walking directions unavailable.")}</p>}
          {streetRoute?.mode === "walking" && (
            walking?.steps?.length ? <ol aria-label={t("Walking directions")} className="mb-2 list-decimal space-y-1 pl-6">
              {walking.steps.map((step, i) => <li key={i}>{step.instruction}
                {step.distance_m > 0 && ` · ${Math.round(step.distance_m)} m`}</li>)}
            </ol> : <p className="text-xs">{t("Turn-by-turn directions unavailable.")}</p>
          )}
          <div className="flex items-center gap-2 border-t border-gray-200 py-2">
            <Bike size={16} aria-hidden="true" />
            <div className="flex-1"><b>Citi Bike</b>
              {bike?.available && bike.total_eta_min < subwayMinutes &&
                <span className="ml-2 rounded bg-green-100 px-1.5 py-0.5 text-xs font-semibold text-green-800">{t("Faster than subway")}</span>}
              {bike?.available && taxi?.available && bike.price_usd < taxi.fare.min_usd &&
                <span className="ml-2 rounded bg-green-100 px-1.5 py-0.5 text-xs font-semibold text-green-800">{t("Cheaper than taxi")}</span>}
              <p>{bike?.available
                ? `${tr("About ", "Aprox. ")}${Math.round(bike.total_eta_min)} min · ${bike.distance_miles} mi · $${bike.price_usd.toFixed(2)}`
                : t(bike?.reason) || t("Citi Bike estimate unavailable")}</p></div>
            {routeButton("bike", bike?.coordinates)}
          </div>
          {streetRoute?.mode === "bike" && !streetRoute.customDock && bike?.available && <p className="text-xs"> {t("Pick up at")} {bike.pickup.name} ({bike.pickup.bikes} {t("bikes,")} {bike.pickup.ebikes} {t("e-bikes,")} {Math.round(bike.walk_to_dock_min)} {t("min walk).")} {t("Dock at")} {bike.dropoff.name} ({bike.dropoff.spaces} {t("spaces,")} {Math.round(bike.walk_from_dock_min)} {t("min walk).")} {bike.estimate_only && tr(" Ride time estimated from distance.", " Tiempo en bici estimado por distancia.")} {t(bike.price_note)}.
          </p>}
          <div className="flex items-center gap-2 border-t border-gray-200 py-2">
            <CarFront size={16} aria-hidden="true" />
            <div className="flex-1"><b>{t("Yellow taxi")}</b><p>{taxi?.available
              ? `${tr("About ", "Aprox. ")}${Math.round(taxi.total_eta_min)} min · $${taxi.fare.min_usd.toFixed(2)}–$${taxi.fare.max_usd.toFixed(2)} est.`
              : t("Taxi estimate unavailable")}</p></div>
            {routeButton("taxi", comparison.driving?.coordinates)}
          </div>
          {streetRoute?.mode === "taxi" && taxi?.available && <p className="text-xs"> {t("Includes")} {taxi.pickup_assumption_min} {t("min for pickup. Your driver may take a different route. Fare excludes tips, tolls, congestion charges and special fares.")} </p>}
        </section>
      )}
      {comparisonError && <p className="mt-3 text-sm text-gray-600">{t("Walking, Citi Bike and taxi estimates unavailable.")}</p>}
    </section>
  );
}
