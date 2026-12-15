// SolarShield instant price + booking. One question per screen, phone first.
// Prices come from the owner's SETUP; the server re-prices the booking on its own.
import { quote, darkerThanLegal, NO_SHADE, dollars, MAX_CARS, MAX_FLEET, filmsFor, filmName, sqft, cleanCustom, MAX_CUSTOM } from './pricing.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const preview = new URLSearchParams(location.search).has('preview');

const S = {
  cfg: null, step: 'kind',
  kind: null, vehicle: null, coverage: 'full', addons: [], front_shade: null, back_shade: null, addon_shades: {},
  cars: [], // cars already set up when booking more than one (the one on screen is not in here)
  counts: {}, custom: [], stories: 1, removal: false, after_hours: false,
  fleet: { vehicles: 0, windows: 0 },
  film: null, days: null, daysFor: '', date: null, time: null,
  contact: { name: '', phone: '', address: '', email: '', notes: '' },
  sending: false, result: null, error: '',
};

const FLOWS = {
  auto: ['kind', 'vehicle', 'windows', 'shade', 'film', 'price', 'day', 'contact', 'done'],
  home: ['kind', 'glass', 'details', 'film', 'price', 'day', 'contact', 'done'],
  biz: ['kind', 'glass', 'details', 'film', 'price', 'day', 'contact', 'done'],
  fleet: ['kind', 'fleet', 'film', 'day', 'contact', 'done'],
};
// Cars book instantly; fleet, residential and commercial are requests he confirms.
const instant = () => S.kind === 'auto' && S.cfg.online.auto_confirm;
const flow = () => FLOWS[S.kind] || FLOWS.auto;
// Films come from his SETUP, per category (fleet uses the vehicle films).
const films = () => filmsFor(S.cfg, S.kind);
const fName = (id) => filmName(films(), id);
function filmCards(q) {
  const fl = films();
  return `<div class="films n${fl.length}">${fl.map((f) => `<button type="button" class="film ${S.film === f.id ? 'on' : ''}" data-f="${esc(f.id)}">
    ${f.best ? '<span class="tag">BEST</span>' : ''}
    <div class="name">${esc(f.name)}</div>
    ${q ? `<div class="amt">${dollars(q[f.id])}</div>` : ''}
    ${f.perks && f.perks.length ? `<ul>${f.perks.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}</button>`).join('')}</div>`;
}

const ICON = {
  car: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M6 40v-8l6-2 8-10h22l10 10 6 2v8z"/><circle cx="18" cy="42" r="5" fill="#0A0C10"/><circle cx="46" cy="42" r="5" fill="#0A0C10"/><path d="M22 22l-5 8h30l-7-8z"/></svg>',
  home: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M8 30L32 10l24 20"/><path d="M14 26v28h36V26"/><rect x="21" y="32" width="9" height="9"/><rect x="34" y="32" width="9" height="9"/></svg>',
  fleet: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M4 44V22h30v22z"/><path d="M34 30h12l8 8v6H34"/><circle cx="14" cy="46" r="5" fill="#0A0C10"/><circle cx="44" cy="46" r="5" fill="#0A0C10"/><path d="M10 16h30M16 10h30" opacity=".6"/></svg>',
  biz: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M8 54V22h48v32"/><path d="M6 22l6-10h40l6 10"/><rect x="14" y="30" width="14" height="16"/><rect x="34" y="30" width="16" height="24"/></svg>',
  shield: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
};
const WX = {
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="#FFD000" stroke-width="2"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>',
  partly: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2"><circle cx="9" cy="9" r="3.5" stroke="#FFD000"/><path d="M8 19h9a3.5 3.5 0 0 0 0-7 5 5 0 0 0-9.5 1.5A3 3 0 0 0 8 19z" stroke="#c9ced8"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="#c9ced8" stroke-width="2"><path d="M7 18h10a4 4 0 0 0 0-8 6 6 0 0 0-11.3 2A3 3 0 0 0 7 18z"/></svg>',
  rain: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2"><path d="M7 14h10a4 4 0 0 0 0-8 6 6 0 0 0-11.3 2A3 3 0 0 0 7 14z" stroke="#c9ced8"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3" stroke="#7cc4ff"/></svg>',
  storm: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2"><path d="M7 14h10a4 4 0 0 0 0-8 6 6 0 0 0-11.3 2A3 3 0 0 0 7 14z" stroke="#c9ced8"/><path d="M12 15l-2 4h3l-2 4" stroke="#FFD000"/></svg>',
  fog: '<svg viewBox="0 0 24 24" fill="none" stroke="#c9ced8" stroke-width="2"><path d="M4 9h16M6 13h12M4 17h16"/></svg>',
};

const thisCar = () => ({ vehicle: S.vehicle, coverage: S.coverage, addons: S.addons, front_shade: S.front_shade, back_shade: S.back_shade, addon_shades: S.addon_shades });
function answers() {
  if (S.kind === 'auto') return { kind: 'auto', cars: [...S.cars, thisCar()] };
  if (S.kind === 'fleet') return { kind: 'fleet', vehicles: S.fleet.vehicles, windows: S.fleet.windows };
  return { kind: S.kind, counts: S.counts, custom: cleanCustom(S.custom), stories: S.stories, removal: S.removal, after_hours: S.after_hours };
}
function newCar() {
  Object.assign(S, { vehicle: null, coverage: 'full', addons: [], front_shade: null, back_shade: null, addon_shades: {} });
}
const carCount = () => (S.kind === 'auto' ? S.cars.length + 1 : 0);
const priced = () => quote(S.cfg, answers());
const vehicle = () => S.cfg.auto.vehicles.find((v) => v.id === S.vehicle);

// ------------------------------------------------------------------ screens
const screens = {
  kind() {
    return {
      html: `<div class="kicker">INSTANT PRICE</div><h1>What are we tinting?</h1>
        <p class="sub">Your price in under a minute. We come to you.</p>
        <div class="grid one">
          ${[['auto', 'Vehicle', 'Car, truck, SUV, van', ICON.car], ['home', 'Residential', 'Heat, glare, privacy', ICON.home], ['biz', 'Commercial', 'Storefront, office', ICON.biz], ['fleet', 'Fleet', 'Several work vehicles', ICON.fleet]]
            .map(([k, t, s, i]) => `<button type="button" class="tile big ${S.kind === k ? 'on' : ''}" data-kind="${k}">${i}<div><b>${t}</b><span>${s}</span></div></button>`).join('')}
        </div>`,
      ok: !!S.kind,
      wire(root) {
        root.querySelectorAll('[data-kind]').forEach((b) => b.onclick = () => {
          if (S.kind !== b.dataset.kind) { S.kind = b.dataset.kind; S.days = null; if (!films().some((f) => f.id === S.film)) S.film = null; }
          go(1);
        });
      },
    };
  },

  vehicle() {
    return {
      html: `<div class="kicker">${S.cars.length ? 'CAR ' + carCount() + ' · VEHICLE' : 'STEP 1 · VEHICLE'}</div><h1>${S.cars.length ? 'Next vehicle?' : 'What do you drive?'}</h1>
        <div class="grid">${S.cfg.auto.vehicles.map((v) => `<button type="button" class="tile ${S.vehicle === v.id ? 'on' : ''}" data-v="${esc(v.id)}"><b>${esc(v.name)}</b></button>`).join('')}</div>`,
      ok: !!S.vehicle,
      wire(root) {
        root.querySelectorAll('[data-v]').forEach((b) => b.onclick = () => {
          S.vehicle = b.dataset.v;
          S.days = null;
          go(1);
        });
      },
    };
  },

  windows() {
    const c = S.cfg.auto;
    return {
      html: `<div class="kicker">STEP 2 · WINDOWS</div><h1>Which windows?</h1>
        <div class="grid one">
          <button type="button" class="tile ${S.coverage === 'full' ? 'on' : ''}" data-c="full"><b>All sides + back</b><span>Most popular · every window behind the windshield</span></button>
          <button type="button" class="tile ${S.coverage === 'fronts' ? 'on' : ''}" data-c="fronts"><b>2 front doors only</b><span>Match the factory-dark back windows</span></button>
        </div>
        <div class="row-label">Add anything?</div>
        <div class="chips">${c.addons.map((a) => `<button type="button" class="chip ${S.addons.includes(a.id) ? 'on' : ''}" data-a="${esc(a.id)}" aria-pressed="${S.addons.includes(a.id)}">${S.addons.includes(a.id) ? '✓ ' : '+ '}${esc(a.name)}</button>`).join('')}</div>`,
      ok: true,
      wire(root) {
        root.querySelectorAll('[data-c]').forEach((b) => b.onclick = () => { S.coverage = b.dataset.c; S.days = null; render(); });
        root.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => {
          const id = b.dataset.a;
          S.addons = S.addons.includes(id) ? S.addons.filter((x) => x !== id) : [...S.addons, id];
          S.days = null; render();
        });
      },
    };
  },

  shade() {
    const v = vehicle();
    const all = S.cfg.auto.shades;
    const full = S.coverage === 'full';
    // One row per thing being tinted: the windows picked on the last step, then each film add-on.
    const rows = [
      { k: 'front', label: full ? 'Front side windows' : '2 front doors', name: 'front side windows (Florida wants over 28%)' },
      ...(full ? [{ k: 'back', label: 'Back windows', name: `back windows of a ${v ? v.name.toLowerCase() : 'vehicle'}` }] : []),
      ...S.cfg.auto.addons.filter((a) => S.addons.includes(a.id) && !NO_SHADE.includes(a.id))
        .map((a) => ({ k: a.id, label: a.name, name: a.id === 'windshield' ? 'full windshield (Florida only allows tint on the top strip; most go 70%)' : a.name.toLowerCase(), addon: true })),
    ];
    const get = (r) => r.addon ? S.addon_shades[r.k] ?? null : S[r.k + '_shade'];
    const set = (k, val) => {
      const r = rows.find((x) => x.k === k);
      if (r.addon) { if (val == null) delete S.addon_shades[k]; else S.addon_shades[k] = val; } else S[k + '_shade'] = val;
    };
    const row = (r) => `<div class="row-label">${esc(r.label)}</div><div class="shades">${all.map((s) => `<button type="button" class="shade ${get(r) === s ? 'on' : ''}" style="--a:${((100 - s) / 100 * .92).toFixed(2)}" data-k="${esc(r.k)}" data-s="${s}" aria-label="${esc(r.label)} ${s} percent"><span>${s}%</span></button>`).join('')}</div>`;
    const dark = rows.filter((r) => get(r) != null && darkerThanLegal(v, r.k, get(r))).map((r) => r.name);
    const any = rows.some((r) => get(r) != null);
    return {
      html: `<div class="kicker">STEP 3 · SHADE</div><h1>How dark?</h1>
        <p class="sub">Lower % = darker. Not sure? Skip it and we'll help you pick on site.</p>
        ${rows.map(row).join('')}
        ${dark.length ? `<p class="note warn">Heads up: darker than Florida law allows on the ${esc(dark.join(', and the '))}. We can still install it. Medical exemption? Tell us in the notes.</p>` : ''}`,
      ok: true,
      next: any ? 'Next' : 'Skip · help me pick',
      wire(root) {
        root.querySelectorAll('[data-s]').forEach((b) => b.onclick = () => {
          const k = b.dataset.k, s = Number(b.dataset.s);
          const r = rows.find((x) => x.k === k);
          set(k, get(r) === s ? null : s); render();
        });
      },
    };
  },

  glass() {
    const c = S.cfg[S.kind];
    const area = () => c.sizes.reduce((n, s) => n + (S.counts[s.id] || 0) * sqft(s.w, s.h), 0)
      + cleanCustom(S.custom).reduce((n, x) => n + x.n * sqft(x.w, x.h), 0);
    const count = () => c.sizes.reduce((n, s) => n + (S.counts[s.id] || 0), 0) + cleanCustom(S.custom).reduce((n, x) => n + x.n, 0);
    const sq = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');
    const totalLine = () => count() ? `<b>${count()}</b> window${count() === 1 ? '' : 's'} · <b>${sq(area())}</b> sq ft` : 'No windows yet';
    const ctl = (attr, n) => `<div class="ctl"><button type="button" data-d="-1" ${attr} aria-label="Fewer">−</button><output>${n}</output><button type="button" data-d="1" ${attr} aria-label="More">+</button></div>`;
    return {
      html: `<div class="kicker">STEP 1 · WINDOWS</div><h1>Your windows</h1>
        <p class="sub">Priced by the square foot. Tap the closest size, or add your own. We measure on site.</p>
        <div class="steppers">${c.sizes.map((s) => `<div class="stepper"><div><b>${esc(s.name)}</b><span class="dim">about ${s.w}" × ${s.h}" · ${sq(sqft(s.w, s.h))} sq ft</span></div>
          ${ctl(`data-id="${esc(s.id)}"`, S.counts[s.id] || 0)}</div>`).join('')}
        ${S.custom.map((x, i) => `<div class="stepper"><div class="wh">
            <input inputmode="numeric" maxlength="3" data-cw="${i}" value="${x.w || ''}" placeholder="W" aria-label="Width in inches">×<input inputmode="numeric" maxlength="3" data-ch="${i}" value="${x.h || ''}" placeholder="H" aria-label="Height in inches"><span class="dim">in</span>
            <button type="button" class="x" data-cx="${i}" aria-label="Remove this size">&times;</button></div>
          ${ctl(`data-ci="${i}"`, x.n)}</div>`).join('')}</div>
        ${S.custom.length < MAX_CUSTOM ? '<button type="button" class="addcar" id="addsize">+ Add your own size (inches)</button>' : ''}
        <p class="note" id="sqtotal">${totalLine()}</p>`,
      ok: count() > 0,
      wire(root) {
        root.querySelectorAll('[data-d]').forEach((b) => b.onclick = () => {
          const d = Number(b.dataset.d);
          if (b.dataset.id) S.counts[b.dataset.id] = Math.max(0, Math.min(200, (S.counts[b.dataset.id] || 0) + d));
          else { const x = S.custom[Number(b.dataset.ci)]; x.n = Math.max(0, Math.min(200, x.n + d)); }
          S.days = null; render(true);
        });
        const live = () => { $('sqtotal').innerHTML = totalLine(); $('next').disabled = count() === 0; S.days = null; };
        root.querySelectorAll('[data-cw],[data-ch]').forEach((inp) => inp.addEventListener('input', () => {
          const x = S.custom[Number(inp.dataset.cw ?? inp.dataset.ch)];
          x[inp.dataset.cw != null ? 'w' : 'h'] = Number(inp.value.replace(/\D/g, '')) || 0;
          live();
        }));
        root.querySelectorAll('[data-cx]').forEach((b) => b.onclick = () => { S.custom.splice(Number(b.dataset.cx), 1); S.days = null; render(true); });
        const add = root.querySelector('#addsize');
        if (add) add.onclick = () => { S.custom.push({ w: 0, h: 0, n: 1 }); render(true); const ins = root.querySelectorAll('[data-cw]'); ins[ins.length - 1]?.focus(); };
      },
    };
  },

  details() {
    const c = S.cfg[S.kind];
    const yesNo = (key, label, sub) => `<div class="row-label">${label}${sub ? ' <span style="text-transform:none;letter-spacing:0">· ' + sub + '</span>' : ''}</div>
      <div class="chips"><button type="button" class="chip ${!S[key] ? 'on' : ''}" data-yn="${key}" data-v="0">No</button><button type="button" class="chip ${S[key] ? 'on' : ''}" data-yn="${key}" data-v="1">Yes</button></div>`;
    return {
      html: `<div class="kicker">STEP 2 · DETAILS</div><h1>A few details</h1>
        <div class="row-label">How many stories?</div>
        <div class="chips">${[[1, '1 story'], [2, '2 stories'], [3, '3+ stories']].map(([n, t]) => `<button type="button" class="chip ${S.stories === n ? 'on' : ''}" data-st="${n}">${t}</button>`).join('')}</div>
        ${yesNo('removal', 'Old film to remove first?', '')}
        ${S.kind === 'biz' && c.after_hours_pct ? yesNo('after_hours', 'Need it done after hours?', 'so we don\'t interrupt business') : ''}`,
      ok: true,
      wire(root) {
        root.querySelectorAll('[data-st]').forEach((b) => b.onclick = () => { S.stories = Number(b.dataset.st); S.days = null; render(); });
        root.querySelectorAll('[data-yn]').forEach((b) => b.onclick = () => { S[b.dataset.yn] = b.dataset.v === '1'; S.days = null; render(); });
      },
    };
  },

  fleet() {
    const F = S.fleet;
    const row = (k, label, max) => `<div class="stepper"><div><b>${label}</b></div>
      <div class="ctl"><button type="button" data-d="-1" data-k="${k}" aria-label="Fewer">−</button><output>${F[k]}</output><button type="button" data-d="1" data-k="${k}" data-max="${max}" aria-label="More">+</button></div></div>`;
    return {
      html: `<div class="kicker">FLEET</div><h1>Tell us about the fleet</h1>
        <p class="sub">A rough count is fine. We'll look at the vehicles and send you a fleet price before anything is booked for sure.</p>
        <div class="steppers">${row('vehicles', 'How many vehicles?', MAX_FLEET)}${row('windows', 'Windows to tint on each', 20)}</div>`,
      ok: F.vehicles > 0 && F.windows > 0,
      wire(root) {
        root.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => {
          const k = b.dataset.k, max = k === 'vehicles' ? MAX_FLEET : 20;
          F[k] = Math.max(0, Math.min(max, F[k] + Number(b.dataset.d)));
          S.days = null; render();
        });
      },
    };
  },

  film() {
    const fl = films();
    const best = fl.find((f) => f.best);
    return {
      html: `<div class="kicker">FILM</div><h1>${fl.length === 2 ? esc(fl[0].name) + ' or ' + esc(fl[1].name) + '?' : fl.length === 1 ? 'Your film' : 'Pick your film'}</h1>
        <p class="sub">${best ? esc(best.name) + ' is our best. ' : ''}Not sure? Pick one and we'll go over it with you on site.</p>
        ${filmCards(null)}`,
      ok: !!S.film,
      wire(root) {
        root.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { S.film = b.dataset.f; go(1); });
      },
    };
  },

  price() {
    const q = priced();
    if (q.error) return { html: `<p class="err">${esc(q.error)}</p>`, ok: false };
    return {
      html: `<div class="kicker">YOUR PRICE${carCount() > 1 ? ' · ' + carCount() + ' CARS' : ''}</div><h1>${q.estimate ? 'Your estimate' : 'Your price'}</h1>
        ${carCount() > 1 ? `<div class="cars">${[...S.cars, thisCar()].map((c, i) => `<div class="car"><span><b>Car ${i + 1}</b> · ${esc(carName(c))}</span>${i < S.cars.length ? `<button type="button" data-rm="${i}" aria-label="Remove car ${i + 1}">&times;</button>` : ''}</div>`).join('')}</div>` : ''}
        ${filmCards(q)}
        ${q.estimate ? '<p class="est">Estimate from your window sizes. Final price confirmed when we see the glass, before any work starts.</p>' : ''}
        <details class="lines"><summary>What's included</summary><table>${q.lines.map((l) => `<tr><td>${esc(l.desc)}</td><td>${l.varies ? 'Varies' : dollars(l[S.film])}</td></tr>`).join('')}</table></details>
        ${q.lines.some((l) => l.varies) ? '<p class="est">Tint removal is priced per job (1 door, 2 doors, back glass…). We&rsquo;ll confirm it with you before we start.</p>' : ''}
        ${S.kind === 'auto' ? `<div class="warranty">${ICON.shield}<span>Lifetime warranty for as long as you own the vehicle.</span></div>` : ''}
        ${S.kind === 'auto' && carCount() < MAX_CARS ? `<button type="button" class="addcar" id="addcar">+ Add another vehicle</button>` : ''}
        ${S.kind === 'auto' && carCount() > S.cfg.online.one_job_max_cars ? `<p class="note">Weeknights fit up to ${S.cfg.online.one_job_max_cars} cars, so ${carCount()} cars books on a weekend.</p>` : ''}`,
      ok: true,
      next: 'Pick a time',
      wire(root) {
        root.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { S.film = b.dataset.f; render(); });
        const add = root.querySelector('#addcar');
        if (add) add.onclick = () => { S.cars.push(thisCar()); newCar(); S.days = null; S.step = 'vehicle'; render(); $('screen').scrollTop = 0; };
        root.querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => { S.cars.splice(Number(b.dataset.rm), 1); S.days = null; render(true); });
      },
    };
  },

  day() {
    const q = priced();
    const key = daysKey(q);
    if (!S.days || S.daysFor !== key) {
      loadDays(key);
      return { html: '<div class="kicker">STEP · TIME</div><h1>Pick a day</h1><p class="loading">Checking the schedule…</p>', ok: false };
    }
    const sel = S.days.find((d) => d.date === S.date);
    const dayBtn = (d) => {
      const dt = new Date(d.date + 'T12:00:00Z');
      const dw = dt.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short' }).toUpperCase();
      const temp = d.wx ? (d.wx.hi ?? d.wx.lo) : null;
      const wx = d.wx && temp != null ? `${WX[d.wx.icon] || ''}<span>${temp}°${d.wx.rain >= 20 ? ` <span class="rain">${d.wx.rain}%</span>` : ''}</span>` : '';
      const st = d.status === 'open' ? '' : `<div class="st">${d.status === 'full' ? 'Full' : d.status === 'toomany' ? 'Max ' + S.cfg.online.one_job_max_cars : 'Closed'}</div>`;
      return `<button type="button" class="day ${S.date === d.date ? 'on' : ''}" data-day="${d.date}" ${d.status !== 'open' ? 'disabled' : ''}>
        <div class="dw">${dw}</div><div class="dn">${dt.getUTCDate()}</div>${st || `<div class="wx">${wx}</div>`}</button>`;
    };
    let wxLine = '';
    if (sel && sel.wx) {
      const wet = sel.wx.rain >= 50;
      wxLine = `<div class="wxline ${wet ? 'wet' : ''}">${WX[sel.wx.icon] || ''}<span>${esc(sel.wx.text)} · ${sel.wx.hi ?? sel.wx.lo}°${sel.wx.rain ? ' · ' + sel.wx.rain + '% rain' : ''}${wet ? '. We need dry glass, so we\'ll text you if the weather moves us.' : ''}</span></div>`;
    }
    const open = S.days.filter((d) => d.status === 'open');
    return {
      html: `<div class="kicker">STEP · TIME</div><h1>Pick a day</h1>
        ${open.length ? '' : '<p class="err">No open times online right now. Call or text (727) 598-TINT and we\'ll fit you in.</p>'}
        <div class="days" id="days">${S.days.map(dayBtn).join('')}</div>
        ${S.days.some((d) => d.status === 'toomany') ? `<p class="note">Weeknights fit up to ${S.cfg.online.one_job_max_cars} cars. For ${carCount()}, pick a weekend day.</p>` : ''}
        ${sel ? `<div class="row-label">Start time${S.kind === 'fleet' ? '' : ' · about ' + hours(jobMinutes(q)) + ' of work'}</div>
          <div class="times">${sel.times.map((t) => `<button type="button" class="time ${S.time === t.t ? 'on' : ''}" data-time="${t.t}">${esc(t.label)}</button>`).join('')}</div>
          ${instant() ? '' : '<p class="note">This holds the time for you. We\'ll call or text to confirm it.</p>'}${wxLine}`
          : '<p class="note">Tap a day to see open times. Forecast shown for the next 7 days.</p>'}`,
      ok: !!(sel && S.time && sel.times.some((t) => t.t === S.time)),
      wire(root) {
        root.querySelectorAll('[data-day]').forEach((b) => b.onclick = () => {
          S.date = b.dataset.day; S.time = null;
          render(true);
        });
        root.querySelectorAll('[data-time]').forEach((b) => b.onclick = () => { S.time = b.dataset.time; render(true); });
      },
    };
  },

  contact() {
    const q = priced();
    const d = S.days.find((x) => x.date === S.date);
    const t = d && d.times.find((x) => x.t === S.time);
    const c = S.contact;
    return {
      html: `<div class="kicker">LAST STEP</div><h1>Where do we come?</h1>
        <div class="recap">${q.noPrice ? '<b>Fleet quote</b>' : `<b>${dollars(q[S.film])}</b>${q.estimate ? ' est.' : ''}`} · ${esc(fName(S.film))}<br>${esc(dayName(S.date))} · start ${esc(t ? t.label : '')}${instant() ? '' : ' (we confirm)'}</div>
        <form class="form" id="cform" autocomplete="on" onsubmit="return false">
          <div class="two"><label>${S.kind === 'fleet' || S.kind === 'biz' ? 'Name / company' : 'Name'}<input name="name" autocomplete="name" value="${esc(c.name)}" required></label>
          <label>Mobile<input name="phone" type="tel" autocomplete="tel" inputmode="tel" value="${esc(c.phone)}" required></label></div>
          <label>Address we come to<input name="address" autocomplete="street-address" value="${esc(c.address)}" placeholder="Street, city" required></label>
          <label>Email (optional)<input name="email" type="email" autocomplete="email" value="${esc(c.email)}"></label>
          <label>Anything we should know? (optional)<textarea name="notes" placeholder="Gate code, garage available, shade questions…">${esc(c.notes)}</textarea></label>
          <div class="hp" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
        </form>
        <p class="fine">By booking you agree we can call or text this number about your appointment. Msg &amp; data rates may apply. Reply STOP to opt out.</p>
        ${S.error ? `<p class="err">${esc(S.error)}</p>` : ''}`,
      ok: contactOk() && !S.sending,
      next: S.sending ? 'Sending…' : (instant() ? 'Book it' : 'Send request'),
      wire(root) {
        const f = root.querySelector('#cform');
        const sync = () => {
          for (const k of Object.keys(S.contact)) if (f.elements[k]) S.contact[k] = f.elements[k].value;
          $('next').disabled = !contactOk();
        };
        f.addEventListener('input', sync);
        f.addEventListener('change', sync); // phone autofill
      },
      action: submit,
    };
  },

  done() {
    const r = S.result;
    const confirmed = r.status === 'confirmed';
    return {
      html: `<div class="done"><div class="check"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
        <div class="kicker">${confirmed ? 'YOU\'RE BOOKED' : 'REQUEST SENT'}</div>
        <h1>${confirmed ? 'See you soon!' : 'Got it!'}</h1>
        <p class="sub" style="margin:0 0 14px">${confirmed ? 'We\'ll text you the day before to confirm.' : 'Your time is held. We\'ll call or text shortly to confirm it' + (r.kind === 'fleet' ? ' and go over your fleet price.' : '.')}</p>
        <div class="recap" style="text-align:left"><b>${esc(r.price)}</b> · ${esc(fName(S.film))}<br>${esc(r.when)}<br>${esc(r.summary)}</div>
        ${recapLines()}
        <div class="cta"><a class="y" href="sms:7275988468">Text us</a><a class="o" href="/">Back to site</a></div></div>`,
      ok: false, hideBar: true,
    };
  },
};

// The price breakdown on the "Got it" screen, from the same math the server used.
function recapLines() {
  const q = priced();
  if (q.error || q.noPrice) return '';
  return `<table class="recap-lines">${q.lines.map((l) => `<tr><td>${esc(l.desc)}</td><td>${l.varies ? 'Varies' : dollars(l[S.film])}</td></tr>`).join('')}
    <tr class="tot"><td>Total${q.estimate ? ' (estimate)' : ''}${q.lines.some((l) => l.varies) ? ' + removal' : ''}</td><td>${dollars(q[S.film])}</td></tr></table>`;
}

function carName(c) {
  const v = S.cfg.auto.vehicles.find((x) => x.id === c.vehicle);
  return (v ? v.name : 'Vehicle') + (c.coverage === 'fronts' ? ', 2 front doors' : '');
}
// Same length the server holds: cars x time per car (fleet too), residential/commercial from the sq ft.
function jobMinutes(q) { return q.kind === 'auto' ? carCount() * S.cfg.online.car_minutes : q.minutes; }
function daysKey(q) {
  const count = q.kind === 'fleet' ? S.fleet.vehicles : carCount();
  return 'kind=' + q.kind + '&count=' + count + '&minutes=' + (q.minutes || 0);
}
function hours(min) { const h = min / 60; return (Number.isInteger(h) ? h : h.toFixed(1)) + ' hour' + (h === 1 ? '' : 's'); }
function dayName(s) { return new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' }); }
function contactOk() {
  const c = S.contact;
  return c.name.trim().length > 1 && c.phone.replace(/\D/g, '').length >= 10 && c.address.trim().length >= 6;
}

async function loadDays(key) {
  if (loadDays.busy === key) return;
  loadDays.busy = key;
  try {
    const res = await fetch('/api/book/days?' + key);
    const data = await res.json();
    S.days = data.days || []; S.daysFor = key;
    const d = S.days.find((x) => x.date === S.date);
    if (!d || d.status !== 'open') { S.date = null; S.time = null; }
    else if (!d.times.some((t) => t.t === S.time)) S.time = null;
  } catch {
    S.days = []; S.daysFor = key;
  }
  loadDays.busy = '';
  if (S.step === 'day') render();
}

async function submit() {
  if (preview && !S.cfg.online.enabled) { S.error = 'Preview only: online booking is turned off in SETUP.'; render(); return; }
  S.sending = true; S.error = ''; render();
  const f = $('cform');
  try {
    const res = await fetch('/api/book', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers: answers(), film: S.film, date: S.date, start: S.time, ...S.contact, website: f ? f.elements.website.value : '' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      S.error = data.error || 'Something went wrong. Please call or text (727) 598-TINT.';
      if (data.refresh) { S.days = null; S.time = null; S.sending = false; S.step = 'day'; render(); return; }
    } else {
      S.result = data; S.step = 'done';
    }
  } catch {
    S.error = 'No connection. Please try again, or call or text (727) 598-TINT.';
  }
  S.sending = false;
  render();
}

// ------------------------------------------------------------------ frame
function go(dir) {
  if (dir < 0 && S.step === 'vehicle' && S.cars.length) {
    Object.assign(S, S.cars.pop()); S.days = null; S.step = 'price'; S.error = ''; render(); return;
  }
  const f = flow();
  const i = f.indexOf(S.step);
  S.step = f[Math.max(0, Math.min(f.length - 1, i + dir))];
  S.error = '';
  render();
  $('screen').scrollTop = 0;
}

function render(keepScroll) {
  const scr = $('screen');
  const keep = keepScroll ? { y: scr.scrollTop, x: (scr.querySelector('#days') || {}).scrollLeft } : null;
  const s = screens[S.step]();
  const banner = !S.cfg.online.enabled ? '<div class="banner">Preview: online booking is OFF. Customers can\'t see this yet.</div>' : '';
  scr.innerHTML = (S.step !== 'done' ? banner : '') + s.html;
  if (s.wire) s.wire(scr);
  if (keep) { scr.scrollTop = keep.y; const d = scr.querySelector('#days'); if (d && keep.x) d.scrollLeft = keep.x; }
  else { const on = scr.querySelector('.day.on'); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' }); }
  const f = flow();
  const i = f.indexOf(S.step);
  $('meter').innerHTML = f.slice(0, -1).map((_, n) => `<i class="${n <= i ? 'on' : ''}"></i>`).join('');
  $('bar').style.display = s.hideBar ? 'none' : '';
  $('back').style.visibility = i > 0 ? 'visible' : 'hidden';
  $('next').textContent = s.next || 'Next';
  $('next').disabled = !s.ok;
  $('next').onclick = s.action || (() => go(1));
}

function closed() {
  $('screen').innerHTML = `<div class="done"><div class="kicker">ONLINE BOOKING</div><h1>Coming soon</h1>
    <p class="sub" style="margin:0">Instant prices are almost ready. For now, call or text and we'll quote you fast.</p>
    <div class="cta"><a class="y" href="tel:7275988468">Call</a><a class="o" href="sms:7275988468">Text</a><a class="o" href="contact.html">Quote form</a></div></div>`;
  $('bar').style.display = 'none';
}

$('back').onclick = () => go(-1);

(async () => {
  try {
    const res = await fetch('/api/book/config', { cache: 'no-store' });
    S.cfg = await res.json();
  } catch {
    closed(); return;
  }
  if (!S.cfg.online.enabled && !preview) { closed(); return; }
  const k = new URLSearchParams(location.search).get('kind');
  if (FLOWS[k]) { S.kind = k; S.step = FLOWS[k][1]; }
  render();
})();
