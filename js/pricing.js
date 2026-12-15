// SolarShield instant quote math. ONE copy, used by the quote page (browser) and by the
// Worker, which re-prices every booking itself, so a price typed into the page can't stick.
// All prices are whole dollars, set by the owner in the admin SETUP tab.

// Films are set per category by the owner (cfg.auto.films, cfg.home.films, cfg.biz.films; fleet uses the
// vehicle films). Every price row and quote line holds one amount per film, keyed by the film's id.
// Code keys stay home / biz; customers and the owner see Residential / Commercial.
export const KINDS = { auto: 'Vehicle', home: 'Residential', biz: 'Commercial', fleet: 'Fleet' };
export function filmsFor(cfg, kind) {
  const c = cfg && (kind === 'home' || kind === 'biz' ? cfg[kind] : cfg.auto);
  return (c && Array.isArray(c.films) && c.films.length) ? c.films : [{ id: 'carbon', name: 'Carbon', perks: [] }, { id: 'ceramic', name: 'Ceramic', perks: [], best: true }];
}
const pick = (item, fl, scale = 1) => Object.fromEntries(fl.map((f) => [f.id, Math.round((Number(item[f.id]) || 0) * scale)]));
const zero = (fl) => Object.fromEntries(fl.map((f) => [f.id, 0]));
export const MAX_CARS = 6;      // cars one customer can book in one go
export const MAX_FLEET = 200;

// Florida: front side windows must let in more than 28% of light; back windows more than
// 15% on cars, more than 6% on SUVs, trucks and vans. Every shade is offered on every window;
// the quote page just shows a heads-up when a pick is darker than that.
// Windshield: Florida allows tint only above the AS-1 line, so a full windshield is kept light (70%).
export function darkerThanLegal(vehicle, which, s) {
  if (which === 'windshield') return s < 70;
  if (which === 'strip' || which === 'sunroof') return false;
  const min = which === 'front' ? 28 : (vehicle && vehicle.class === 'car' ? 15 : 5);
  return which === 'front' ? s <= min : s < min;
}

// Add-ons that are film going on glass (and so get a shade). Removal is labor only.
export const NO_SHADE = ['removal'];
// Add-ons with no set price: it depends on the job (1 door, 2 doors, back glass...), so they add
// $0 to the quote and Drew prices them on site.
export const VARIES = ['removal'];

export function quote(cfg, a) {
  if (!cfg || !a || typeof a !== 'object') return { error: 'Missing answers' };
  const fl = filmsFor(cfg, a.kind);
  const done = (q) => (q.error ? q : { ...q, films: fl });
  if (a.kind === 'auto') return done(carsQuote(cfg.auto, a, fl));
  if (a.kind === 'home' || a.kind === 'biz') return done(glassQuote(cfg[a.kind], a, fl));
  if (a.kind === 'fleet') return done(fleetQuote(a, fl));
  return { error: 'Pick what we are tinting' };
}

// One or more cars in one booking (a.cars), or the older single-car answers.
function carsQuote(c, a, fl) {
  const list = Array.isArray(a.cars) ? a.cars.slice(0, MAX_CARS) : [a];
  if (!list.length) return { error: 'Pick your vehicle' };
  const each = list.map((car) => autoQuote(c, car || {}, fl));
  const bad = each.find((q) => q.error);
  if (bad) return each.length > 1 ? { error: 'Car ' + (each.indexOf(bad) + 1) + ': ' + bad.error } : bad;
  if (each.length === 1) return { ...each[0], cars: 1 };
  const lines = each.flatMap((q, i) => q.lines.map((l) => ({ ...l, desc: 'Car ' + (i + 1) + ': ' + l.desc })));
  const out = finish(lines, each.reduce((n, q) => n + q.minutes, 0), false,
    (film) => each.length + ' cars: ' + each.map((q) => q.summary(film).replace(' · ' + filmName(fl, film), '')).join(' + ') + ' · ' + filmName(fl, film), 'auto', fl);
  return { ...out, cars: each.length };
}

