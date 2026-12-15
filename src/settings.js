// Owner settings: prices, hours, online booking switches. Stored as JSON in D1 (settings table),
// edited in the admin SETUP tab. Everything is clamped here, so a bad value can't break the quote page.

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// Films (2026-12-15): each category (vehicle, residential, commercial) has its own film list that he
// edits in SETUP: name, 3 selling points, one marked BEST. 1-4 films. Every price row holds one price
// per film, stored under the film's id (carbon / ceramic for the original two, f_xxxxx for new ones).
export const MAX_FILMS = 4;
const FILM_ID = /^(carbon|ceramic|f_[a-z0-9]{4,12})$/;
const DEFAULT_FILMS = [
  { id: 'carbon', name: 'Carbon', perks: ['Blocks heat + glare', "Won't fade purple", 'No phone/GPS interference'], best: false },
  { id: 'ceramic', name: 'Ceramic', perks: ['Our best heat rejection', 'Up to 98% infrared blocked', 'Clearest view day + night'], best: true },
];

// Owner's prices (sent 2026-12-09). Strip / sunroof / removal are placeholders until he sets them.
// Online booking stays OFF until he turns it on in SETUP.
// Booking rules (2026-12-11): every car takes car_minutes, travel_min is added once after each
// customer, starts are every 30 min from `start` up to `end` (= LAST START, jobs may run past it),
// customers need lead_min notice. one_job days (weeknights) take a single customer with up to
// one_job_max_cars cars. auto_confirm = car bookings confirm instantly; fleet, residential and
// commercial always come in as requests he OKs (they still hold their time). (Code keys stay home / biz.)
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
  // Residential + commercial are priced per square foot (2026-12-15): per_sqft = one $ rate per film.
  // sizes = preset windows customers can tap (width x height in inches); they can also type their own.
  // Old saves (a price per window) carry over as that size's price / its sq ft, from the standard size.
  home: {
    sizes: [
      { id: 'small', short: 'small', name: 'Small window (bath, door glass)', w: 24, h: 36 },
      { id: 'standard', short: 'standard', name: 'Standard window', w: 36, h: 48 },
      { id: 'large', short: 'large', name: 'Large / picture / slider', w: 72, h: 60 },
    ],
    per_sqft: { carbon: 3.75, ceramic: 5.83 }, min_per_sqft: 1.7,
    story2_pct: 10, story3_pct: 20, removal: 15, after_hours_pct: 0, minimum: 200,
  },
  biz: {
    sizes: [
      { id: 'standard', short: 'standard', name: 'Standard window', w: 36, h: 48 },
      { id: 'large', short: 'large', name: 'Large window', w: 60, h: 72 },
      { id: 'storefront', short: 'storefront', name: 'Storefront / door panel', w: 48, h: 96 },
    ],
    per_sqft: { carbon: 4.17, ceramic: 6.25 }, min_per_sqft: 1.7,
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
function dec(v, def, min, max) {
  const n = Math.round(Number(v) * 100) / 100;
  return v != null && v !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}
const cents = (v, def) => dec(v, def, 0, 1000);
const mins = (v, def) => num(v, def, 5, 600);

function films(list) {
  const out = [];
  for (const f of Array.isArray(list) ? list : []) {
    if (!f || !FILM_ID.test(f.id) || out.some((o) => o.id === f.id)) continue;
    const perks = (Array.isArray(f.perks) ? f.perks : []).map((p) => text(p, '', 50)).filter(Boolean).slice(0, 3);
    out.push({ id: f.id, name: text(f.name, 'Film', 24), perks, best: f.best === true });
    if (out.length === MAX_FILMS) break;
  }
  if (!out.length) return DEFAULT_FILMS.map((f) => ({ ...f, perks: [...f.perks] }));
  const best = out.findIndex((f) => f.best);          // at most one BEST
  out.forEach((f, i) => { f.best = i === best; });
  return out;
}
// One price per film. Old saves keep carbon/ceramic as plain fields; new films start at the
// most expensive existing price on that row (he sets the real number).
function prices(saved, def, fl) {
  const o = {};
  const top = Math.max(def.carbon ?? 0, def.ceramic ?? 0);
  for (const f of fl) o[f.id] = price(saved[f.id], def[f.id] ?? top);
  return o;
}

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
  const af = films(a.films);
  out.auto.films = af;
  out.auto.vehicles = D.auto.vehicles.map((dv) => {
    const v = (Array.isArray(a.vehicles) ? a.vehicles : []).find((x) => x && x.id === dv.id) || {};
    return { id: dv.id, class: dv.class, name: text(v.name, dv.name, 40), ...prices(v, dv, af), minutes: mins(v.minutes, dv.minutes) };
  });
  const fo = a.fronts_only || {};
  out.auto.fronts_only = { ...prices(fo, D.auto.fronts_only, af), minutes: mins(fo.minutes, D.auto.fronts_only.minutes) };
  out.auto.addons = D.auto.addons.map((da) => {
    const v = (Array.isArray(a.addons) ? a.addons : []).find((x) => x && x.id === da.id) || {};
    const legacy = v.price != null ? { carbon: v.price, ceramic: v.price, ...v } : v;
    return { id: da.id, name: text(v.name, da.name, 40), ...prices(legacy, da, af), minutes: mins(v.minutes, da.minutes) };
  });
  const shades = (Array.isArray(a.shades) ? a.shades : D.auto.shades).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 90);
  out.auto.shades = [...new Set(shades.length ? shades : D.auto.shades)].sort((x, y) => x - y);

  for (const k of ['home', 'biz']) {
    const g = i[k] || {}; const dg = D[k];
    const gf = films(g.films);
    out[k].films = gf;
    const saved = (id) => (Array.isArray(g.sizes) ? g.sizes : []).find((x) => x && x.id === id) || {};
    out[k].sizes = dg.sizes.map((ds) => {
      const v = saved(ds.id);
      return { id: ds.id, short: ds.short, name: text(v.name, ds.name, 40),
        w: num(v.w, ds.w, 6, 240), h: num(v.h, ds.h, 6, 240) };
    });
    // $ per sq ft per film; an old save's per-window price becomes a rate via the standard size
    const rates = g.per_sqft && typeof g.per_sqft === 'object' ? g.per_sqft : {};
    const std = dg.sizes.find((x) => x.id === 'standard');
    const legacy = saved('standard');
    const top = Math.max(...Object.values(dg.per_sqft));
    out[k].per_sqft = {};
    for (const f of gf) {
      let r = rates[f.id];
      if (r == null && legacy[f.id] != null) r = Number(legacy[f.id]) / (std.w * std.h / 144);
      out[k].per_sqft[f.id] = cents(r, dg.per_sqft[f.id] ?? top);
    }
    out[k].min_per_sqft = dec(g.min_per_sqft, dg.min_per_sqft, 0.1, 30);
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
