// Browser-first weather. Keep the Flask response contract used by WeatherCard.
const URL = 'https://api.open-meteo.com/v1/forecast';
const MAX_AGE = 90 * 60;
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map();
const pending = new Map();
const conditions = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Depositing rime fog', 51: 'Light drizzle',
  53: 'Moderate drizzle', 55: 'Dense drizzle', 56: 'Freezing drizzle',
  57: 'Dense freezing drizzle', 61: 'Slight rain', 63: 'Moderate rain',
  65: 'Heavy rain', 66: 'Light freezing rain', 67: 'Heavy freezing rain',
  71: 'Slight snow', 73: 'Moderate snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Slight rain showers', 81: 'Moderate rain showers', 82: 'Violent rain showers',
  85: 'Slight snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm',
  96: 'Thunderstorm with slight hail', 99: 'Thunderstorm with heavy hail',
};

function cautions(code, rain, snow, wind) {
  const items = [];
  if ([95, 96, 99].includes(code)) items.push('Thunderstorms reported. Avoid exposed areas and follow official safety guidance.');
  if ([56, 57, 66, 67].includes(code)) items.push('Freezing precipitation reported. Walking surfaces may be slippery.');
  if ([71, 73, 75, 77, 85, 86].includes(code) || snow > 0) items.push('Snow reported. Walking surfaces may be slippery; check local conditions.');
  if ([51, 53, 55, 61, 63, 65, 80, 81, 82].includes(code) || rain > 0) items.push('Rain reported. Walking may be uncomfortable; check conditions before leaving.');
  if ([45, 48].includes(code)) items.push('Fog reported. Visibility may be reduced.');
  if (wind >= 50) items.push('Strong winds reported. Take care in exposed areas.');
  return items;
}

export function normalizeWeather(payload, lat, lon, now = Math.floor(Date.now() / 1000)) {
  const c = payload?.current;
  const fields = ['temperature_2m', 'precipitation', 'rain', 'snowfall', 'weather_code', 'wind_speed_10m', 'time'];
  if (!c || !fields.every(field => Number.isFinite(c[field])) || !Number.isInteger(c.weather_code)) {
    throw new Error('Weather provider returned incomplete conditions');
  }
  const age = now - c.time;
  if (age < -300 || age > MAX_AGE || [c.precipitation, c.rain, c.snowfall, c.wind_speed_10m].some(v => v < 0)) {
    throw new Error('Weather provider returned invalid or stale conditions');
  }
  return {
    available: true, source: 'Open-Meteo', source_updated_at: c.time,
    source_age_seconds: Math.max(0, age), freshness_threshold_seconds: MAX_AGE,
    retrieved_at: now, latitude: lat, longitude: lon,
    weather: {
      temperature_c: c.temperature_2m, precipitation_mm: c.precipitation,
      rain_mm: c.rain, snowfall_cm: c.snowfall, wind_speed_kmh: c.wind_speed_10m,
      weather_code: c.weather_code, condition: conditions[c.weather_code] || 'Condition unavailable',
    },
    cautions: cautions(c.weather_code, c.rain, c.snowfall, c.wind_speed_10m),
    eta_adjustment_min: null, reason: null,
  };
}

async function directWeather(lat, lon) {
  const params = new URLSearchParams({latitude: String(lat), longitude: String(lon),
    current: 'temperature_2m,precipitation,rain,snowfall,weather_code,wind_speed_10m',
    timeformat: 'unixtime', temperature_unit: 'celsius', wind_speed_unit: 'kmh', precipitation_unit: 'mm'});
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(`${URL}?${params}`, {signal: controller.signal});
    if (!response.ok) throw new Error(`Open-Meteo HTTP ${response.status}`);
    return normalizeWeather(await response.json(), lat, lon);
  } finally { clearTimeout(timer); }
}

function fresh(data) {
  const now = Math.floor(Date.now() / 1000);
  const age = now - data?.source_updated_at;
  return data?.available === true && Number.isFinite(data.source_updated_at) &&
    age >= -300 && age <= MAX_AGE && !!data.weather;
}

export async function getBrowserWeather(lat, lon, backendFallback) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('Invalid coordinates');
  // Nearby positions share a cache entry (~100 m); do not persist location data.
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const saved = cache.get(key);
  if (saved && Date.now() - saved.at < CACHE_MS && fresh(saved.data)) {
    return {...saved.data, source_age_seconds: Math.max(0, Math.floor(Date.now() / 1000) - saved.data.source_updated_at)};
  }
  if (pending.has(key)) return pending.get(key);
  const request = (async () => {
    let data;
    try { data = await directWeather(lat, lon); }
    catch {
      try { data = await backendFallback(lat, lon); }
      catch { data = null; }
    }
    if (fresh(data)) {
      cache.delete(key);
      cache.set(key, {at: Date.now(), data});
      if (cache.size > 64) cache.delete(cache.keys().next().value);
      return data;
    }
    return {available: false, source: 'Open-Meteo', weather: null, cautions: [],
      source_updated_at: null, retrieved_at: Math.floor(Date.now() / 1000),
      reason: data?.reason || 'Weather provider temporarily unavailable'};
  })();
  pending.set(key, request);
  try { return await request; } finally { pending.delete(key); }
}
