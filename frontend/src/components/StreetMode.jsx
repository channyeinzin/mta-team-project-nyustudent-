import { matchingBusAlerts } from "../busAlertFilter.js";
import { useEffect, useState, useRef } from "react";
import { Activity, ArrowUpDown, CarFront, LocateFixed, Sparkle, X } from "lucide-react";
import { getBusStops, getBusVehicles, getBikeDocks, searchPlaces, getBusLines, getBusLine, getBusStatus, getTaxiEstimate } from "../api.js";
import { t, tr, language } from "../i18n.js";
import Collapsible from "./Collapsible.jsx";
import BusAlert from "./BusAlert.jsx";
import RouteCard from "./RouteCard.jsx";
import StreetMap from "./StreetMap.jsx";
import { busBadge } from "../busColors.js";
import ModeComparisons from "./ModeComparisons.jsx";
import useStreetOptions, { placeKey } from "../useStreetOptions.js";

const btn = "rounded-xl border border-gray-300 px-3 py-2 text-sm hover:bg-gray-100";
const clock = s => new Date(s * 1000).toLocaleTimeString(language(), { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
const samePlace = (a, b) => a && b && a.lat === b.lat && a.lon === b.lon;
const loadSaved = key => { try { const v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v : []; } catch { return []; } };

function PlaceInput({ label, value, onChange, focus, children }) {
  const [query, setQuery] = useState(value?.name || ""), [results, setResults] = useState([]);
  const [error, setError] = useState(false), [open, setOpen] = useState(false);
  const editingSelection = useRef(false);
  useEffect(() => {
    if (!value && editingSelection.current) { editingSelection.current = false; return; }
    setQuery(value?.name || ""); setResults([]); setOpen(false);
  }, [value]);
  useEffect(() => {
    if (!open || query.trim().length < 3 || query === value?.name) { setResults([]); setError(false); return; }
    let active = true;
    const timer = setTimeout(() => {
      searchPlaces(query, focus).then(data => { if (active) { setResults(data.places); setError(false); } })
        .catch(() => { if (active) { setResults([]); setError(true); } });
    }, 350);
    return () => { active = false; clearTimeout(timer); };
  }, [query, open, value, focus?.lat, focus?.lon]);
  function choose(p) { onChange(p); setQuery(p.name); setOpen(false); }
  return <div className="flex items-start gap-2">
    <label className="w-10 shrink-0 pt-2 text-sm font-semibold text-gray-600">{label}</label>
    <div className="relative min-w-0 flex-1">
      <input aria-label={label} value={query} placeholder={tr("Street, station or place", "Calle, estación o lugar")} autoComplete="off"
        className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm"
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onChange={e => { if (value) { editingSelection.current = true; onChange(null); } setQuery(e.target.value); setOpen(true); }}
        onKeyDown={e => { if (e.key === "Enter" && results.length === 1) { e.preventDefault(); choose(results[0]); } if (e.key === "Escape") setOpen(false); }} />
      {open && (results.length > 0 || error || query.trim().length >= 3 && query !== value?.name) && <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-gray-200 bg-white shadow-lg">
        {error ? <p className="p-3 text-sm text-gray-600">{tr("Address search unavailable", "Búsqueda no disponible")}</p> : !results.length ? <p className="p-3 text-xs text-gray-600">{tr("Try a station, street and borough, intersection or map point.", "Prueba una estación, calle y distrito, cruce o punto en el mapa.")}</p> : results.map((p, i) => <button key={`${p.id}-${i}`} type="button" onMouseDown={e => e.preventDefault()} onClick={() => choose(p)} className="block w-full border-b border-gray-200 px-3 py-2 text-left text-sm hover:bg-gray-100">{p.label || p.name}</button>)}
      </div>}
    </div>{children}
  </div>;
}

function StreetItinerary({ isBus, route }) {
  const mins = n => Math.round(n || 0);
  if (!isBus) return <section className="space-y-2 text-sm">
    <h4 className="font-bold">{tr("Ride itinerary", "Itinerario en bicicleta")}</h4>
    <div className="rounded-xl bg-gray-100 px-3 py-2"><span className="text-xs text-gray-500">{tr("Pickup", "Recogida")}</span><p className="font-semibold">{route.pickup.name}</p><p className="text-xs text-gray-600">{route.pickup.bikes} {tr("bikes available", "bicis disponibles")} · {mins(route.walk_to_dock_min)} min {tr("walk", "a pie")}</p></div>
    <div className="rounded-xl bg-gray-100 px-3 py-2"><span className="text-xs text-gray-500">{tr("Drop-off", "Devolución")}</span><p className="font-semibold">{route.dropoff.name}</p><p className="text-xs text-gray-600">{route.dropoff.spaces} {tr("spaces available", "espacios disponibles")} · {mins(route.walk_from_dock_min)} min {tr("walk", "a pie")}</p></div>
    <p className="text-xs text-gray-600">{route.estimate_only ? tr("Cycling path and duration estimated from distance.", "Trayecto y duración estimados por distancia.") : tr("Estimated cycling time; dock availability may change.", "Tiempo estimado; la disponibilidad puede cambiar.")}</p>
  </section>;
  return <section className="space-y-2 text-sm">
    <h4 className="font-bold">{tr("Bus itinerary", "Itinerario de autobús")}</h4>
    {route.origin_walk_sec > 0 && <p className="text-xs text-gray-600">{tr("Walk to", "Camina hasta")} {route.legs[0].stops[0].name} · {mins(route.origin_walk_sec / 60)} min</p>}
    <ol className="space-y-2">
      {route.legs.map((l,i) => <li key={i} className="flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0 rounded-md px-1.5 py-1 text-xs font-bold" style={busBadge(l.line)}>{l.line}</span>
        <div className="min-w-0">
          <p className="text-sm font-medium">{l.stops[0].name} → {l.stops.at(-1).name}</p>
          {l.headsign && <p title={l.headsign} className="text-xs text-gray-500">{tr("Toward", "Hacia")} {l.headsign.split(/\s+via\s+/i)[0]}</p>}
          <p className="text-xs text-gray-500">{clock(l.depart)} – {clock(l.arrive)} · {mins((l.arrive - l.depart) / 60)} min</p>
          {i < route.legs.length - 1 && <p className="mt-1 text-xs font-medium text-gray-600">{tr("Transfer to", "Cambia a")} {route.legs[i+1].line}{l.stops.at(-1).id !== route.legs[i+1].stops[0].id && ` · ${tr("Walk to", "Camina hasta")} ${route.legs[i+1].stops[0].name}`}</p>}
        </div>
      </li>)}
    </ol>
    {route.destination_walk_sec > 0 && <p className="text-xs text-gray-600">{tr("Walk to destination", "Camina al destino")} · {mins(route.destination_walk_sec / 60)} min</p>}
    <p className="text-xs text-gray-500">{tr("Scheduled times include waiting and walking; not live arrival predictions.", "Los horarios incluyen espera y caminata; no son predicciones en vivo.")}</p>
  </section>;
}

export default function StreetMode({ mode, location, theme, user, from, to, setFrom, setTo, onMode }) {
  const isBus = mode === "bus";
  const [stops, setStops] = useState([]), [vehicles, setVehicles] = useState([]), [feed, setFeed] = useState(null);
  const [stopError, setStopError] = useState(false), [lines, setLines] = useState([]);
  const [line, setLine] = useState(null), [lineData, setLineData] = useState(null), [lineError, setLineError] = useState(false);
  const [selected, setSelected] = useState(null), [taxi, setTaxi] = useState(null), [showTaxi, setShowTaxi] = useState(false);
  const [alerts, setAlerts] = useState(null), [retry, setRetry] = useState(0);
  const [gpsPending, setGpsPending] = useState(false);
  const [inputVersion, setInputVersion] = useState(0);
  const [saved, setSaved] = useState([]);
  const saveKey = `street-trips:${mode}:${user?.uid || "guest"}`;
  useEffect(() => setSaved(loadSaved(saveKey)), [saveKey]);
  function store(trips) { setSaved(trips); try { localStorage.setItem(saveKey, JSON.stringify(trips)); } catch {} }
  const tripKey = placeKey(from, to);
  const valid = Boolean(tripKey);
  const current = useStreetOptions(mode, from, to, retry);
  const options = current?.options || [];
  const route = options.find(o => selected?.key === tripKey && selected.id === o.id) || options[0] || null;
  const taxiCurrent = taxi?.key === tripKey ? taxi.data : null;

  useEffect(() => {
    let active = true;
    const load = async () => {
      try { const d = await (isBus ? getBusStops() : getBikeDocks()); if (active) { setStops(isBus ? d.stops : d.docks); setStopError(false); } }
      catch { if (active) setStopError(true); }
    };
    load(); const timer = !isBus ? setInterval(load, 60000) : null;
    if (isBus) getBusLines().then(d => { if (active) setLines(d.lines); }).catch(() => {});
    return () => { active = false; if (timer) clearInterval(timer); };
  }, [isBus, retry]);
  useEffect(() => {
    if (!isBus) return;
    let active = true;
    let loadingVehicles = false;
    const load = async () => {
      if (loadingVehicles) return;
      loadingVehicles = true;
      try { const d = await getBusVehicles(); if (active) { setVehicles(d.vehicles || []); setFeed(d); } }
      catch { if (active) { setVehicles([]); setFeed({ available: false, reason: "feed" }); } }
      finally { loadingVehicles = false; }
    };
    const status = () => getBusStatus().then(d => { if (active) setAlerts(d); }).catch(() => { if (active) setAlerts({ available: false, alerts: [] }); });
    load(); status(); const timer = setInterval(load, 15000), statusTimer = setInterval(status, 60000);
    return () => { active = false; clearInterval(timer); clearInterval(statusTimer); };
  }, [isBus, retry]);
  useEffect(() => {
    setLineData(null); setLineError(false);
    if (!isBus || !line) return;
    let active = true;
    getBusLine(line).then(d => { if (active) setLineData(d); }).catch(() => { if (active) setLineError(true); });
    return () => { active = false; };
  }, [line, isBus]);
  useEffect(() => {
    if (!valid) return;
    let active = true;
    setSelected(null); setTaxi(null); setShowTaxi(false);
    getTaxiEstimate(from, to).then(data => { if (active) setTaxi({ key: tripKey, data }); })
      .catch(() => { if (active) setTaxi({ key: tripKey, data: null }); });
    return () => { active = false; };
  }, [tripKey, mode, retry]);
  function select(which, value) {
    if (samePlace(which === "from" ? from : to, value)) return;
    setSelected(null); setTaxi(null); setShowTaxi(false); setLine(null);
    if (which === "from") setFrom(value); else setTo(value);
  }
  function pick(p) { select(from ? "to" : "from", p); }
  function useLocation(p) { select("from", { id: "gps", name: tr("My location", "Mi ubicación"), lat: p.lat, lon: p.lon }); }
  function gps() {
    if (location.position) useLocation(location.position);
    else { setGpsPending(true); if (location.status !== "finding") location.start(); }
  }
  useEffect(() => {
    if (gpsPending && location.position) { useLocation(location.position); setGpsPending(false); }
    else if (gpsPending && location.status === "error") setGpsPending(false);
  }, [gpsPending, location.position, location.status]);
  function clear() { setInputVersion(n => n + 1); setFrom(null); setTo(null); setSelected(null); setTaxi(null); setShowTaxi(false); setLine(null); }
  function chooseLine(next) { setShowTaxi(false); setLine(next); }
  function swap() { setFrom(to); setTo(from); setSelected(null); setTaxi(null); setShowTaxi(false); setLine(null); }
  function openTrip(trip) { clear(); setFrom(trip.from); setTo(trip.to); }
  const isSaved = valid && saved.some(s => samePlace(s.from, from) && samePlace(s.to, to));
  function toggleSave() { if (valid) store(isSaved ? saved.filter(s => !(samePlace(s.from, from) && samePlace(s.to, to))) : [...saved, { from, to }]); }
  const relevantAlerts = matchingBusAlerts(alerts?.alerts, route, line);
  const nearest = location.position || from || to;
  const statusText = !feed ? tr("Loading live positions…", "Cargando posiciones…") : feed.available ? tr("Live bus positions active", "Posiciones de autobús activas") : feed.reason === "key" ? tr("Live bus positions not configured", "Posiciones de autobús no configuradas") : feed.reason === "no_fresh_positions" ? tr("No recent bus positions received", "No se recibieron posiciones recientes") : tr("Live bus positions unavailable", "Posiciones de autobús no disponibles");
  const mins = n => Math.round(n || 0);

  return <main className="mx-auto grid w-full max-w-screen-2xl gap-4 p-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_420px] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
    <div className="h-[70vh] min-h-[420px] min-w-0 lg:h-full lg:min-h-0">
      <StreetMap mode={mode} stops={stops} vehicles={vehicles} lines={lines} line={line} lineData={lineData} onLine={chooseLine} failedTrip={Boolean(isBus && !line && current && !current.error && !route)} from={from} to={to} route={line ? null : route} journey={route} taxi={taxiCurrent} showTaxi={showTaxi} onPick={pick} location={location} theme={theme} />
    </div>
    <div className="space-y-4 min-w-0 lg:min-h-0 lg:overflow-y-auto lg:overscroll-y-contain lg:pr-1 mole-sidebar">
      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold">{t("Plan a trip")}</h2>{(from || to || line) && <button type="button" onClick={clear} className="text-sm text-gray-600">{tr("Clear", "Borrar")}</button>}</div>
        <div className="space-y-2">
          <PlaceInput key={`from-${inputVersion}`} label={t("From")} value={from} onChange={p => select("from", p)} focus={nearest}><button type="button" className={btn} title={tr("Start from my location", "Salir de mi ubicación")} onClick={gps}><LocateFixed size={18}/></button></PlaceInput>
          <PlaceInput key={`to-${inputVersion}`} label={t("To")} value={to} onChange={p => select("to", p)} focus={nearest}><button type="button" className={btn} title={tr("Swap", "Intercambiar")} onClick={swap}><ArrowUpDown size={18}/></button></PlaceInput>
        </div>
        {gpsPending && <p className="mt-2 text-sm text-gray-500">{t("Finding your location…")}</p>}
        {!from && !to && <p className="mt-3 text-sm text-gray-500">{tr("Enter addresses, use GPS, or select a point on the map.", "Introduce direcciones, usa GPS o selecciona un punto en el mapa.")}</p>}
        {stopError && <p className="mt-3 text-sm text-red-600">{tr("Map data unavailable", "Datos del mapa no disponibles")} <button className="underline" onClick={() => setRetry(n => n + 1)}>{tr("Retry", "Reintentar")}</button></p>}
        {lineError && <p className="mt-2 text-sm text-red-600">{tr("Bus line unavailable", "Línea no disponible")}</p>}
        {line && !lineData && !lineError && <p className="mt-2 text-sm text-gray-500">{tr("Loading line…", "Cargando línea…")}</p>}
        {line && lineData && <p className="mt-3 font-semibold">{line} · {tr("Full line", "Línea completa")}</p>}
        {from && to && !valid && <p className="mt-2 text-sm">{t("Select a different destination.")}</p>}
        {valid && <>
          <button type="button" onClick={toggleSave} className={`${btn} mt-3 flex items-center gap-2`}><Sparkle size={14} className={isSaved ? "fill-current" : ""}/>{isSaved ? t("Saved trip") : t("Save trip")}</button>
          <section className="mt-4 border-t border-gray-200 pt-3 text-sm" aria-live="polite">
            {options.length > 0 && <div className="mb-3 space-y-2">
              <h3 className="font-bold">{isBus ? tr("Bus route options", "Opciones de autobús") : tr("Citi Bike route options", "Opciones de Citi Bike")}</h3>
              {options.map(o => {
                const active = route?.id === o.id && !showTaxi && !line;
                return <RouteCard key={`${tripKey}:${o.id}`} mode={mode} active={active}
                  onSelect={() => { setSelected({ key: tripKey, id: o.id }); setShowTaxi(false); setLine(null); }}
                  details={<StreetItinerary isBus={isBus} route={o} />}>
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className={`text-xs font-semibold ${isBus ? "text-violet-600 dark:text-violet-400" : "text-sky-700 dark:text-sky-400"}`}>{tr(o.label, o.label_es || o.label)}</span>
                    <span className="text-xs font-semibold">{active ? t("Selected on map") : t("View route")}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {isBus ? o.legs.map((l,i) => <span key={i} className="flex items-center gap-1.5">
                      {i > 0 && <span aria-hidden="true">→</span>}
                      <span className="rounded-md px-1.5 py-0.5 text-xs font-bold" style={busBadge(l.line)}>{l.line}</span>
                    </span>) : <span className="min-w-0 flex-1 text-sm font-medium">{o.pickup.name} → {o.dropoff.name}</span>}
                    <b className="ml-auto whitespace-nowrap">{isBus ? o.minutes : mins(o.total_eta_min)} min</b>
                  </div>
                  {isBus ? <p className="mt-2 text-xs text-gray-500">{o.legs.length === 1 ? t("No transfers") : `${o.legs.length - 1} ${tr(o.legs.length === 2 ? "transfer" : "transfers", o.legs.length === 2 ? "transbordo" : "transbordos")}`} · {tr("Departs", "Sale")} {clock(o.legs[0].depart)} · {tr("Arrives", "Llega")} {clock(o.arrive)}</p>
                    : <p className="mt-2 text-xs text-gray-500">{tr("Walk", "A pie")}: {mins(o.walk_to_dock_min + o.walk_from_dock_min)} min · {o.pickup.bikes} {tr("bikes", "bicis")} · {o.dropoff.spaces} {tr("spaces", "espacios")} · ${o.price_usd.toFixed(2)}</p>}
                </RouteCard>;
              })}
            </div>}
            {!current ? <p>{tr("Planning trip…", "Planificando viaje…")}</p> : current.error ? <p className="text-red-600">{current.error} <button className="underline" onClick={() => setRetry(n => n + 1)}>{tr("Retry", "Reintentar")}</button></p> : !route ? <p>{isBus ? tr("No scheduled bus connection found. Try a different address or time.", "No hay conexión programada. Prueba otra dirección u hora.") : t(current?.reason || "Citi Bike estimate unavailable")}</p> : null}
            {showTaxi && <button className={`${btn} mt-3`} onClick={() => setShowTaxi(false)}>{tr("Back to trip", "Volver al viaje")}</button>}
          </section>
          <section className="mt-4 border-t border-gray-200 pt-3 text-sm">
            <h3 className="mb-2 font-bold">{tr("Compare", "Comparar")}</h3>
            <ModeComparisons from={from} to={to} mode={mode} onMode={onMode}/>
            <button type="button" className={`${btn} mb-2`} onClick={() => onMode("train")}>{tr("View train", "Ver metro")}</button>
            <div className="flex items-center gap-2"><CarFront size={18}/><div className="flex-1"><b>{t("Yellow taxi")}</b><p>{taxiCurrent ? `~${mins(taxiCurrent.total_eta_min)} min · $${taxiCurrent.fare.min_usd.toFixed(2)}–$${taxiCurrent.fare.max_usd.toFixed(2)}` : taxi ? t("Taxi estimate unavailable") : tr("Estimating…", "Calculando…")}</p></div>
            {taxiCurrent?.coordinates?.length > 1 && <button className={btn} onClick={() => { setLine(null); setShowTaxi(s => !s); }}>{showTaxi ? t("Hide") : t("View")}</button>}</div>
            {taxiCurrent && <p className="mt-1 text-xs text-gray-600">{taxiCurrent.estimate_only ? tr("Rough distance estimate; map route unavailable.", "Estimación aproximada; ruta no disponible.") : tr("Estimated fare; excludes tolls, tips and unverified surcharges.", "Tarifa estimada; no incluye peajes, propinas ni recargos no verificados.")}</p>}
          </section>
        </>}
      </section>
      <Collapsible title={t("Saved")} icon={<Sparkle size={18}/>}>
        {saved.length ? <div className="space-y-2">{saved.map((s,i) => <div key={i} className="flex items-center gap-2 rounded-xl bg-gray-100 p-2 text-sm"><button className="flex-1 text-left" onClick={() => openTrip(s)}>{s.from.name} → {s.to.name}</button><button title={tr("Remove saved trip", "Eliminar viaje")} onClick={() => store(saved.filter((_,j) => j !== i))}><X size={16}/></button></div>)}</div> : <p className="text-sm text-gray-500">{tr("No saved trips", "No hay viajes guardados")}</p>}
      </Collapsible>
      {isBus && <Collapsible title={tr("Bus status", "Estado de autobuses")} icon={<Activity size={18}/>}>
        <div className="space-y-2 text-sm"><p>{statusText}</p>{!alerts ? <p>{tr("Loading service alerts…", "Cargando avisos…")}</p> : !alerts.available ? <p>{tr("Service alerts unavailable", "Avisos no disponibles")}</p> : relevantAlerts.length ? relevantAlerts.map(a => <BusAlert key={a.id} alert={a} />) : <p>{tr("No matching service alerts", "No hay avisos para esta selección")}</p>}</div>
      </Collapsible>}
    </div>
  </main>;
}
