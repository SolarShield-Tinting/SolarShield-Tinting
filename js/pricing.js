// SolarShield instant quote math. ONE copy, used by the quote page (browser) and by the
// Worker, which re-prices every booking itself, so a price typed into the page can't stick.
// All prices are whole dollars, set by the owner in the admin SETUP tab.

export const FILMS = { carbon: 'Carbon', ceramic: 'Ceramic' };
export const KINDS = { auto: 'Vehicle', home: 'Home', biz: 'Business', fleet: 'Fleet' };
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
  if (a.kind === 'auto') return carsQuote(cfg.auto, a);
  if (a.kind === 'home' || a.kind === 'biz') return glassQuote(cfg[a.kind], a);
  if (a.kind === 'fleet') return fleetQuote(a);
  return { error: 'Pick what we are tinting' };
}

// One or more cars in one booking (a.cars), or the older single-car answers.
function carsQuote(c, a) {
  const list = Array.isArray(a.cars) ? a.cars.slice(0, MAX_CARS) : [a];
  if (!list.length) return { error: 'Pick your vehicle' };
  const each = list.map((car) => autoQuote(c, car || {}));
  const bad = each.find((q) => q.error);
  if (bad) return each.length > 1 ? { error: 'Car ' + (each.indexOf(bad) + 1) + ': ' + bad.error } : bad;
  if (each.length === 1) return { ...each[0], cars: 1 };
  const lines = each.flatMap((q, i) => q.lines.map((l) => ({ ...l, desc: 'Car ' + (i + 1) + ': ' + l.desc })));
  const out = finish(lines, each.reduce((n, q) => n + q.minutes, 0), false,
    (film) => each.length + ' cars: ' + each.map((q) => q.summary(film).replace(' · ' + FILMS[film], '')).join(' + ') + ' · ' + FILMS[film], 'auto');
  return { ...out, cars: each.length };
}

// Fleet: no instant price. He quotes it after looking at the vehicles.
function fleetQuote(a) {
  const n = Math.max(0, Math.min(MAX_FLEET, parseInt(a.vehicles, 10) || 0));
  const w = Math.max(0, Math.min(20, parseInt(a.windows, 10) || 0));
  if (!n) return { error: 'How many vehicles?' };
  if (!w) return { error: 'How many windows per vehicle?' };
  const t = n + ' vehicle' + (n === 1 ? '' : 's') + ', ' + w + ' window' + (w === 1 ? '' : 's') + ' each';
  return { kind: 'fleet', lines: [], carbon: 0, ceramic: 0, minutes: 0, estimate: true, noPrice: true,
    cars: n, summary: (film) => 'Fleet: ' + t + (film ? ' · ' + FILMS[film] : '') };
}

function autoQuote(c, a) {
  const v = c.vehicles.find((x) => x.id === a.vehicle);
  if (!v) return { error: 'Pick your vehicle' };
  const fronts = a.coverage === 'fronts';
  const lines = [];
  let minutes = 0;
  if (fronts) {
    lines.push({ desc: '2 front doors', carbon: c.fronts_only.carbon, ceramic: c.fronts_only.ceramic });
    minutes += c.fronts_only.minutes;
  } else {
    lines.push({ desc: v.name + ': all side + back windows', carbon: v.carbon, ceramic: v.ceramic });
    minutes += v.minutes;
  }
  const picked = Array.isArray(a.addons) ? a.addons : [];
  const addonNames = [];
  for (const ad of c.addons) {
    if (!picked.includes(ad.id)) continue;
    if (VARIES.includes(ad.id)) lines.push({ desc: ad.name + ' (price varies per job)', carbon: 0, ceramic: 0, varies: true });
    else lines.push({ desc: ad.name, carbon: ad.carbon, ceramic: ad.ceramic });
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
    FILMS[film],
    shadeText,
    addonNames.length ? '+ ' + addonNames.join(', ') : '',
  ].filter(Boolean).join(' · '), 'auto');
}

function glassQuote(c, a) {
  const counts = a.counts && typeof a.counts === 'object' ? a.counts : {};
  const lines = [];
  let windows = 0, minutes = 0, carbon = 0, ceramic = 0;
  const parts = [];
  for (const s of c.sizes) {
    const n = Math.max(0, Math.min(200, parseInt(counts[s.id], 10) || 0));
    if (!n) continue;
    windows += n;
    carbon += n * s.carbon; ceramic += n * s.ceramic; minutes += n * s.minutes;
    lines.push({ desc: n + ' × ' + s.name, carbon: n * s.carbon, ceramic: n * s.ceramic });
    parts.push(n + ' ' + s.short);
  }
  if (!windows) return { error: 'Add at least one window' };

  const stories = [1, 2, 3].includes(Number(a.stories)) ? Number(a.stories) : 1;
  const storyPct = stories === 3 ? c.story3_pct : stories === 2 ? c.story2_pct : 0;
  if (storyPct) {
    lines.push({ desc: (stories === 3 ? '3+ stories' : '2 stories') + ' (+' + storyPct + '%)',
      carbon: round(carbon * storyPct / 100), ceramic: round(ceramic * storyPct / 100) });
    minutes = minutes * (1 + storyPct / 100);
  }
  if (a.removal) {
    lines.push({ desc: 'Old film removal (' + windows + ' windows)', carbon: windows * c.removal, ceramic: windows * c.removal });
    minutes += windows * 10;
  }
  if (a.after_hours && c.after_hours_pct) {
    const sub = sum(lines);
    lines.push({ desc: 'After-hours install (+' + c.after_hours_pct + '%)',
      carbon: round(sub.carbon * c.after_hours_pct / 100), ceramic: round(sub.ceramic * c.after_hours_pct / 100) });
  }
  const sub = sum(lines);
  for (const film of ['carbon', 'ceramic']) {
    if (sub[film] < c.minimum) {
      lines.push({ desc: 'Job minimum', carbon: film === 'carbon' ? c.minimum - sub.carbon : 0, ceramic: film === 'ceramic' ? c.minimum - sub.ceramic : 0 });
    }
  }
  const place = a.kind === 'biz' ? 'Business' : 'Home';
  return finish(lines, minutes, true, (film) => [
    place + ': ' + windows + ' window' + (windows === 1 ? '' : 's') + ' (' + parts.join(', ') + ')',
    FILMS[film],
    stories > 1 ? (stories === 3 ? '3+ stories' : '2 stories') : '',
    a.removal ? 'remove old film' : '',
    a.after_hours ? 'after hours' : '',
  ].filter(Boolean).join(' · '), a.kind);
}

function finish(lines, minutes, estimate, summary, kind) {
  const t = sum(lines);
  return {
    kind,
    lines,
    carbon: t.carbon,
    ceramic: t.ceramic,
    minutes: Math.min(600, Math.max(30, Math.round(minutes / 15) * 15)),
    estimate,
    summary,
  };
}
function sum(lines) {
  return lines.reduce((t, l) => ({ carbon: t.carbon + l.carbon, ceramic: t.ceramic + l.ceramic }), { carbon: 0, ceramic: 0 });
}
function round(n) { return Math.round(n); }
export function dollars(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
