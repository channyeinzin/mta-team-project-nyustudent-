import { useEffect, useState } from "react";
import { planStreetTrip } from "./api.js";

const cache = new Map();
export const placeKey = (from, to) => {
  if (!from || !to || ![from.lat, from.lon, to.lat, to.lon].every(Number.isFinite)) return "";
  if (from.lat === to.lat && from.lon === to.lon) return "";
  return JSON.stringify([from.lat, from.lon, to.lat, to.lon]);
};
function load(mode, from, to, force) {
  const key = `${mode}:${placeKey(from, to)}`;
  const old = cache.get(key);
  if (old && (!old.finished || (!force && Date.now() - old.finished < (mode === "bus" ? 30000 : 60000)))) return old.promise;
  const entry = {};
  entry.promise = planStreetTrip(mode, from, to).then(data => {
    entry.finished = Date.now();
    const primary = mode === "bus" ? data.route : data;
    const options = data.options || (primary && (mode === "bus" || primary.available) ? [{ id: "best", label: "Recommended", ...primary }] : []);
    return { options, reason: data.reason };
  }).catch(err => { if (cache.get(key) === entry) cache.delete(key); throw err; });
  cache.set(key, entry);
  if (cache.size > 40) for (const [k, v] of cache) { if (v.finished && k !== key) { cache.delete(k); break; } }
  return entry.promise;
}
export default function useStreetOptions(mode, from, to, retry = 0) {
  const key = placeKey(from, to);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!key) { setResult(null); return; }
    let active = true;
    setResult(null);
    load(mode, from, to, retry > 0).then(data => { if (active) setResult({ ...data, key, mode }); })
      .catch(err => { if (active) setResult({ key, mode, error: err.message, options: [] }); });
    return () => { active = false; };
  }, [key, mode, retry]);
  return key && result?.key === key && result.mode === mode ? result : null;
}
