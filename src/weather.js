// 7-day forecast for the service area from the US National Weather Service (free, no key,
// fine for business use). Cached for an hour so customers never hammer it.
// Point = middle of the service area (Hernando County), never the owner's home.

const POINT = '28.55,-82.42';
const UA = 'SolarShieldMobileTinting/1.0 (https://solarshieldmobiletinting.com)';
const CACHE_KEY = 'https://solarshield.internal/weather-v2';

export async function forecast() {
  const cache = caches.default;
  const hit = await cache.match(CACHE_KEY);
  if (hit) return hit.json();

  let days = {};
  try {
    const p = await fetch(`https://api.weather.gov/points/${POINT}`, { headers: { 'User-Agent': UA, Accept: 'application/geo+json' } });
    if (!p.ok) throw new Error('points ' + p.status);
    const fUrl = (await p.json()).properties.forecast;
    const f = await fetch(fUrl, { headers: { 'User-Agent': UA, Accept: 'application/geo+json' } });
    if (!f.ok) throw new Error('forecast ' + f.status);
    days = toDays((await f.json()).properties.periods || []);
  } catch (err) {
    console.error('weather', err && err.message);
    return { days: {} }; // no forecast is fine: the pages just leave it out
  }
  const body = { days, updated: new Date().toISOString() };
  await cache.put(CACHE_KEY, new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
  }));
  return body;
}

// NWS gives day/night halves; fold them into one entry per local date.
function toDays(periods) {
  const out = {};
  for (const p of periods) {
    const date = String(p.startTime || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const d = out[date] || (out[date] = { hi: null, lo: null, rain: 0, text: '', icon: '' });
    const rain = p.probabilityOfPrecipitation && Number(p.probabilityOfPrecipitation.value) || 0;
    if (p.isDaytime) {
      d.hi = p.temperature; d.text = sentence(p.shortForecast); d.icon = iconFor(p.shortForecast);
      d.rain = Math.max(d.rain, rain);
    } else {
      d.lo = p.temperature;
      if (!d.text) { d.text = sentence(p.shortForecast) + ' tonight'; d.icon = iconFor(p.shortForecast); }
    }
  }
  return out;
}

// NWS writes "Chance Rain Showers"; show "Chance rain showers".
function sentence(t) {
  t = String(t || '').trim().toLowerCase();
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}

function iconFor(t) {
  t = String(t || '').toLowerCase();
  if (/thunder|t-storm/.test(t)) return 'storm';
  if (/rain|shower|drizzle/.test(t)) return 'rain';
  if (/fog|haze|smoke/.test(t)) return 'fog';
  if (/partly|mostly sunny|mostly clear/.test(t)) return 'partly';
  if (/cloud|overcast/.test(t)) return 'cloud';
  return 'sun';
}
