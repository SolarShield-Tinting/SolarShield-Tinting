// Owner settings: prices, hours, online booking switches. Stored as JSON in D1 (settings table),
// edited in the admin SETUP tab. Everything is clamped here, so a bad value can't break the quote page.

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// Owner's prices (sent 2026-12-09). Strip / sunroof / removal are placeholders until he sets them.
// Online booking stays OFF until he turns it on in SETUP.
// Booking rules (2026-12-11): every car takes car_minutes, travel_min is added once after each
// customer, starts are every 30 min from `start` up to `end` (= LAST START, jobs may run past it),
// customers need lead_min notice. one_job days (weeknights) take a single customer with up to
// one_job_max_cars cars. auto_confirm = car bookings confirm instantly; fleet, home and business
// always come in as requests he OKs (they still hold their time).
export const DEFAULTS = {
  online: { enabled: false, auto_confirm: true, days_ahead: 21, lead_min: 45, car_minutes: 120, travel_min: 30, one_job_max_cars: 2 },
  hours: {
    sun: { open: true, start: '08:00', end: '20:00', one_job: false },
    mon: { open: true, start: '17:30', end: '20:00', one_job: true },
    tue: { open: true, start: '17:30', end: '20:00', one_job: true },
    wed: { open: true, start: '17:30', end: '20:00', one_job: true },
    thu: { open: true, start: '17:30', end: '20:00', one_job: true },
    fri: { open: true, start: '17:30', end: '20:00', one_job: true },
    sat: { open: true, start: '08:00', end: '20:00', one_job: false },
  },
  days_off: [],
  auto: {
    vehicles: [
      { id: 'truck', class: 'mpv', name: 'Single Cab (Truck)', carbon: 185, ceramic: 285, minutes: 90 },
      { id: 'sedan', class: 'car', name: 'Sedan', carbon: 225, ceramic: 325, minutes: 120 },
      { id: 'crew', class: 'mpv', name: '4-Door Truck', carbon: 235, ceramic: 355, minutes: 120 },
      { id: 'suv', class: 'mpv', name: 'Wagon / Small SUV', carbon: 275, ceramic: 375, minutes: 150 },
      { id: 'van', class: 'mpv', name: 'Large SUV / Minivan', carbon: 325, ceramic: 465, minutes: 180 },
    ],
    fronts_only: { carbon: 125, ceramic: 185, minutes: 45 },
    addons: [
      { id: 'windshield', name: 'Windshield', carbon: 125, ceramic: 185, minutes: 45 },
      { id: 'strip', name: 'Windshield strip (visor)', carbon: 40, ceramic: 40, minutes: 15 },
      { id: 'sunroof', name: 'Sunroof', carbon: 50, ceramic: 50, minutes: 20 },
      { id: 'removal', name: 'Old tint removal', carbon: 75, ceramic: 75, minutes: 45 },
    ],
    shades: [5, 15, 30, 50, 70],
  },
  home: {
    sizes: [
      { id: 'small', short: 'small', name: 'Small window (bath, door glass)', carbon: 30, ceramic: 45, minutes: 15 },
      { id: 'standard', short: 'standard', name: 'Standard window', carbon: 45, ceramic: 70, minutes: 20 },
      { id: 'large', short: 'large', name: 'Large / picture / slider', carbon: 90, ceramic: 140, minutes: 35 },
    ],
    story2_pct: 10, story3_pct: 20, removal: 15, after_hours_pct: 0, minimum: 200,
  },
  biz: {
    sizes: [
      { id: 'standard', short: 'standard', name: 'Standard window', carbon: 50, ceramic: 75, minutes: 20 },
      { id: 'large', short: 'large', name: 'Large window', carbon: 95, ceramic: 150, minutes: 35 },
      { id: 'storefront', short: 'storefront', name: 'Storefront / door panel', carbon: 120, ceramic: 180, minutes: 40 },
    ],
    story2_pct: 10, story3_pct: 25, removal: 15, after_hours_pct: 15, minimum: 300,
  },
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function num(v, def, min, max) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}
function text(v, def, max) {
  const s = String(v ?? '').replace(/[\u0000-\u001F<>]/g, '').trim().slice(0, max);
  return s || def;
}
const price = (v, def) => num(v, def, 0, 50000);
const mins = (v, def) => num(v, def, 5, 600);

