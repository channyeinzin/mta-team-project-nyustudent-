import { t, useLanguage, toggleLanguage } from "./i18n.js";
// App.jsx — Person 5: puts everyone's parts together into one page.

import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { Languages, Accessibility, Activity, CloudSun, Moon, Sparkle, Sun, TrainFront } from "lucide-react";
import { auth } from "./firebase.js";
import { getFastestRoute, getRoutes } from "./api.js";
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
import WeatherCard from "./components/WeatherCard.jsx";

export default function App() {
  const locale = useLanguage();
  const [user, setUser] = useState(null);
  const [from, setFrom] = useState(null);
  const [to, setTo] = useState(null);
  const [routeColors, setRouteColors] = useState({});
  const { theme, toggleTheme } = useTheme();
  const [accessible, setAccessible] = useState(false);
  const [catalog, setCatalog] = useState({});
  const location = useMyLocation();
  const eligible = (s) => !accessible || catalog[s?.id]?.ada === "1";
  const here = location.position;
  const distance = (s) => Math.hypot((s.lon - here.lon) * Math.cos(here.lat * Math.PI / 180), s.lat - here.lat);
  const nearby = accessible && here ? Object.values(catalog).filter(eligible)
    .sort((a, b) => distance(a) - distance(b)).slice(0, 5)
    .map((s) => ({ ...s, distance_miles: distance(s) * 69 })) : location.nearby.filter(eligible);
  const myLocation = { ...location, nearby };
  function changeAccess(enabled) {
    setAccessible(enabled);
    if (enabled && catalog[from?.id]?.ada !== "1") setFrom(null);
    if (enabled && catalog[to?.id]?.ada !== "1") setTo(null);
  }
  const { statusFor, alertColors } = useServiceStatus();
  const { favorites, isFavorite, toggleFavorite, trips, isSavedTrip, toggleTrip } = useFavorites(user);

  const nearest = myLocation.nearby[0] ?? null;
  useEffect(() => {
    if (nearest) setFrom((current) => current ?? nearest);
  }, [nearest?.id]);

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
  }, [from, to]);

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
    <div className="min-h-screen bg-gray-100 text-gray-900">
      <header className="bg-white shadow-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <TrainFront size={24} /> NYC Mole
          </h1>
          <div className="flex items-center gap-2">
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
            <Login user={user} />
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-screen-2xl gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="h-[70vh] min-h-[420px] lg:sticky lg:top-4 lg:h-[calc(100vh-6rem)]">
          <SubwayMap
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

        <div className="space-y-4">
          <section className="rounded-2xl bg-white p-4 shadow-sm">
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={accessible} onChange={(e) => changeAccess(e.target.checked)} />
              <Accessibility size={19} aria-hidden="true" /> {t("Fully accessible subway stations only")} </label>
            {accessible && <p className="mt-1 text-xs" role="status">{t("Applies to start and destination. Transfers and current elevator service are unverified.")}</p>}
            {accessible && !Object.values(catalog).some((s) => s.ada === "1") && <p role="status">{t("Station accessibility data unavailable or loading.")}</p>}
          </section>
          <TripPlanner accessible={accessible}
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

          <Collapsible title={t("Weather")} icon={<CloudSun size={18} />}>
            <WeatherCard station={shown} bare />
          </Collapsible>
        </div>
      </main>
    </div>
  );
}
