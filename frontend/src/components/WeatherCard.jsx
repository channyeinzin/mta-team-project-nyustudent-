import { t, tr } from "../i18n.js";
// FR-06: current conditions where you are travelling, plus the MTA-independent
// cautions the backend derives from them (slippery platforms, reduced visibility).
// The backend never turns weather into a numeric delay, so neither do we.

import { useEffect, useRef, useState, useId } from "react";
import { CloudSun, ChevronDown } from "lucide-react";
import { getWeather } from "../api.js";

// Union Sq: a sensible default before you pick a station.
const DEFAULT_PLACE = { name: "Midtown Manhattan", lat: 40.7348, lon: -73.9907 };

// Open-Meteo WMO codes -> an emoji, so the card reads at a glance.
function icon(code) {
  if (code === 0) return "☀️";
  if (code <= 2) return "🌤️";
  if (code === 3) return "☁️";
  if (code === 45 || code === 48) return "🌫️";
  if (code >= 51 && code <= 57) return "🌦️";
  if (code >= 61 && code <= 67) return "🌧️";
  if (code >= 71 && code <= 77) return "🌨️";
  if (code >= 80 && code <= 82) return "🌧️";
  if (code >= 85 && code <= 86) return "❄️";
  if (code >= 95) return "⛈️";
  return "🌡️";
}

const toF = (c) => Math.round((c * 9) / 5 + 32);

// 873 -> "15 min ago"
function ago(seconds) {
  if (seconds === null || seconds === undefined) return t("time unknown");
  if (seconds < 90) return t("just now");
  return `${Math.round(seconds / 60)}${tr(" min ago", " min atrás")}`;
}

