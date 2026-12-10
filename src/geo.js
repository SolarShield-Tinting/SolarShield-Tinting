// Address -> map point, for ordering a day's jobs. Uses the US Census geocoder
// (free, no key, public domain). Only called from the owner's admin, a few times a day.

export async function geocode(address) {
  let q = String(address || '').trim();
  if (q.length < 5) return null;
  if (!/\b(fl|florida)\b/i.test(q)) q += ', FL';
  const url = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=' + encodeURIComponent(q);
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const m = (((await res.json()).result || {}).addressMatches || [])[0];
    if (!m || !m.coordinates) return null;
    const lat = Number(m.coordinates.y), lng = Number(m.coordinates.x);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  } catch {
    return null;
  }
}