// Merge saved/posted settings onto the defaults, keeping only known fields, clamped.
export function sanitize(input) {
  const i = input && typeof input === 'object' ? input : {};
  const D = DEFAULTS;
  const on = i.online || {};
  const out = {
    online: {
      enabled: on.enabled === true,
      auto_confirm: on.auto_confirm === undefined ? D.online.auto_confirm : on.auto_confirm === true,
      days_ahead: num(on.days_ahead, D.online.days_ahead, 3, 90),
      lead_min: num(on.lead_min, D.online.lead_min, 0, 10080),
      car_minutes: num(on.car_minutes, D.online.car_minutes, 30, 600),
      travel_min: num(on.travel_min, D.online.travel_min, 0, 240),
      one_job_max_cars: num(on.one_job_max_cars, D.online.one_job_max_cars, 1, 10),
    },
    hours: {},
    days_off: [],
    auto: {},
    home: {},
    biz: {},
  };
  for (const d of DAYS) {
    const h = (i.hours || {})[d] || {}; const dh = D.hours[d];
    let start = TIME.test(h.start) ? h.start : dh.start;
    let end = TIME.test(h.end) ? h.end : dh.end;
    if (end < start) end = start;   // end = last start time, may equal the first
    out.hours[d] = { open: h.open === undefined ? dh.open : h.open === true, start, end,
      one_job: h.one_job === undefined ? dh.one_job : h.one_job === true };
  }
  out.days_off = [...new Set((Array.isArray(i.days_off) ? i.days_off : []).filter((s) => DATE.test(s)))].sort().slice(-200);

  const a = i.auto || {};
  out.auto.vehicles = D.auto.vehicles.map((dv) => {
    const v = (Array.isArray(a.vehicles) ? a.vehicles : []).find((x) => x && x.id === dv.id) || {};
    return { id: dv.id, class: dv.class, name: text(v.name, dv.name, 40), carbon: price(v.carbon, dv.carbon), ceramic: price(v.ceramic, dv.ceramic), minutes: mins(v.minutes, dv.minutes) };
  });
  const fo = a.fronts_only || {};
  out.auto.fronts_only = { carbon: price(fo.carbon, D.auto.fronts_only.carbon), ceramic: price(fo.ceramic, D.auto.fronts_only.ceramic), minutes: mins(fo.minutes, D.auto.fronts_only.minutes) };
  out.auto.addons = D.auto.addons.map((da) => {
    const v = (Array.isArray(a.addons) ? a.addons : []).find((x) => x && x.id === da.id) || {};
    const carbon = price(v.carbon ?? v.price, da.carbon);
    return { id: da.id, name: text(v.name, da.name, 40), carbon, ceramic: price(v.ceramic ?? v.price, da.ceramic), minutes: mins(v.minutes, da.minutes) };
  });
  const shades = (Array.isArray(a.shades) ? a.shades : D.auto.shades).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 90);
  out.auto.shades = [...new Set(shades.length ? shades : D.auto.shades)].sort((x, y) => x - y);

  for (const k of ['home', 'biz']) {
    const g = i[k] || {}; const dg = D[k];
    out[k].sizes = dg.sizes.map((ds) => {
      const v = (Array.isArray(g.sizes) ? g.sizes : []).find((x) => x && x.id === ds.id) || {};
      return { id: ds.id, short: ds.short, name: text(v.name, ds.name, 40), carbon: price(v.carbon, ds.carbon), ceramic: price(v.ceramic, ds.ceramic), minutes: mins(v.minutes, ds.minutes) };
    });
    out[k].story2_pct = num(g.story2_pct, dg.story2_pct, 0, 200);
    out[k].story3_pct = num(g.story3_pct, dg.story3_pct, 0, 200);
    out[k].removal = price(g.removal, dg.removal);
    out[k].after_hours_pct = num(g.after_hours_pct, dg.after_hours_pct, 0, 200);
    out[k].minimum = price(g.minimum, dg.minimum);
  }
  return out;
}

export async function loadConfig(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'config'").first();
  let saved = {};
  if (row) { try { saved = JSON.parse(row.value); } catch { saved = {}; } }
  return sanitize(saved);
}
export async function saveSetting(env, key, value) {
  await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(key, JSON.stringify(value), new Date().toISOString()).run();
}
export async function loadHome(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'home'").first();
  try { return row ? JSON.parse(row.value) : { address: '', lat: null, lng: null }; } catch { return { address: '', lat: null, lng: null }; }
}

// The bit the public quote page may see (no hours detail needed, no home base ever).
export function publicConfig(cfg) {
  const o = cfg.online;
  return { online: { enabled: o.enabled, auto_confirm: o.auto_confirm, days_ahead: o.days_ahead,
      car_minutes: o.car_minutes, one_job_max_cars: o.one_job_max_cars },
    auto: cfg.auto, home: cfg.home, biz: cfg.biz };
}