// Fleet: no instant price. He quotes it after looking at the vehicles.
function fleetQuote(a, fl) {
  const n = Math.max(0, Math.min(MAX_FLEET, parseInt(a.vehicles, 10) || 0));
  const w = Math.max(0, Math.min(20, parseInt(a.windows, 10) || 0));
  if (!n) return { error: 'How many vehicles?' };
  if (!w) return { error: 'How many windows per vehicle?' };
  const t = n + ' vehicle' + (n === 1 ? '' : 's') + ', ' + w + ' window' + (w === 1 ? '' : 's') + ' each';
  return { kind: 'fleet', lines: [], ...zero(fl), minutes: 0, estimate: true, noPrice: true,
    cars: n, summary: (film) => 'Fleet: ' + t + (film ? ' · ' + filmName(fl, film) : '') };
}

function autoQuote(c, a, fl) {
  const v = c.vehicles.find((x) => x.id === a.vehicle);
  if (!v) return { error: 'Pick your vehicle' };
  const fronts = a.coverage === 'fronts';
  const lines = [];
  let minutes = 0;
  if (fronts) {
    lines.push({ desc: '2 front doors', ...pick(c.fronts_only, fl) });
    minutes += c.fronts_only.minutes;
  } else {
    lines.push({ desc: v.name + ': all side + back windows', ...pick(v, fl) });
    minutes += v.minutes;
  }
  const picked = Array.isArray(a.addons) ? a.addons : [];
  const addonNames = [];
  for (const ad of c.addons) {
    if (!picked.includes(ad.id)) continue;
    if (VARIES.includes(ad.id)) lines.push({ desc: ad.name + ' (price varies per job)', ...zero(fl), varies: true });
    else lines.push({ desc: ad.name, ...pick(ad, fl) });
    minutes += ad.minutes;
    addonNames.push(ad.name);
  }

  const front = Number(a.front_shade);
  const back = Number(a.back_shade);
  const frontOk = c.shades;
  const backOk = c.shades;
  if (a.front_shade != null && a.front_shade !== '' && !frontOk.includes(front)) return { error: 'Pick a front shade' };
  if (!fronts && a.back_shade != null && a.back_shade !== '' && !backOk.includes(back)) return { error: 'Pick a back shade' };

  const extra = a.addon_shades && typeof a.addon_shades === 'object' ? a.addon_shades : {};
  const addonShade = [];
  for (const ad of c.addons) {
    const raw = extra[ad.id];
    if (raw == null || raw === '' || !picked.includes(ad.id) || NO_SHADE.includes(ad.id)) continue;
    if (!c.shades.includes(Number(raw))) return { error: 'Pick a shade for the ' + ad.name.toLowerCase() };
    addonShade.push(ad.name.toLowerCase() + ' ' + Number(raw) + '%');
  }

  const shadeText = [
    frontOk.includes(front) ? 'fronts ' + front + '%' : '',
    !fronts && backOk.includes(back) ? 'back ' + back + '%' : '',
    ...addonShade,
  ].filter(Boolean).join(' / ');
  return finish(lines, minutes, false, (film) => [
    (fronts ? v.name + ', 2 front doors' : v.name),
    filmName(fl, film),
    shadeText,
    addonNames.length ? '+ ' + addonNames.join(', ') : '',
  ].filter(Boolean).join(' · '), 'auto', fl);
}

// Residential / commercial: priced per square foot. Customers tap preset sizes (a.counts) and/or type
// their own width x height in inches (a.custom). Time = sq ft x his minutes per sq ft.
export const MAX_CUSTOM = 20;
export const sqft = (w, h) => (w * h) / 144;
const fmtSq = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');
const rateLine = (c, fl, area) => Object.fromEntries(fl.map((f) => [f.id, Math.round(area * (Number(c.per_sqft[f.id]) || 0))]));
export function cleanCustom(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_CUSTOM).map((x) => ({
    w: Math.max(0, Math.min(240, Math.round(Number(x && x.w) || 0))),
    h: Math.max(0, Math.min(240, Math.round(Number(x && x.h) || 0))),
    n: Math.max(0, Math.min(200, parseInt(x && x.n, 10) || 0)),
  })).filter((x) => x.w >= 6 && x.h >= 6 && x.n > 0);
}

