// SolarShield Dispatch: SETUP sheet. Prices, weekly hours, days off, online booking switches,
// route start, and push notifications. One SAVE for everything; sections fold so each fits a phone.
(() => {
  'use strict';
  const { api, toast, esc } = window.SSD;
  const $ = (id) => document.getElementById(id);
  const DAYS = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']];
  let cfg = null, home = null, push = null, dirty = false, open = 'online', homeDraft = null;

  const hrs = (m) => String(Math.round(m / 60 * 100) / 100);
  // Half-hour steps from 6am to 11:30pm, shown as "5:30 pm" (no AM/PM mixups on small screens).
  const TIMES = [];
  for (let m = 6 * 60; m < 24 * 60; m += 30) {
    const h = Math.floor(m / 60), mm = m % 60;
    TIMES.push([String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0'), ((h + 11) % 12 + 1) + ':' + String(mm).padStart(2, '0') + (h < 12 ? ' am' : ' pm')]);
  }
  const timeSel = (path, v, disabled) => {
    const opts = TIMES.some(([k]) => k === v) ? TIMES : [[v, v], ...TIMES];
    return `<select data-path="${path}" data-kind="time" ${disabled ? 'disabled' : ''}>${opts.map(([k, t]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  };
  const num = (v) => Number(String(v).replace(/[$,%\s]/g, ''));

  async function openSetup() {
    const el = $('setup');
    el.classList.remove('hidden');
    el.innerHTML = '<div class="s-wrap"><p class="empty">Loading…</p></div>';
    try {
      const [s, p] = await Promise.all([api('settings'), api('push').catch(() => ({ ready: false, devices: 0 }))]);
      cfg = s.config; home = s.home; push = p; dirty = false; homeDraft = null;
      render();
    } catch { closeSetup(); }
  }
  function closeSetup() {
    if (dirty && !confirm('Leave without saving your changes?')) return;
    $('setup').classList.add('hidden');
    dirty = false;
  }

  function section(id, title, sub, body) {
    return `<details class="s-sec" data-sec="${id}" ${open === id ? 'open' : ''}>
      <summary><b>${title}</b><span>${sub}</span></summary><div class="s-body">${body}</div></details>`;
  }
  const money = (path, v) => `<input class="s-num" inputmode="decimal" data-path="${path}" data-kind="money" value="${esc(v)}">`;
  const pct = (path, v) => `<input class="s-num" inputmode="numeric" data-path="${path}" data-kind="int" value="${esc(v)}">`;
  const hours = (path, v) => `<input class="s-num" inputmode="decimal" data-path="${path}" data-kind="hours" value="${esc(hrs(v))}">`;
  const name = (path, v) => `<input class="s-name" data-path="${path}" data-kind="text" maxlength="40" value="${esc(v)}">`;

  // ---- films: each category (vehicle / residential / commercial) has its own list, 1-4 films.
  // Every price row has one price per film, under the film's id.
  const MAX_FILMS = 4;
  const rowsOf = (k) => (k === 'auto' ? [...cfg.auto.vehicles, cfg.auto.fronts_only, ...cfg.auto.addons] : [cfg[k].per_sqft]);
  const cols = (k) => `style="grid-template-columns:minmax(0,1fr) repeat(${cfg[k].films.length},${cfg[k].films.length > 2 ? 56 : 64}px) 52px"`;
  const filmHead = (k, first, hrs = true) => `<div class="s-th" ${cols(k)}><span>${first}</span>${cfg[k].films.map((f) => `<span>${esc(f.name)}</span>`).join('')}<span>${hrs ? 'Hours' : ''}</span></div>`;
  const filmPrices = (k, path, row) => cfg[k].films.map((f) => money(`${path}.${f.id}`, row[f.id] ?? 0)).join('');
  const filmNames = (k) => cfg[k].films.map((f) => f.name).join(' / ');
  const sqNames = (k) => cfg[k].films.map((f) => f.name + ' $' + cfg[k].per_sqft[f.id]).join(' · ') + ' /sq ft';
  function filmEditor(k) {
    const fl = cfg[k].films;
    return `<div class="s-label">Films offered</div>
      <div class="s-films">${fl.map((f, i) => `<div class="s-film">
        <div class="s-film-top">
          <input class="s-name" data-path="${k}.films.${i}.name" data-kind="text" maxlength="24" value="${esc(f.name)}" aria-label="Film name">
          <button type="button" class="s-one ${f.best ? 'on' : ''}" data-best="${k}:${i}" title="Shows a BEST tag">${f.best ? '★ Best' : 'Best?'}</button>
          <button type="button" class="s-x" data-rmfilm="${k}:${i}" ${fl.length < 2 ? 'disabled' : ''} aria-label="Remove ${esc(f.name)}">&times;</button>
        </div>
        ${[0, 1, 2].map((j) => `<input class="s-perk" data-path="${k}.films.${i}.perks.${j}" data-kind="text" maxlength="50" placeholder="Selling point ${j + 1}" value="${esc((f.perks || [])[j] || '')}">`).join('')}
      </div>`).join('')}</div>
      ${fl.length < MAX_FILMS ? `<button type="button" class="btn-line s-addfilm" data-addfilm="${k}">+ Add a film</button>` : ''}
      <p class="s-hint">Customers see these films, their selling points and a price for each. Up to ${MAX_FILMS}.${k === 'auto' ? ' Fleet requests use these films too.' : ''}</p>`;
  }
  function addFilm(k) {
    const fl = cfg[k].films;
    if (fl.length >= MAX_FILMS) return;
    let id;
    do { id = 'f_' + Math.random().toString(36).slice(2, 8); } while (fl.some((f) => f.id === id) || id.length < 6);
    fl.push({ id, name: 'New film', perks: [], best: false });
    // start each row at its highest current price; he types the real ones
    for (const r of rowsOf(k)) r[id] = Math.max(0, ...fl.filter((f) => f.id !== id).map((f) => Number(r[f.id]) || 0));
  }
  function removeFilm(k, i) {
    const fl = cfg[k].films;
    if (fl.length < 2) return;
    if (!confirm(`Remove ${fl[i].name}? Its prices go too.`)) return;
    const [gone] = fl.splice(i, 1);
    for (const r of rowsOf(k)) delete r[gone.id];
  }

  function render() {
    const c = cfg;
    const on = c.online;
    const openDays = DAYS.filter(([d]) => c.hours[d].open).map(([, t]) => t).join(', ') || 'closed';

    const onlineBody = `
      <div class="s-toggle"><span>Customers can price + book online</span>
        <button type="button" class="sw ${on.enabled ? 'on' : ''}" data-flip="online.enabled" aria-pressed="${on.enabled}"><i></i></button></div>
      <div class="s-label">Car bookings</div>
      <div class="seg s-seg"><button type="button" data-set="online.auto_confirm" data-v="false" class="${!on.auto_confirm ? 'on' : ''}">I OK each one</button>
        <button type="button" data-set="online.auto_confirm" data-v="true" class="${on.auto_confirm ? 'on' : ''}">Book instantly</button></div>
      <p class="s-hint">Fleet, residential and commercial always come in as requests you OK. They hold their time until you OK or turn them down.</p>
      <div class="s-grid2">
        <label>Hours per car${hours('online.car_minutes', on.car_minutes)}</label>
        <label>Travel after each job (min)${pct('online.travel_min', on.travel_min)}</label>
        <label>Notice needed (min)${pct('online.lead_min', on.lead_min)}</label>
        <label>Max cars on 1-customer days${pct('online.one_job_max_cars', on.one_job_max_cars)}</label>
        <label>Book up to (days ahead)${pct('online.days_ahead', on.days_ahead)}</label>
      </div>
      <a class="btn-line s-preview" href="/quote?preview" target="_blank" rel="noopener">See the customer page</a>`;

    const hoursBody = `
      <div class="s-hours">${DAYS.map(([d, t]) => {
        const h = c.hours[d];
        return `<div class="s-day ${h.open ? '' : 'off'}">
          <button type="button" class="sw small ${h.open ? 'on' : ''}" data-flip="hours.${d}.open" aria-label="${t} open"><i></i></button>
          <b>${t}</b>
          ${timeSel(`hours.${d}.start`, h.start, !h.open)}
          <span>last start</span>
          ${timeSel(`hours.${d}.end`, h.end, !h.open)}
          <button type="button" class="s-one ${h.one_job ? 'on' : ''}" data-flip="hours.${d}.one_job" ${h.open ? '' : 'disabled'} title="Only one customer this day">${h.one_job ? '1 customer' : 'Any number'}</button>
        </div>`;
      }).join('')}</div>
      <p class="s-hint">Customers pick a start time every 30 min, from the first time up to the last start (jobs can run past it). Each car holds your "hours per car", plus travel after the job. <b>1 customer</b> days take one booking with up to your max cars.</p>
      <div class="s-label">Days off</div>
      <div class="s-off"><input type="date" id="off-date"><button type="button" class="btn-line" id="off-add">Add</button></div>
      <div class="s-chips">${c.days_off.length ? c.days_off.map((d) => `<button type="button" class="s-chip" data-off="${d}">${esc(window.SSD.fmtDay(d, { weekday: 'short', month: 'short', day: 'numeric' }))} ✕</button>`).join('') : '<span class="s-hint">None</span>'}</div>`;

    const a = c.auto;
    const autoBody = `
      ${filmEditor('auto')}
      <div class="s-label">Prices</div>
      <div class="s-table">${filmHead('auto', '')}
        ${a.vehicles.map((v, i) => `<div class="s-tr" ${cols('auto')}>${name(`auto.vehicles.${i}.name`, v.name)}${filmPrices('auto', `auto.vehicles.${i}`, v)}${hours(`auto.vehicles.${i}.minutes`, v.minutes)}</div>`).join('')}
        <div class="s-tr" ${cols('auto')}><span class="s-fixed">2 front doors only</span>${filmPrices('auto', 'auto.fronts_only', a.fronts_only)}${hours('auto.fronts_only.minutes', a.fronts_only.minutes)}</div>
      </div>
      <div class="s-label">Add-ons</div>
      <div class="s-table">${filmHead('auto', '')}
        ${a.addons.map((x, i) => `<div class="s-tr" ${cols('auto')}>${name(`auto.addons.${i}.name`, x.name)}${x.id === 'removal' ? `<span class="s-varies" style="grid-column:span ${a.films.length}">Varies per job</span>` : filmPrices('auto', `auto.addons.${i}`, x)}${hours(`auto.addons.${i}.minutes`, x.minutes)}</div>`).join('')}
      </div>
      <label class="s-wide">Shades offered (%)<input data-path="auto.shades" data-kind="list" value="${esc(a.shades.join(', '))}"></label>
      <p class="s-hint">Booking time per car comes from Online booking (hours per car), not this Hours column.</p>
      <p class="s-hint">Every shade shows on every window. Customers get a heads-up when a pick is darker than Florida allows (fronts must be over 28%).</p>`;

    const glass = (k) => {
      const g = c[k];
      return `${filmEditor(k)}
      <div class="s-label">Price per square foot</div>
      <div class="s-table">${filmHead(k, '', false)}
        <div class="s-tr" ${cols(k)}><span class="s-fixed">$ / sq ft</span>${filmPrices(k, `${k}.per_sqft`, g.per_sqft)}<span></span></div>
      </div>
      <div class="s-label">Window sizes customers can tap</div>
      <div class="s-table"><div class="s-th s-sz"><span></span><span>W in</span><span>H in</span><span>Sq ft</span></div>
        ${g.sizes.map((s, i) => `<div class="s-tr s-sz">${name(`${k}.sizes.${i}.name`, s.name)}${pct(`${k}.sizes.${i}.w`, s.w)}${pct(`${k}.sizes.${i}.h`, s.h)}<span class="s-fixed s-sq">${Math.round(s.w * s.h / 144 * 10) / 10}</span></div>`).join('')}
      </div>
      <p class="s-hint">Customers can also type their own width × height. Price = sq ft × your rate for the film they pick.</p>
      <div class="s-grid2">
        <label>2 stories (+%)${pct(`${k}.story2_pct`, g.story2_pct)}</label>
        <label>3+ stories (+%)${pct(`${k}.story3_pct`, g.story3_pct)}</label>
        <label>Old film removal ($ / window)${money(`${k}.removal`, g.removal)}</label>
        <label>Job minimum ($)${money(`${k}.minimum`, g.minimum)}</label>
        <label>Minutes per sq ft (for booking)<input class="s-num" inputmode="decimal" data-path="${k}.min_per_sqft" data-kind="money" value="${esc(g.min_per_sqft)}"></label>
        ${k === 'biz' ? `<label>After hours (+%)${pct('biz.after_hours_pct', g.after_hours_pct)}</label>` : ''}
      </div>
      <p class="s-hint">Customers see these as an estimate; you confirm the final price on site.</p>`;
    };

    const pushBody = !push.ready
      ? '<p class="s-hint">Notifications switch on when the site update goes live.</p>'
      : `<p class="s-hint">${push.devices ? `On for ${push.devices} device${push.devices === 1 ? '' : 's'}.` : 'Not on yet.'} You'll get: new online bookings, new quote requests, and a 7am "today's jobs" heads-up.</p>
        <div class="d-actions"><button type="button" class="btn-yellow" id="push-on">TURN ON FOR THIS PHONE</button>
        ${push.devices ? '<button type="button" class="btn-line" id="push-test">Send a test</button>' : ''}</div>
        <p class="s-hint" id="push-help">${iosNotInstalled() ? 'iPhone: tap Share, then <b>Add to Home Screen</b>. Open SS Dispatch from your home screen and turn this on there.' : ''}</p>`;

    const keep = $('setup').querySelector('.s-list')?.scrollTop || 0;
    $('setup').innerHTML = `<div class="s-wrap">
      <div class="s-head"><h2>SETUP</h2><button type="button" class="close s-close" id="s-close" aria-label="Close">&times;</button></div>
      <div class="s-list">
        ${section('online', 'ONLINE BOOKING', on.enabled ? (on.auto_confirm ? 'On · books instantly' : 'On · you OK each one') : 'Off', onlineBody)}
        ${section('hours', 'HOURS + DAYS OFF', esc(openDays), hoursBody)}
        ${section('auto', 'VEHICLE PRICES', esc(filmNames('auto')), autoBody)}
        ${section('home', 'RESIDENTIAL PRICES', esc(sqNames('home')), glass('home'))}
        ${section('biz', 'COMMERCIAL PRICES', esc(sqNames('biz')), glass('biz'))}
        ${section('route', 'ROUTE START', home.address ? (home.lat != null ? 'Set' : 'Address not found on map') : 'Not set',
          `<label class="s-wide">Where your day starts (home or shop). Never shown to customers.<input id="home-addr" value="${esc(homeDraft ?? home.address ?? '')}" placeholder="Street, city"></label>
           ${home.address && home.lat == null ? '<p class="s-hint warn">Couldn\'t find that on the map. Try adding the city and ZIP.</p>' : ''}`)}
        ${section('push', 'NOTIFICATIONS', push.devices ? 'On' : 'Off', pushBody)}
      </div>
      <div class="s-save"><button type="button" class="btn-yellow" id="s-save" ${dirty ? '' : 'disabled'}>SAVE</button></div>
    </div>`;
    $('setup').querySelector('.s-list').scrollTop = keep;
    wire();
  }

  function setPath(path, value) {
    const keys = path.split('.');
    let o = cfg;
    for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]];
    o[keys[keys.length - 1]] = value;
  }
  function getPath(path) { return path.split('.').reduce((o, k) => o[k], cfg); }
  function markDirty() { dirty = true; const b = $('s-save'); if (b) b.disabled = false; }

  function wire() {
    const root = $('setup');
    $('s-close').onclick = closeSetup;
    root.querySelectorAll('.s-sec').forEach((d) => d.addEventListener('toggle', () => {
      if (d.open) { open = d.dataset.sec; root.querySelectorAll('.s-sec').forEach((o) => { if (o !== d) o.open = false; }); }
    }));
    root.querySelectorAll('[data-flip]').forEach((b) => b.onclick = () => { setPath(b.dataset.flip, !getPath(b.dataset.flip)); markDirty(); render(); });
    root.querySelectorAll('[data-set]').forEach((b) => b.onclick = () => { setPath(b.dataset.set, b.dataset.v === 'true'); markDirty(); render(); });
    root.querySelectorAll('[data-path]').forEach((inp) => inp.addEventListener(inp.tagName === 'SELECT' ? 'change' : 'input', () => {
      const k = inp.dataset.kind; let v = inp.value;
      if (k === 'money' || k === 'int') v = num(v);
      else if (k === 'hours') v = Math.round(num(v) * 60);
      else if (k === 'list') v = v.split(/[,\s]+/).map(Number).filter((n) => n > 0);
      if ((k === 'money' || k === 'int' || k === 'hours') && !Number.isFinite(v)) return;
      setPath(inp.dataset.path, v); markDirty();
    }));
    $('home-addr')?.addEventListener('input', (e) => { homeDraft = e.target.value; markDirty(); });
    $('off-add')?.addEventListener('click', () => {
      const d = $('off-date').value;
      if (!d) return;
      if (!cfg.days_off.includes(d)) cfg.days_off = [...cfg.days_off, d].sort();
      markDirty(); render();
    });
    root.querySelectorAll('[data-off]').forEach((b) => b.onclick = () => { cfg.days_off = cfg.days_off.filter((d) => d !== b.dataset.off); markDirty(); render(); });
    root.querySelectorAll('[data-addfilm]').forEach((b) => b.onclick = () => { addFilm(b.dataset.addfilm); markDirty(); render(); });
    root.querySelectorAll('[data-rmfilm]').forEach((b) => b.onclick = () => {
      const [k, i] = b.dataset.rmfilm.split(':'); removeFilm(k, Number(i)); markDirty(); render();
    });
    root.querySelectorAll('[data-best]').forEach((b) => b.onclick = () => {
      const [k, i] = b.dataset.best.split(':');
      const was = cfg[k].films[i].best;
      cfg[k].films.forEach((f, n) => { f.best = !was && n === Number(i); });
      markDirty(); render();
    });
    $('s-save').onclick = save;
    $('push-on')?.addEventListener('click', enablePush);
    $('push-test')?.addEventListener('click', async () => {
      const r = await api('push/test', { method: 'POST' });
      toast(r.sent ? 'Test sent' : 'Nothing sent. Turn it on for this phone again.', !r.sent);
    });
  }

  async function save() {
    $('s-save').disabled = true;
    try {
      const body = { config: cfg, home_address: homeDraft ?? home.address ?? '' };
      const s = await api('settings', { method: 'PUT', body });
      cfg = s.config; home = s.home; dirty = false; homeDraft = null;
      toast(home.address && home.lat == null ? 'Saved, but the route start wasn\'t found on the map' : 'Saved', home.address && home.lat == null);
      render();
    } catch { $('s-save').disabled = false; }
  }

  function iosNotInstalled() {
    return /iPhone|iPad/.test(navigator.userAgent) && !window.navigator.standalone && !matchMedia('(display-mode: standalone)').matches;
  }
  function keyBytes(b64) {
    const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
    return Uint8Array.from(s, (ch) => ch.charCodeAt(0));
  }
  async function enablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      $('push-help').innerHTML = iosNotInstalled()
        ? 'iPhone: tap Share, then <b>Add to Home Screen</b>. Open SS Dispatch from your home screen and turn this on there.'
        : 'This browser can\'t do notifications. Try Chrome or Safari on your phone.';
      return;
    }
    // Ask first, straight from the tap (iPhone requires that).
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Notifications are blocked for this app in your phone settings', true); return; }
    try {
      const reg = await navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' });
      await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(push.key) });
      await api('push/subscribe', { method: 'POST', body: sub.toJSON() });
      push = await api('push');
      toast('Notifications on');
      render();
    } catch (err) {
      toast('Couldn\'t turn on notifications', true);
    }
  }

  window.SSD.openSetup = openSetup;
})();
