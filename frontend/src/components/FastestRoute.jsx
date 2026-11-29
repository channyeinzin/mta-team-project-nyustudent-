// The fastest route between From and To, found with Dijkstra's algorithm on a graph
// of the live trains (backend/dijkstra.py). It's also drawn on the map.

import { Footprints, GitBranch } from "lucide-react";
import RouteBullet from "./RouteBullet.jsx";

export default function FastestRoute({ route }) {
  if (route === null) {
    return (
      <section className="mt-4 border-t border-gray-200 pt-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <GitBranch size={18} /> Subway
        </h2>
        <p className="mt-2 text-sm text-gray-500">Finding the fastest route…</p>
      </section>
    );
  }

  return (
    <section className="picked mt-4 border-t border-gray-200 pt-3">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <GitBranch size={18} /> Subway
      </h2>

      {!route.found ? (
        <p className="mt-2 text-sm text-gray-600">
          No subway itinerary found for these stations right now.
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-gray-600">
            About <b>{route.minutes} min</b> ·{" "}
            {route.transfers === 0 ? "no transfers" : `${route.transfers} transfer${route.transfers > 1 ? "s" : ""}`}
          </p>

          <ol className="mt-3 space-y-2">
            {route.legs.map((leg, i) =>
              leg.kind === "ride" ? (
                <li key={i} className="flex items-center gap-3">
                  <RouteBullet route={leg.line} color={leg.color} textColor={leg.text_color} />
                  <div className="min-w-0 text-sm">
                    <p className="truncate">
                      {leg.from} → {leg.to}
                    </p>
                    <p className="text-xs text-gray-500">
                      {leg.stop_count} stop{leg.stop_count > 1 ? "s" : ""} · {Math.round(leg.minutes)} min
                    </p>
                  </div>
                </li>
              ) : (
                <li key={i} className="ml-11 flex items-center gap-1 text-xs text-gray-500">
                  <Footprints size={12} />
                  {leg.from === leg.to ? `Change platforms at ${leg.to}` : `Walk to ${leg.to}`} · {Math.round(leg.minutes)} min
                </li>
              )
            )}
          </ol>

          <p className="mt-2 text-xs text-gray-500">Includes an estimated 3-minute wait per boarding.
          </p>
        </>
      )}
    </section>
  );
}
