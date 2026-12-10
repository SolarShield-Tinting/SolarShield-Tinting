// SolarShield Dispatch: day route planner. Tap a day on the board.
// Jobs stay inside their arrival windows (morning, then afternoon, then evening); inside a window
// the order is picked by the mode: shortest total drive, farthest first, or closest first.
// Distances are straight-line x1.25, so "about"; Google Maps does the real turn-by-turn.
(() => {
  'use strict';
  const { api, toast, esc, openDrawer, fmtDay, fmtTime, SLOT_LABEL } = window.SSD;
  const $ = (id) => document.getElementById(id);
  const GROUP = { morning: 0, allday: 0, afternoon: 1, evening: 2 };
  const MODES = [['short', 'Shortest drive'], ['far', 'Farthest first'], ['near', 'Closest first']];
  let data = null, mode = 'short';

  function miles(a, b) {
    if (!a || !b || a.lat == null || b.lat == null) return null;
    const R = 3958.8, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h)) * 1.25;
  }
  const driveMin = (mi) => Math.round(mi / 35 * 60);
  const hasPt = (j) => j.lat != null && j.lng != null;
  function groupOf(j) {
    if (j.start_time) { const h = Number(j.start_time.slice(0, 2)); return h < 12 ? 0 : h < 17 ? 1 : 2; }
    return GROUP[j.slot] ?? 0;
  }

  function pathCost(start, list) {
    let cost = 0, cur = start;
    for (const j of list) { const d = cur ? miles(cur, j) : 0; cost += d || 0; cur = j; }
    return cost;
  }
  function* perms(arr) {
    if (arr.length <= 1) { yield arr.slice(); return; }
    for (let i = 0; i < arr.length; i++) {
      const rest = arr.slice(0, i).concat(arr.slice(i + 1));
      for (const p of perms(rest)) yield [arr[i], ...p];
    }
  }
  function shortest(start, list) {
    if (list.length <= 7) {
      let best = null, bestCost = Infinity;
      for (const p of perms(list)) { const c = pathCost(start, p); if (c < bestCost) { bestCost = c; best = p; } }
      return best || [];
    }
    const left = list.slice(), out = [];
    let cur = start || left[0];
    while (left.length) {
      left.sort((a, b) => miles(cur, a) - miles(cur, b));
      cur = left.shift(); out.push(cur);
    }
    return out;
  }

  function plan() {
    const home = data.home && data.home.lat != null ? data.home : null;
    const jobs = data.jobs.filter((j) => j.status !== 'cancelled');
    const groups = [[], [], []];
    jobs.forEach((j) => groups[groupOf(j)].push(j));
    const out = [];
    let cur = home, timed = false;
    for (const g of groups) {
      if (!g.length) continue;
      const pts = g.filter(hasPt), noPt = g.filter((j) => !hasPt(j));
      let ordered;
      if (mode === 'saved') ordered = g.slice().sort((a, b) => (a.route_pos ?? 99) - (b.route_pos ?? 99));
      else if (g.some((j) => j.start_time)) { timed = true; ordered = g.slice().sort((a, b) => (a.start_time || '99').localeCompare(b.start_time || '99')); }
      else if (mode === 'far' && home) ordered = pts.sort((a, b) => miles(home, b) - miles(home, a)).concat(noPt);
      else if (mode === 'near' && home) ordered = pts.sort((a, b) => miles(home, a) - miles(home, b)).concat(noPt);
      else ordered = shortest(cur, pts).concat(noPt);
      for (const j of ordered) { out.push(j); if (hasPt(j)) cur = j; }
    }
    return { stops: out, home, timed };
  }

  function mapsUrl(home, stops) {
    const addr = stops.filter((j) => j.address).map((j) => j.address).slice(0, 10);
    if (!addr.length) return null;
    const p = new URLSearchParams({ api: '1', travelmode: 'driving', destination: addr[addr.length - 1] });
    if (home && home.address) p.set('origin', home.address);
    if (addr.length > 1) p.set('waypoints', addr.slice(0, -1).join('|'));
    return 'https://www.google.com/maps/dir/?' + p.toString();
  }

  function render() {
    const { stops, home, timed } = plan();
    const hasSaved = data.jobs.some((j) => j.route_pos != null);
    let cur = home, total = 0;
    const rows = stops.map((j, i) => {
      const d = cur && hasPt(j) ? miles(cur, j) : null;
      if (d != null) total += d;
      if (hasPt(j)) cur = j;
      const leg = d != null ? `${d < 10 ? d.toFixed(1) : Math.round(d)} mi · ~${driveMin(d)} min` : (hasPt(j) ? 'start' : (j.address ? 'not on map' : 'no address'));
      return `<li class="rt-stop ${j.status}" data-booking="${j.id}">
        <span class="rt-n">${i + 1}</span>
        <div class="rt-main"><b>${esc(j.name)}</b>
          <span>${esc(j.start_time ? fmtTime(j.start_time) : SLOT_LABEL[j.slot] || '')}${j.status === 'pending' ? ' · needs OK' : ''}${j.status === 'done' ? ' · done' : ''} · ${esc(j.address || 'no address')}</span></div>
        <span class="rt-leg">${esc(leg)}</span></li>`;
    }).join('');
    const back = home && cur && cur !== home ? miles(cur, home) : null;
    if (back != null) total += back;
    const url = mapsUrl(home, stops);
    const wx = data.wx;
    $('drawer-body').innerHTML = `
      <div class="d-kicker">ROUTE · ${esc(fmtDay(data.date, { weekday: 'long', month: 'short', day: 'numeric' }).toUpperCase())}</div>
      <div class="d-title">${stops.length} stop${stops.length === 1 ? '' : 's'}${total ? ` · ~${Math.round(total)} mi` : ''}</div>
      ${wx ? `<p class="rt-wx ${wx.rain >= 50 ? 'wet' : ''}">${esc(wx.text)} · ${esc(wx.hi ?? wx.lo)}°${wx.rain ? ' · ' + esc(wx.rain) + '% rain' : ''}</p>` : ''}
      <div class="seg rt-modes">${MODES.map(([k, t]) => `<button type="button" data-m="${k}" class="${mode === k ? 'on' : ''}">${t}</button>`).join('')}${hasSaved ? `<button type="button" data-m="saved" class="${mode === 'saved' ? 'on' : ''}">Saved</button>` : ''}</div>
      ${!home ? '<p class="s-hint warn">Add your route start in SETUP so the order starts from home.</p>' : ''}
      ${timed ? '<p class="s-hint">Jobs with a set time stay in time order.</p>' : ''}
      ${stops.length ? `<ol class="rt-list">${rows}</ol>` : '<p class="empty">No jobs this day.</p>'}
      ${back != null ? `<p class="s-hint">Back to start: ~${Math.round(back)} mi · ~${driveMin(back)} min</p>` : ''}
      <div class="d-actions">
        ${url ? `<a class="btn-yellow" href="${esc(url)}" target="_blank" rel="noopener">OPEN IN GOOGLE MAPS</a>` : ''}
        ${stops.length > 1 && mode !== 'saved' ? '<button type="button" class="btn-line" id="rt-save">Save this order</button>' : ''}
      </div>
      <p class="s-hint">Distances are rough (as the crow flies + 25%). Maps gives the real drive.</p>`;
    $('drawer-body').querySelectorAll('[data-m]').forEach((b) => b.onclick = () => { mode = b.dataset.m; render(); });
    $('drawer-body').querySelectorAll('.rt-stop').forEach((li) => li.onclick = () => {
      const j = data.jobs.find((x) => x.id === Number(li.dataset.booking));
      if (j) window.SSD.openBookingFromRoute ? window.SSD.openBookingFromRoute(j) : null;
    });
    $('rt-save')?.addEventListener('click', async () => {
      await api('route', { method: 'POST', body: { date: data.date, order: stops.map((j) => j.id) } });
      stops.forEach((j, i) => { j.route_pos = i + 1; });
      mode = 'saved'; toast('Order saved'); render();
    });
  }

  async function openRoute(date) {
    openDrawer(`<div class="d-kicker">ROUTE</div><div class="d-title">${esc(fmtDay(date, { weekday: 'long', month: 'short', day: 'numeric' }))}</div><p class="empty">Finding addresses on the map…</p>`);
    try {
      data = await api('route?date=' + encodeURIComponent(date));
      mode = data.jobs.some((j) => j.route_pos != null) ? 'saved' : 'short';
      render();
    } catch { /* api() already showed the error */ }
  }

  window.SSD.openRoute = openRoute;
})();