function glassQuote(c, a, fl) {
  const counts = a.counts && typeof a.counts === 'object' ? a.counts : {};
  const lines = [];
  let windows = 0, area = 0;
  const parts = [];
  for (const s of c.sizes) {
    const n = Math.max(0, Math.min(200, parseInt(counts[s.id], 10) || 0));
    if (!n) continue;
    const sq = n * sqft(s.w, s.h);
    windows += n; area += sq;
    lines.push({ desc: n + ' × ' + s.name + ' (' + fmtSq(sq) + ' sq ft)', ...rateLine(c, fl, sq) });
    parts.push(n + ' ' + s.short);
  }
  for (const x of cleanCustom(a.custom)) {
    const sq = x.n * sqft(x.w, x.h);
    windows += x.n; area += sq;
    lines.push({ desc: x.n + ' × ' + x.w + '" × ' + x.h + '" window (' + fmtSq(sq) + ' sq ft)', ...rateLine(c, fl, sq) });
    parts.push(x.n + ' at ' + x.w + '×' + x.h + '"');
  }
  if (!windows) return { error: 'Add at least one window' };
  let minutes = area * c.min_per_sqft;

  const stories = [1, 2, 3].includes(Number(a.stories)) ? Number(a.stories) : 1;
  const storyPct = stories === 3 ? c.story3_pct : stories === 2 ? c.story2_pct : 0;
  if (storyPct) {
    lines.push({ desc: (stories === 3 ? '3+ stories' : '2 stories') + ' (+' + storyPct + '%)', ...pick(sum(lines, fl), fl, storyPct / 100) });
    minutes = minutes * (1 + storyPct / 100);
  }
  if (a.removal) {
    lines.push({ desc: 'Old film removal (' + windows + ' windows)', ...Object.fromEntries(fl.map((f) => [f.id, windows * c.removal])) });
    minutes += windows * 10;
  }
  if (a.after_hours && c.after_hours_pct) {
    lines.push({ desc: 'After-hours install (+' + c.after_hours_pct + '%)', ...pick(sum(lines, fl), fl, c.after_hours_pct / 100) });
  }
  // job minimum: one line, topping up each film that comes in under it
  const sub = sum(lines, fl);
  if (fl.some((f) => sub[f.id] < c.minimum)) {
    lines.push({ desc: 'Job minimum', ...Object.fromEntries(fl.map((f) => [f.id, Math.max(0, c.minimum - sub[f.id])])) });
  }
  const place = KINDS[a.kind];
  const q = finish(lines, minutes, true, (film) => [
    place + ': ' + windows + ' window' + (windows === 1 ? '' : 's') + ', ' + fmtSq(area) + ' sq ft (' + parts.join(', ') + ')',
    filmName(fl, film),
    stories > 1 ? (stories === 3 ? '3+ stories' : '2 stories') : '',
    a.removal ? 'remove old film' : '',
    a.after_hours ? 'after hours' : '',
  ].filter(Boolean).join(' · '), a.kind, fl);
  return { ...q, sqft: Math.round(area * 10) / 10, windows };
}

function finish(lines, minutes, estimate, summary, kind, fl) {
  const t = sum(lines, fl);
  return {
    kind,
    lines,
    ...t,
    minutes: Math.min(600, Math.max(30, Math.round(minutes / 15) * 15)),
    estimate,
    summary,
  };
}
function sum(lines, fl) {
  const t = zero(fl);
  for (const l of lines) for (const f of fl) t[f.id] += Number(l[f.id]) || 0;
  return t;
}
export function filmName(fl, id) { const f = fl.find((x) => x.id === id); return f ? f.name : ''; }
export function dollars(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
