import { useEffect, useState } from "react";
import { useLanguage } from "../i18n.js";
import { translateAlert } from "../api.js";
import RouteBullet from "./RouteBullet.jsx";

// Shared cache: the same notice may occur in arrivals, the dashboard and a trip.
const cache = new Map();
const pending = new Map();
const failedUntil = new Map();
let queue = Promise.resolve();
function lookup(text) {
  if (cache.has(text)) return Promise.resolve(cache.get(text));
  if (pending.has(text)) return pending.get(text);
  if ((failedUntil.get(text) || 0) > Date.now()) return Promise.resolve(null);
  const job = queue.then(() => translateAlert(text)).then(data => {
    if (!data.available || !data.text) throw new Error("Unavailable");
    if (cache.size >= 512) cache.delete(cache.keys().next().value);
    cache.set(text, data.text);
    failedUntil.delete(text);
    return data.text;
  }).catch(() => {
    if (failedUntil.size >= 512) failedUntil.delete(failedUntil.keys().next().value);
    failedUntil.set(text, Date.now() + 60000);
    return null;
  }).finally(() => pending.delete(text));
  pending.set(text, job);
  queue = job.catch(() => {});
  return job;
}

function renderNotice(text, colors) {
  if (!colors) return text;
  return text.split(/\[(\w+)\]/).map((part, i) => i % 2 === 1
    ? <RouteBullet key={i} route={part} size="sm" {...colors[part]} />
    : <span key={i}>{part}</span>);
}

export default function TranslatedAlert({ text, spanish, colors }) {
  const locale = useLanguage();
  const source = typeof text === "string" ? text : "";
  const official = typeof spanish === "string" ? spanish.trim() : "";
  const key = source.trim();
  const [snapshot, setSnapshot] = useState(null);
  const [originalKey, setOriginalKey] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (locale !== "es" || official || !key) return;
    let active = true;
    lookup(key).then(value => { if (active) setSnapshot({ key, value }); });
    return () => { active = false; };
  }, [locale, official, key, attempt]);
  useEffect(() => { if (locale !== "es") setOriginalKey(null); }, [locale]);
  if (!key && !official) return null;
  if (locale !== "es") return renderNotice(source, colors);
  if (official) return renderNotice(official, colors);
  const current = snapshot?.key === key ? snapshot : null;
  const translated = cache.get(key) || current?.value;
  const original = originalKey === key;
  return <span>
    {renderNotice(translated && !original ? translated : source, colors)}
    {translated ? <span className="ml-1 text-[11px] font-normal text-gray-500">
      ({original ? "Original en inglés" : "Traducción automática"}){" "}
      <button type="button" className="underline" onClick={() => setOriginalKey(original ? null : key)}>{original ? "Ver traducción" : "Ver original"}</button>
    </span> : <span className="ml-1 text-[11px] font-normal text-gray-500">
      {current ? "(Traducción no disponible; original en inglés)" : "(Traduciendo…)"}
      {current && <button type="button" className="ml-1 underline" onClick={() => { if ((failedUntil.get(key) || 0) <= Date.now()) { setSnapshot(null); setAttempt(n => n+1); } }}>Reintentar</button>}
    </span>}
  </span>;
}
