// Person 4: trip planner — pick a start and a destination (or use the locate button for the
// station nearest you) and see the next trains that get you there.

import { useEffect, useState } from "react";
import { compareCommute, planTrip } from "../api.js";
import { ArrowUpDown, Footprints, LocateFixed, Sparkle } from "lucide-react";
import RouteBullet from "./RouteBullet.jsx";
import LineStatus from "./LineStatus.jsx";
import StationInput from "./StationInput.jsx";

// "1792875280" (Unix seconds) -> "5:42 PM"
const clock = (seconds) =>
  new Date(seconds * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// One way to get there: one train, or two trains with a transfer.
function TripOption({ option, from, to, statusFor, alertColors }) {
  const firstLeg = option.legs[0];
  const lastLeg = option.legs[option.legs.length - 1];

  const leavesIn = Math.max(0, Math.round((option.depart_time * 1000 - Date.now()) / 60000));

  return (
    <div className="rounded-xl border border-gray-200 p-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <p className="font-semibold">
          Arrive {clock(option.arrive_time)}
          <span className="ml-2 text-sm font-normal text-gray-500">
            {option.minutes} min · {option.transfers === 0 ? "direct" : "1 transfer"}
          </span>
        </p>
        <p className="text-sm whitespace-nowrap text-gray-600">{leavesIn === 0 ? "Leaves now" : `Leaves in ${leavesIn} min`}</p>
      </div>

      <ol className="space-y-2">
        {/* Boarding at a connected station, e.g. you picked Port Authority but board at Times Sq */}
        {firstLeg.from !== from && <li className="ml-11 flex items-center gap-1 text-xs text-gray-500"><Footprints size={12} /> Walk to {firstLeg.from}</li>}

        {option.legs.map((leg, i) => (
          <li key={i}>
            {/* Changing trains at a connected station, e.g. 6 Av (L) -> 14 St (1/2/3) */}
            {i > 0 && option.legs[i - 1].to !== leg.from && (
              <p className="mb-2 ml-11 flex items-center gap-1 text-xs text-gray-500"><Footprints size={12} /> Walk to {leg.from}</p>
            )}
            <div className="flex items-center gap-3">
              <RouteBullet route={leg.route} color={leg.color} textColor={leg.text_color} />
              <div className="min-w-0 text-sm">
                <p className="truncate">
                  {leg.from} → {leg.to}
                </p>
                <p className="text-xs text-gray-500">
                  {clock(leg.depart_time)} – {clock(leg.arrive_time)} · toward {leg.toward}
                </p>
                <LineStatus line={statusFor(leg.route)} alertColors={alertColors} />
              </div>
            </div>
          </li>
        ))}

        {lastLeg.to !== to && <li className="ml-11 flex items-center gap-1 text-xs text-gray-500"><Footprints size={12} /> Walk to {to}</li>}
      </ol>
    </div>
  );
}

// The page's main box: From and To. App.jsx owns the two stations, so it can also
// show the From station's trains and highlight it on the map.
export default function TripPlanner({ streetRoute, onStreetRoute, from, to, onFromChange, onToChange, routeColors, isSavedTrip, onToggleTrip, myLocation, statusFor, alertColors }) {
  const nearest = myLocation.nearby[0] ?? null; // the station closest to you (when location is on)
  const [result, setResult] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [comparisonError, setComparisonError] = useState(false);
  const walking = comparison?.walking;
  const taxi = comparison?.taxi;
  const [message, setMessage] = useState("");

  // Once both stations are picked, find trips — and refresh every 30 seconds.
  useEffect(() => {
    setResult(null);
    if (!from || !to) return;

    function load() {
      planTrip(from.id, to.id)
        .then((data) => {
          setResult(data);
          setMessage("");
        })
        .catch((err) => setMessage(err.message));
    }
    setMessage("Finding trips…");
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [from, to]);

  // Walking and taxi estimates share one request per station pair.
  useEffect(() => {
    setComparison(null);
    setComparisonError(false);
    if (!from || !to || from.id === to.id) return;
    let active = true;
    compareCommute(from.id, to.id)
      .then((data) => { if (active) setComparison(data); })
      .catch(() => { if (active) setComparisonError(true); });
    return () => {
      active = false;
    };
  }, [from, to]);

  function routeButton(mode, coordinates) {
    if (!coordinates || coordinates.length < 2) return null;
    const selected = streetRoute?.mode === mode;
    return (
      <button type="button" aria-pressed={selected}
        className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 font-semibold"
        onClick={() => onStreetRoute(selected ? null : { mode, coordinates })}>
        {selected ? "Hide" : "Show"} {mode} route
      </button>
    );
  }

  // GPS button: start from the station closest to you (turns location on if needed;
  // App.jsx fills From in once the closest station is found).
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
      <h2 className="mb-3 text-lg font-bold">Plan a trip</h2>

      <div className="space-y-2">
        <StationInput label="From" station={from} onChange={onFromChange} routeColors={routeColors}>
          <button
            onClick={startFromMyLocation}
            title="Start from the station nearest me (GPS)"
            className="rounded-xl border border-gray-300 px-3 py-2 hover:bg-gray-100"
          >
            <LocateFixed size={18} />
          </button>
        </StationInput>
        <StationInput label="To" station={to} onChange={onToChange} routeColors={routeColors}>
          <button
            onClick={swap}
            title="Swap start and destination"
            className="rounded-xl border border-gray-300 px-3 py-2 hover:bg-gray-100"
          >
            <ArrowUpDown size={18} />
          </button>
        </StationInput>
      </div>

      {/* Save this start + destination to use again later, e.g. tomorrow's commute. */}
      {from && to && onToggleTrip && (
        <button
          onClick={() => onToggleTrip(from, to)}
          className="mt-3 flex items-center gap-1.5 rounded-xl border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-100"
        >
          {isSavedTrip(from, to) ? (
            <>
              <Sparkle size={14} className="fill-current" /> Saved trip
            </>
          ) : (
            <>
              <Sparkle size={14} /> Save trip
            </>
          )}
        </button>
      )}

      {myLocation.status === "finding" && !from && <p className="mt-3 text-sm text-gray-500">Finding your location…</p>}
      {myLocation.status === "error" && !from && (
        <p className="mt-3 text-sm text-gray-500">Location not available. Type your start station instead.</p>
      )}
      {!from && !to && myLocation.status === "off" && (
        <p className="mt-3 text-sm text-gray-500">Tap the GPS button to start from the station nearest you, or tap a station on the map.</p>
      )}
      {message && <p className="mt-3 text-sm text-gray-500">{message}</p>}

      {result && (
        <div className="mt-4 space-y-2">
          {result.walk && (
            <p className="flex items-center gap-1.5 text-sm text-gray-600">
              <Footprints size={14} /> These stations are connected — just walk, no train needed.
            </p>
          )}
          {!result.walk && result.options.length === 0 && (
            <p className="text-sm text-gray-600">
              No trips found with at most one transfer right now. Try a nearby station.
            </p>
          )}
          {result.options.map((option, i) => (
            <TripOption
              key={i}
              option={option}
              from={result.from.name}
              to={result.to.name}
              statusFor={statusFor}
              alertColors={alertColors}
            />
          ))}
        </div>
      )}

      {walking?.available && (
        <div className="mt-3 rounded-xl bg-gray-50 px-3 py-2 text-sm text-gray-600">
          <p className="font-semibold">Walking</p>
          <p>{walking.distance_miles} mi · about {Math.round(walking.total_eta_min)} min · Free</p>
          {walking.estimate_only && <p className="text-xs">Estimated from distance. Walking directions unavailable.</p>}
          {routeButton("walking", walking.coordinates)}
          {walking.steps?.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer font-semibold">Walking directions</summary>
              <ol className="mt-2 list-decimal space-y-1 pl-5">
                {walking.steps.map((step, index) => (
                  <li key={index}>{step.instruction}
                    {step.distance_m > 0 && <span> · {Math.round(step.distance_m)} m</span>}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
      )}
      {taxi && (
        <div className="mt-3 rounded-xl bg-gray-50 px-3 py-2 text-sm text-gray-600">
          <p className="font-semibold">Yellow taxi</p>
          {taxi.available ? (
            <>
              <p>About {Math.round(taxi.total_eta_min)} min, including an assumed {taxi.pickup_assumption_min} min for pickup.</p>
              <p>Estimated meter fare: ${taxi.fare.min_usd.toFixed(2)}–${taxi.fare.max_usd.toFixed(2)}</p>
              {routeButton("taxi", comparison.driving?.coordinates)}
              {comparison.driving?.coordinates?.length > 1 && (
                <p className="text-xs">Estimated route. Your driver may take a different route.</p>
              )}
              <p className="text-xs">Excludes tips, tolls, congestion charges and special fares.</p>
            </>
          ) : (
            <p>Taxi estimate unavailable. {taxi.reason}</p>
          )}
        </div>
      )}
      {comparisonError && <p className="mt-3 text-sm text-gray-600">Walking and taxi estimates unavailable.</p>}
    </section>
  );
}
