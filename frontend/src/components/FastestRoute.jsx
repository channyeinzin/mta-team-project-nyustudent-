// The recommended live journey, calculated using actual train stop predictions.
import { Footprints, GitBranch } from "lucide-react";
import RouteBullet from "./RouteBullet.jsx";

const clock = (seconds) => new Date(seconds * 1000).toLocaleTimeString([], {
  hour: "numeric", minute: "2-digit",
});

export default function FastestRoute({ route }) {
  if (route === undefined) return null;
  const rides = route?.legs?.filter((leg) => leg.kind === "ride") || [];

  return (
    <section className="picked mt-4 border-t border-gray-200 pt-3">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <GitBranch size={18} /> Selected subway itinerary
      </h2>

      {route === null ? (
        <p className="mt-2 text-sm text-gray-500">Finding live journey options…</p>
      ) : !route.found ? (
        <p className="mt-2 text-sm text-gray-600">
          {route.unavailable
            ? `Live train data unavailable: ${route.reason || "MTA feed unavailable."}`
            : "No feasible subway itinerary found in the current live train predictions."}
        </p>
      ) : (
        <>
          {route.labels?.length > 0 && <p className="mt-1 text-xs font-semibold text-teal-600">{route.labels.join(" · ")}</p>}
          <p className="mt-1 text-sm text-gray-600">
            About <b>{route.minutes} min</b> ·{" "}
            {route.transfers === 0 ? "no transfers" : `${route.transfers} transfer${route.transfers > 1 ? "s" : ""}`}
          </p>
          {route.depart_time != null && (
            <div className="mt-2 rounded-xl border border-gray-200 p-3 text-sm">
              <p className="font-semibold">Next departure at {clock(route.depart_time)}</p>
              <p className="mt-1 text-xs text-gray-500">
                {Math.max(0, Math.ceil((route.depart_time * 1000 - Date.now()) / 60000))} min until departure
                {route.arrive_time != null && ` · Arrive about ${clock(route.arrive_time)}`}
              </p>
            </div>
          )}
          {rides.length === 0 && <p className="mt-2 text-sm">No train needed between these connected platforms.</p>}
          <ol className="mt-3 space-y-2">
            {route.legs.map((leg, i) => {
              if (leg.kind !== "ride") {
                return (
                  <li key={i} className="ml-11 flex items-center gap-1 text-xs text-gray-500">
                    <Footprints size={12} />
                    {leg.from === leg.to ? `Change platforms at ${leg.to}` : `Walk to ${leg.to}`} · {Math.round(leg.minutes)} min
                  </li>
                );
              }
              const previous = route.legs[i - 1];
              const changeAtSameStation = previous?.kind === "ride" && previous.stops?.at(-1) === leg.stops?.[0];
              const reversal = changeAtSameStation && previous.line === leg.line &&
                previous.direction && leg.direction && previous.direction !== leg.direction;
              return (
                <li key={i}>
                  {changeAtSameStation && (
                    <p className="mb-2 ml-11 text-xs font-medium text-gray-600">
                      {reversal ? `Change to the opposite-direction ${leg.line} train at ${leg.from}` : `Change trains at ${leg.from}`}
                    </p>
                  )}
                  <div className="flex items-center gap-3">
                    <RouteBullet route={leg.line} color={leg.color} textColor={leg.text_color} />
                    <div className="min-w-0 text-sm">
                      <p className="font-medium">{leg.from} → {leg.to}</p>
                      <p className="text-xs text-gray-500">
                        {[leg.direction, leg.toward ? `toward ${leg.toward}` : null].filter(Boolean).join(" · ")}
                      </p>
                      <p className="text-xs text-gray-500">
                        {leg.depart_time != null && leg.arrive_time != null && `${clock(leg.depart_time)} – ${clock(leg.arrive_time)} · `}
                        {leg.stop_count} stop{leg.stop_count !== 1 ? "s" : ""} · {Math.round(leg.minutes)} min
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
          {rides.length > 0 && (
            <p className="mt-2 text-xs text-gray-500">Based on live MTA predictions, including waiting and feasible transfer times. Times may change.</p>
          )}
        </>
      )}
    </section>
  );
}