// `bare`: leave out the box and title, when another section (App.jsx) already has them.
function useWeather(station) {
  const [snapshot, setSnapshot] = useState(null);

  const place = station && Number.isFinite(station.lat) && Number.isFinite(station.lon) ? { name: station.name, lat: station.lat, lon: station.lon } : DEFAULT_PLACE;
  const key = `${place.lat},${place.lon}`;

  // Refresh when you pick a different station, and every 10 minutes.
  useEffect(() => {
    let active = true;

    function load() {
      getWeather(place.lat, place.lon)
        .then((result) => {
          if (!active) return;
          setSnapshot({ key, data: result, error: "" });
        })
        .catch((err) => active && setSnapshot({ key, data: null, error: err.message }));
    }

    load();
    const timer = setInterval(load, 600000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [place.lat, place.lon]);
  const current = snapshot?.key === key ? snapshot : null;
  return { place, data: current?.data || null, error: current?.error || "" };
}

export default function WeatherCard({ station, bare = false }) {
  const weather = useWeather(station);
  return <WeatherDetails {...weather} bare={bare} />;
}

export function HeaderWeather({ station }) {
  const weather = useWeather(station);
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const button = useRef(null);
  const panelId = useId();
  const w = !weather.error && weather.data?.available ? weather.data.weather : null;
  useEffect(() => {
    if (!open) return;
    function outside(e) { if (!box.current?.contains(e.target)) setOpen(false); }
    function escape(e) { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  return <div ref={box} className="relative shrink-0">
    <button ref={button} type="button" onClick={() => setOpen(v => !v)} aria-label={tr("Weather conditions", "Condiciones meteorológicas")} aria-expanded={open} aria-controls={panelId}
      title={w ? `${t(w.condition)} · ${weather.place.name}` : t("Weather")}
      className="flex items-center gap-1.5 rounded-xl border border-gray-300 px-2 py-1.5 text-sm hover:bg-gray-100 sm:px-3">
      {w ? <span className="text-lg leading-none" aria-hidden="true">{icon(w.weather_code)}</span> : <CloudSun size={18} aria-hidden="true" />}
      <span className="whitespace-nowrap font-semibold">{w ? `${toF(w.temperature_c)}°F` : "—"}</span>
      <ChevronDown size={13} aria-hidden="true" className={`hidden sm:block ${open ? "rotate-180" : ""}`} />
    </button>
    {open && <div id={panelId} className="fixed left-4 right-4 top-16 z-[1000] rounded-2xl border border-gray-200 bg-white p-4 shadow-xl sm:absolute sm:top-full sm:left-auto sm:right-0 sm:mt-2 sm:w-80" role="region" aria-label={t("Weather")}>
      <div className="mb-2 flex items-center justify-between gap-2"><h2 className="font-bold">{t("Weather")}</h2><button type="button" onClick={() => { setOpen(false); button.current?.focus(); }} className="text-xs text-gray-600">{tr("Close", "Cerrar")}</button></div>
      <WeatherDetails {...weather} bare />
    </div>}
  </div>;
}

function WeatherDetails({ place, data, error, bare }) {
  if (error) {
    return (
      <section className={bare ? "" : "rounded-2xl bg-white p-4 shadow-sm"}>
        {!bare && <h2 className="mb-1 text-lg font-bold">{t("🌤️ Conditions")}</h2>}
        <p className="text-sm text-gray-500">{t(error)}</p>
      </section>
    );
  }

  if (!data) {
    return (
      <section className={bare ? "" : "rounded-2xl bg-white p-4 shadow-sm"}>
        {!bare && <h2 className="mb-1 text-lg font-bold">{t("🌤️ Conditions")}</h2>}
        <p className="text-sm text-gray-500">{t("Checking the weather…")}</p>
      </section>
    );
  }

  // The provider was unreachable or its data was stale: say so plainly.
  if (!data.available) {
    return (
      <section className={bare ? "" : "rounded-2xl bg-white p-4 shadow-sm"}>
        {!bare && <h2 className="mb-1 text-lg font-bold">{t("🌤️ Conditions")}</h2>}
        <p className="text-sm text-gray-500">{data.reason || t("Weather is unavailable right now.")}</p>
      </section>
    );
  }

  const w = data.weather;

  return (
    <section className={bare ? "" : "rounded-2xl bg-white p-4 shadow-sm"}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          {!bare && <h2 className="text-lg font-bold">{t("🌤️ Conditions")}</h2>}
          <p className="truncate text-xs text-gray-500">{t("near")} {place.name}</p>
        </div>
        <p className="text-xs whitespace-nowrap text-gray-400">{ago(data.source_age_seconds)}</p>
      </div>

      <div className="flex items-center gap-4">
        <span className="text-5xl leading-none">{icon(w.weather_code)}</span>
        <div className="min-w-0">
          <p className="text-3xl font-bold">
            {toF(w.temperature_c)}°F
            <span className="ml-2 text-base font-normal text-gray-500">
              {Math.round(w.temperature_c)}°C
            </span>
          </p>
          <p className="truncate text-sm text-gray-600">{t(w.condition)}</p>
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-gray-100 pt-3 text-center">
        <div>
          <dt className="text-xs text-gray-500">{t("Wind")}</dt>
          <dd className="text-sm font-semibold">{Math.round(w.wind_speed_kmh)} km/h</dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500">{t("Rain")}</dt>
          <dd className="text-sm font-semibold">{w.rain_mm} mm</dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500">{t("Snow")}</dt>
          <dd className="text-sm font-semibold">{w.snowfall_cm} cm</dd>
        </div>
      </dl>

      {data.cautions.length > 0 && (
        <ul className="mt-3 space-y-2">
          {data.cautions.map((caution) => (
            <li
              key={t(caution)}
              className="flex gap-2 rounded-xl bg-amber-50 p-2 text-xs text-amber-900"
            >
              <span aria-hidden="true">⚠️</span>
              <span>{t(caution)}</span>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-3 text-[11px] text-gray-400">{t("Source:")} {data.source}</p>
    </section>
  );
}
