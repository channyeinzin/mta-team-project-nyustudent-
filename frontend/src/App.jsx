import { t, useLanguage, toggleLanguage } from "./i18n.js";
// App.jsx — Person 5: puts everyone's parts together into one page.

import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { Languages, Accessibility, Activity, Bike, BusFront, Moon, Sparkle, Sun, TrainFront } from "lucide-react";
import { auth } from "./firebase.js";
import { getFastestRoute, getRoutes, getNearbyStations } from "./api.js";
import useFavorites from "./useFavorites.js";
import useTheme from "./useTheme.js";
import useMyLocation from "./useMyLocation.js";
import useServiceStatus from "./useServiceStatus.js";
import Login from "./components/Login.jsx";
import Favorites from "./components/Favorites.jsx";
import ArrivalCards from "./components/ArrivalCards.jsx";
import StatusDashboard from "./components/StatusDashboard.jsx";
import SubwayMap from "./components/SubwayMap.jsx";
import TripPlanner from "./components/TripPlanner.jsx";
import Collapsible from "./components/Collapsible.jsx";
import { HeaderWeather } from "./components/WeatherCard.jsx";
import FeedbackButton from "./components/FeedbackButton.jsx";
import StreetMode from "./components/StreetMode.jsx";

export default function App() {
  const locale = useLanguage();
  const [mode, setMode] = useState("train");
  const [user, setUser] = useState(null);
  // Canonical locations survive tab switches; station projections are train-only.
  const [sharedFrom, setSharedFrom] = useState(null);
  const [sharedTo, setSharedTo] = useState(null);
  const [projections, setProjections] = useState({});
  const [routeColors, setRouteColors] = useState({});
  const { theme, toggleTheme } = useTheme();
  const [accessible, setAccessible] = useState(false);
  const [accessMapVersion, setAccessMapVersion] = useState(0);
  const [catalog, setCatalog] = useState({});
  const location = useMyLocation();
  const accessReady = Object.values(catalog).some((station) => String(station.ada) === "1");
  const allowedStation = s => s && (!accessible || String(s.ada ?? catalog[s.id]?.ada) === "1");
  const stationFor = (place, key) => {
    if (!place) return null;
    if (place.kind === "station") {
      const station = catalog[place.id] || place;
      if (allowedStation(station)) return station;
    }
    const p = projections[key];
    return p?.place === place && allowedStation(p.station) ? p.station : null;
  };
  const from = stationFor(sharedFrom, "from"), to = stationFor(sharedTo, "to");
  const toStationPlace = s => s ? { ...s, ...catalog[s.id], kind: "station" } : null;
  function setFrom(s) { setSharedFrom(old => typeof s === "function" ? (old || toStationPlace(s(null))) : toStationPlace(s)); }
  function setTo(s) { setSharedTo(toStationPlace(s)); }
  const originalPlace = place => place;
  const canonicalFrom = originalPlace(sharedFrom), canonicalTo = originalPlace(sharedTo);
  useEffect(() => {
    if (sharedFrom?.kind === "station" && !Number.isFinite(sharedFrom.lat) && catalog[sharedFrom.id]) setSharedFrom(toStationPlace(sharedFrom));
    if (sharedTo?.kind === "station" && !Number.isFinite(sharedTo.lat) && catalog[sharedTo.id]) setSharedTo(toStationPlace(sharedTo));
  }, [catalog, sharedFrom, sharedTo]);
  useEffect(() => {
    if (mode !== "train") return;
    let active = true;
    async function resolve(place, key) {
      if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) return;
      if (place.kind === "station" && allowedStation(catalog[place.id] || place)) return;
      const dist = s => Math.hypot(s.lat - place.lat, (s.lon - place.lon) * Math.cos(place.lat * Math.PI / 180));
      const stations = Object.values(catalog).filter(allowedStation);
      let nearest = stations.sort((a,b) => dist(a)-dist(b))[0];
      if (!nearest && !accessible) {
        try { nearest = (await getNearbyStations(place.lat, place.lon)).stations[0]; } catch { nearest = null; }
      }
      if (active) setProjections(prev => ({ ...prev, [key]: { place, station: nearest || null } }));
    }
    resolve(sharedFrom, "from"); resolve(sharedTo, "to");
    return () => { active = false; };
  }, [mode, sharedFrom, sharedTo, catalog, accessible]);
  const eligible = (s) => !accessible || String(catalog[s?.id]?.ada ?? s?.ada) === "1";
  const here = location.position;
  const distance = (s) => Math.hypot((s.lon - here.lon) * Math.cos(here.lat * Math.PI / 180), s.lat - here.lat);
  const nearby = accessible && here ? Object.values(catalog).filter(eligible)
    .sort((a, b) => distance(a) - distance(b)).slice(0, 5)
    .map((s) => ({ ...s, distance_miles: distance(s) * 69 })) : location.nearby.filter(eligible);
  const myLocation = { ...location, nearby };
  function changeAccess(enabled) {
    setAccessible(enabled);
    if (enabled && !accessReady) setAccessMapVersion(v => v + 1);
    setProjections({});
  }
  const { statusFor, alertColors } = useServiceStatus();
  const { favorites, isFavorite, toggleFavorite, trips, isSavedTrip, toggleTrip } = useFavorites(user);

  const nearest = myLocation.nearby[0] ?? null;
  useEffect(() => {
    if (mode === "train" && nearest && !sharedFrom) setFrom((current) => current ?? nearest);
  }, [nearest?.id, mode]);

  function pickFromMap(station) {
    if (!eligible(station)) return;
    if (!from) setFrom(station);
    else if (station.id !== from.id) setTo(station);
  }

  const shown = from ?? to;
  const [streetRoute, setStreetRoute] = useState(null);
  const [routeResult, setRouteResult] = useState(undefined);
  const [selectedId, setSelectedId] = useState(null);
  const [selectionNotice, setSelectionNotice] = useState("");
  const currentResult = routeResult?.from && (routeResult.from.id !== from?.id || routeResult.to.id !== to?.id)
    ? null : routeResult;
  const options = currentResult?.options || [];
  const selectedRoute = options.find((option) => option.id === selectedId) || options[0] || currentResult;

  function selectRoute(option) {
    setSelectedId(option.id);
    setSelectionNotice("");
    setStreetRoute(null);
  }

  // Refresh the recommended journey, including live departure times and service
  // changes. Do not keep an old itinerary after a failed refresh.
  useEffect(() => {
    if (mode !== "train") return;
    setStreetRoute(null);
    setSelectedId(null);
    setSelectionNotice("");
    if (!from || !to || from.id === to.id) {
      setRouteResult(undefined);
      return;
    }
    let active = true;
    let loading = false;
    setRouteResult(null);
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const data = await getFastestRoute(from.id, to.id);
        if (active) {
          setRouteResult(data);
        }
      } catch (error) {
        if (active) setRouteResult({ found: false, unavailable: true, reason: error.message });
      } finally {
        loading = false;
      }
    }
    load();
    const timer = setInterval(load, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [from, to, mode]);

  useEffect(() => {
    if (selectedId && currentResult?.found && !options.some((option) => option.id === selectedId)) {
      setSelectedId(null);
      setSelectionNotice("Your selected train option is no longer in the current results. Showing the recommended journey.");
    }
  }, [currentResult, selectedId]);

  useEffect(() => (auth ? onAuthStateChanged(auth, setUser) : undefined), []);

  useEffect(() => {
    getRoutes()
      .then((data) =>
        setRouteColors(
          Object.fromEntries(data.routes.map((r) => [r.id, { color: r.color, textColor: r.text_color }]))
        )
      )
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-gray-100 text-gray-900 lg:flex lg:h-dvh lg:min-h-0 lg:flex-col lg:overflow-hidden">
      <header className="bg-white shadow-sm lg:shrink-0">
        <div className="mx-auto flex w-full max-w-screen-2xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <TrainFront size={24} /> NYC Mole
          </h1>
          <div className="flex items-center gap-2">
            <HeaderWeather station={canonicalFrom || canonicalTo || (location.position ? { ...location.position, name: locale === "en" ? "My location" : "Mi ubicación" } : null)} />
            <button
              onClick={toggleTheme}
              title={theme === "dark" ? t("Switch to light mode") : t("Switch to dark mode")}
              className="rounded-xl border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-100"
            >
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button type="button" onClick={toggleLanguage} lang={locale === "en" ? "es" : "en"}
              title={locale === "en" ? "Cambiar a español" : "Switch to English"}
              aria-label={locale === "en" ? "Cambiar a español" : "Switch to English"}
              className="flex items-center gap-1 rounded-xl border border-gray-300 px-2 py-1.5 text-sm">
              <Languages size={18} aria-hidden="true" />{locale === "en" ? "ES" : "EN"}
            </button>
            <FeedbackButton />
            <Login user={user} />
          </div>
        </div>
      </header>

      <nav aria-label={locale === "en" ? "Transport mode" : "Modo de transporte"} className="mx-auto flex w-full max-w-screen-2xl gap-2 px-4 pt-4 lg:shrink-0">
        {[["train", TrainFront, locale === "en" ? "Train" : "Metro"], ["bus", BusFront, locale === "en" ? "Bus" : "Autobús"], ["bike", Bike, "Citi Bike"]].map(([id, Icon, label]) => (
          <button type="button" key={id} aria-pressed={mode === id} onClick={() => setMode(id)}
            className={`flex flex-1 items-center justify-center gap-2 rounded-xl border px-4 py-2.5 font-semibold transition sm:flex-none sm:min-w-36 ${mode === id ? "border-sky-600 bg-sky-600 text-[#fff]" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"}`}>
            <Icon size={19} aria-hidden="true" />{label}
          </button>
        ))}
      </nav>
      {mode !== "train" ? <StreetMode key={mode} mode={mode} location={location} theme={theme} user={user} from={canonicalFrom} to={canonicalTo} setFrom={setSharedFrom} setTo={setSharedTo} onMode={setMode} /> : (
      <main className="mx-auto grid w-full max-w-screen-2xl gap-4 p-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_420px] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
        <div className="h-[70vh] min-h-[420px] min-w-0 lg:h-full lg:min-h-0">
          <SubwayMap key={accessMapVersion}
            accessible={accessible} onCatalog={setCatalog}
            selectedStation={shown}
            onSelectStation={pickFromMap}
            myLocation={myLocation}
            streetRoute={streetRoute}
            tripKey={JSON.stringify([from?.id, to?.id])} onStreetRoute={setStreetRoute}
            onBackToSubway={() => setStreetRoute(null)}
            journey={!streetRoute && selectedRoute?.found ? selectedRoute.legs : null}
            theme={theme}
          />
        </div>

        <div className="space-y-4 min-w-0 lg:min-h-0 lg:overflow-y-auto lg:overscroll-y-contain lg:pr-1 mole-sidebar">
          <TripPlanner accessible={accessible}
            sharedFrom={canonicalFrom} sharedTo={canonicalTo} onMode={setMode} onSwapShared={() => { setSharedFrom(sharedTo); setSharedTo(sharedFrom); }}
            projectionNotice={[(sharedFrom && from && (sharedFrom.kind !== "station" || sharedFrom.id !== from.id)) ? `${sharedFrom.name} → ${from.name}` : null, (sharedTo && to && (sharedTo.kind !== "station" || sharedTo.id !== to.id)) ? `${sharedTo.name} → ${to.name}` : null].filter(Boolean).join(" · ")}
            projectionPending={Boolean((sharedFrom && !from) || (sharedTo && !to))}
            accessControl={<><label className="mt-3 flex items-center gap-2 text-sm font-medium text-gray-700">
              <input type="checkbox" checked={accessible} onChange={(e) => changeAccess(e.target.checked)} />
              <Accessibility size={17} aria-hidden="true" /> {locale === "en" ? "Fully accessible start/end stations only" : "Solo estaciones accesibles de origen y destino"}
            </label>
            {accessible && !accessReady && <p role="status" className="mt-1 text-xs text-gray-500">
              {locale === "en" ? "Accessibility data not loaded." : "Datos de accesibilidad no cargados."}{" "}
              <button type="button" className="underline" onClick={() => setAccessMapVersion(v => v + 1)}>{locale === "en" ? "Retry" : "Reintentar"}</button>
            </p>}
            </>}
            selectedRoute={selectedRoute}
            options={options}
            onSelectRoute={selectRoute}
            selectionNotice={t(selectionNotice)}
            streetRoute={streetRoute}
            onStreetRoute={setStreetRoute}
            from={from}
            to={to}
            onFromChange={setFrom}
            onToChange={setTo}
            routeColors={routeColors}
            isSavedTrip={isSavedTrip}
            onToggleTrip={toggleTrip}
            myLocation={myLocation}
            statusFor={statusFor}
            alertColors={alertColors}
          />

          {shown && (
            <ArrivalCards
              key={shown.id}
              station={shown}
              isFavorite={isFavorite(shown)}
              onToggleFavorite={() => toggleFavorite(shown)}
              statusFor={statusFor}
              alertColors={alertColors}
            />
          )}

          <Collapsible title={t("Saved")} icon={<Sparkle size={18} />}>
            <Favorites
              favorites={favorites.filter(eligible)}
              selectedStation={from}
              onSelect={(s) => setFrom(catalog[s.id] || s)}
              trips={trips.filter((trip) => eligible(trip.from) && eligible(trip.to))}
              onOpenTrip={(trip) => {
                setFrom(catalog[trip.from.id] || trip.from);
                setTo(catalog[trip.to.id] || trip.to);
              }}
              onRemoveTrip={(trip) => toggleTrip(trip.from, trip.to)}
              routeColors={routeColors}
            />
          </Collapsible>

          <Collapsible title={t("Line status")} icon={<Activity size={18} />}>
            <StatusDashboard bare />
          </Collapsible>


        </div>
      </main>
      )}
    </div>
  );
}
