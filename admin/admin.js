// SolarShield Dispatch — owner admin (requests inbox + booking board).
// Everything a customer typed is untrusted: it only ever reaches the page through esc().
(() => {
  'use strict';

  const TZ = 'America/New_York';
  const SERVICES = ['Automotive Tint', 'Residential Tint', 'Commercial Tint', 'Fleet Tint', 'Windshield Tint', 'Removal and Retint'];
  const SLOT_LABEL = { morning: 'Morning', afternoon: 'Afternoon', allday: 'All day', flexible: 'Flexible' };
  const STATUS_LABEL = { new: 'New', contacted: 'Contacted', booked: 'Booked', lost: 'Lost', archived: 'Archived' };
  const DOW = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

  const state = {
    reqFilter: 'open',
    view: 'week',
    anchor: todayStr(),
    requests: [],
    bookings: [],
  };

  const $ = (id) => document.getElementById(id);

  // ------------------------------------------------------------ helpers
  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function todayStr() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }
  function toDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); }
  function toStr(d) { return d.toISOString().slice(0, 10); }
  function addDays(s, n) { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return toStr(d); }
  function mondayOf(s) { const d = toDate(s); const wd = (d.getUTCDay() + 6) % 7; return addDays(s, -wd); }
  function fmtDay(s, opts) { return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(toDate(s)); }
  function fmtStamp(iso) {
    const d = new Date(iso);
    const mins = Math.round((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + 'm ago';
    if (mins < 60 * 18) return Math.round(mins / 60) + 'h ago';
    return new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
  }
  function fmtTime(t) {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    return ((h + 11) % 12 + 1) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? 'a' : 'p');
  }
  function svcClass(s) {
    s = String(s || '');
    if (/fleet/i.test(s)) return 'svc-fleet';
    if (/resid/i.test(s)) return 'svc-res';
    if (/commer/i.test(s)) return 'svc-comm';
    return 'svc-auto';
  }
  function shortSvc(s) { return String(s || '').replace(/\s*Tint$/i, ''); }
  function ticketNo(id) { return '#' + String(id).padStart(4, '0'); }
  function telHref(p) { return 'tel:' + String(p || '').replace(/[^\d+]/g, ''); }
  function smsHref(p) { return 'sms:' + String(p || '').replace(/[^\d+]/g, ''); }
  function wish(r) {
    if (!r.preferred_date) return r.preferred_time && r.preferred_time !== 'flexible' ? SLOT_LABEL[r.preferred_time] : 'Any day';
    return fmtDay(r.preferred_date, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + (SLOT_LABEL[r.preferred_time] || 'Flexible');
  }

  function toast(msg, err) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.toggle('err', !!err);
    t.classList.remove('hidden');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  async function api(path, opts = {}) {
    const res = await fetch('/api/admin/' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    if (res.status === 401 || res.status === 403) {
      toast('Login expired — reloading…', true);
      setTimeout(() => location.reload(), 1500);
      throw new Error('auth');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast(data.error || 'Something went wrong', true); throw new Error(data.error || res.status); }
    return data;
  }

  // ------------------------------------------------------------ data
  async function loadRequests() {
    const { requests } = await api('requests?status=' + encodeURIComponent(state.reqFilter));
    state.requests = requests;
    renderTickets();
  }
  function visibleRange() {
    if (state.view === 'week') return [state.anchor, addDays(state.anchor, 6)]; // rolling 7 days
    const first = state.anchor.slice(0, 8) + '01';
    const from = mondayOf(first);
    return [from, addDays(from, 41)];
  }
  async function loadBookings() {
    const [from, to] = visibleRange();
    const { bookings } = await api(`bookings?from=${from}&to=${to}`);
    state.bookings = bookings;
    renderBoard();
  }
  async function loadPulse() {
    const s = await api('summary?today=' + todayStr());
    $('pulse').innerHTML =
      `<b class="${s.new_requests ? 'hot' : ''}">${s.new_requests} new</b> request${s.new_requests === 1 ? '' : 's'} · ` +
      `<b>${s.today_jobs}</b> job${s.today_jobs === 1 ? '' : 's'} today · <b>${s.upcoming_jobs}</b> booked ahead`;
    $('tab-count').textContent = s.new_requests ? s.new_requests : '';
  }
  function refreshAll() { return Promise.all([loadRequests(), loadBookings(), loadPulse()]).catch(() => {}); }

  // ------------------------------------------------------------ incoming tickets
  function renderTickets() {
    const list = $('tickets');
    if (!state.requests.length) {
      list.innerHTML = `<li class="empty">${state.reqFilter === 'open' ? 'No open requests. Nice.' : 'Nothing here yet.'}</li>`;
      return;
    }
    list.innerHTML = state.requests.map((r) => `
      <li class="ticket ${r.status === 'new' ? 'new' : ''}" data-id="${r.id}">
        <div class="t-row"><span class="t-no">${ticketNo(r.id)}</span><span class="t-when">${esc(fmtStamp(r.created_at))}</span></div>
        <div class="t-name">${esc(r.name)}</div>
        <div class="t-what">${esc(shortSvc(r.service) || 'Quote')}${r.vehicle_count ? ' ×' + esc(r.vehicle_count) : ''}${r.vehicle_details ? ' — ' + esc(r.vehicle_details) : ''}</div>
        <div class="t-foot"><span class="stamp ${esc(r.status)}">${esc(STATUS_LABEL[r.status] || r.status)}</span><span class="wish">${esc(wish(r))}</span></div>
      </li>`).join('');
  }

  // ------------------------------------------------------------ board
  function chipHtml(b) {
    const when = b.start_time ? fmtTime(b.start_time) + ' · ' : '';
    return `<div class="chip ${svcClass(b.service)} ${b.status === 'done' ? 'done' : ''} ${b.slot === 'allday' ? 'allday' : ''}" data-booking="${b.id}">
      <b>${esc(b.name)}</b><span>${esc(when + (shortSvc(b.service) || ''))}${b.vehicle ? ' · ' + esc(b.vehicle) : ''}</span></div>`;
  }
  function renderBoard() {
    const today = todayStr();
    const live = state.bookings.filter((b) => b.status !== 'cancelled');
    if (state.view === 'week') {
      const [from, to] = visibleRange();
      $('range-label').textContent = from === today ? 'NEXT 7 DAYS' :
        (fmtDay(from, { month: 'short', day: 'numeric' }) + ' – ' + fmtDay(to, { month: 'short', day: 'numeric' })).toUpperCase();
      let html = '';
      for (let i = 0; i < 7; i++) {
        const day = addDays(from, i);
        const jobs = live.filter((b) => b.date === day);
        const am = jobs.filter((b) => b.slot !== 'afternoon');
        const pm = jobs.filter((b) => b.slot === 'afternoon' || b.slot === 'allday');
        html += `<div class="day ${day === today ? 'today' : ''} ${day < today ? 'past' : ''}">
          <div class="day-head"><span class="dow">${fmtDay(day, { weekday: 'short' }).toUpperCase()}</span><span class="num">${Number(day.slice(8))}</span></div>
          <div class="lane" data-label="AM" data-date="${day}" data-slot="morning">${am.map(chipHtml).join('')}</div>
          <div class="lane" data-label="PM" data-date="${day}" data-slot="afternoon">${pm.map(chipHtml).join('')}</div>
        </div>`;
      }
      $('week').innerHTML = html;
    } else {
      const [from] = visibleRange();
      const month = state.anchor.slice(0, 7);
      $('range-label').textContent = fmtDay(state.anchor.slice(0, 8) + '01', { month: 'long', year: 'numeric' }).toUpperCase();
      let html = '<div class="m-dows">' + DOW.map((d) => `<div>${d}</div>`).join('') + '</div>';
      for (let w = 0; w < 6; w++) {
        html += '<div class="m-row">';
        for (let i = 0; i < 7; i++) {
          const day = addDays(from, w * 7 + i);
          const jobs = live.filter((b) => b.date === day);
          html += `<div class="m-cell ${day.slice(0, 7) !== month ? 'out' : ''} ${day === today ? 'today' : ''}" data-day="${day}">
            <div class="m-num">${Number(day.slice(8))}</div>
            <div class="m-bars">${jobs.slice(0, 3).map((b) => `<div class="m-bar ${svcClass(b.service)}" title="${esc(b.name)}"></div>`).join('')}
            ${jobs.length > 3 ? `<div class="m-more">+${jobs.length - 3}</div>` : ''}</div></div>`;
        }
        html += '</div>';
      }
      $('month').innerHTML = html;
    }
    $('week').classList.toggle('hidden', state.view !== 'week');
    $('month').classList.toggle('hidden', state.view !== 'month');
  }

  // ------------------------------------------------------------ drawer
  function openDrawer(html) {
    $('drawer-body').innerHTML = html;
    $('drawer').classList.add('open');
    $('drawer').setAttribute('aria-hidden', 'false');
    $('scrim').classList.remove('hidden');
  }
  function closeDrawer() {
    $('drawer').classList.remove('open');
    $('drawer').setAttribute('aria-hidden', 'true');
    $('scrim').classList.add('hidden');
  }

  function contactButtons(phone, address) {
    if (!phone && !address) return '';
    return `<div class="d-actions">
      ${phone ? `<a class="btn-yellow" href="${esc(telHref(phone))}">CALL</a><a class="btn-dark" href="${esc(smsHref(phone))}">TEXT</a>` : ''}
      ${address ? `<a class="btn-line" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}">MAP</a>` : ''}
    </div>`;
  }

  function openRequest(id) {
    const r = state.requests.find((x) => x.id === id);
    if (!r) return;
    openDrawer(`
      <div class="d-kicker">QUOTE REQUEST ${ticketNo(r.id)} · ${esc(STATUS_LABEL[r.status])}</div>
      <div class="d-title">${esc(r.name)}</div>
      ${contactButtons(r.phone)}
      <dl class="facts">
        <dt>Phone</dt><dd>${esc(r.phone)}</dd>
        <dt>Service</dt><dd>${esc(r.service || '—')}${r.vehicle_count ? ' · ' + esc(r.vehicle_count) + ' vehicles' : ''}</dd>
        <dt>Vehicle / place</dt><dd>${esc(r.vehicle_details || '—')}</dd>
        <dt>Details</dt><dd>${esc(r.details || '—')}</dd>
        <dt>Wants</dt><dd>${esc(wish(r))}</dd>
        <dt>Received</dt><dd>${esc(fmtStamp(r.created_at))}${r.source ? ' · ' + esc(r.source) : ''}</dd>
      </dl>
      <div class="d-actions">
        ${r.status !== 'booked' ? '<button type="button" class="btn-yellow" data-act="book">BOOK IT</button>' : ''}
        ${r.status === 'new' ? '<button type="button" class="btn-line" data-act="status" data-v="contacted">Mark contacted</button>' : ''}
        ${r.status !== 'lost' && r.status !== 'booked' ? '<button type="button" class="btn-line" data-act="status" data-v="lost">Lost</button>' : ''}
        ${r.status !== 'archived' ? '<button type="button" class="btn-line" data-act="status" data-v="archived">Archive</button>' : '<button type="button" class="btn-line" data-act="status" data-v="new">Reopen</button>'}
      </div>
      <div class="d-section">
        <h3>Your notes</h3>
        <textarea class="notes" id="req-notes" placeholder="Price quoted, callback time, gate code…">${esc(r.admin_notes)}</textarea>
      </div>`);
    const body = $('drawer-body');
    body.querySelector('#req-notes').addEventListener('change', async (e) => {
      await api('requests/' + r.id, { method: 'PATCH', body: { admin_notes: e.target.value } });
      r.admin_notes = e.target.value; toast('Notes saved');
    });
    body.querySelectorAll('[data-act="status"]').forEach((btn) => btn.addEventListener('click', async () => {
      await api('requests/' + r.id, { method: 'PATCH', body: { status: btn.dataset.v } });
      toast('Marked ' + STATUS_LABEL[btn.dataset.v].toLowerCase());
      closeDrawer(); refreshAll();
    }));
    const book = body.querySelector('[data-act="book"]');
    if (book) book.addEventListener('click', () => openBookingForm({
      request_id: r.id, name: r.name, phone: r.phone, service: r.service,
      vehicle: [r.vehicle_count ? r.vehicle_count + ' vehicles' : '', r.vehicle_details].filter(Boolean).join(' — '),
      notes: r.details, date: r.preferred_date || todayStr(),
      slot: r.preferred_time === 'afternoon' ? 'afternoon' : 'morning',
    }));
  }

  function openBooking(id) {
    const b = state.bookings.find((x) => x.id === id);
    if (!b) return;
    const when = fmtDay(b.date, { weekday: 'long', month: 'short', day: 'numeric' }) + ' · ' + SLOT_LABEL[b.slot] + (b.start_time ? ' · ' + fmtTime(b.start_time) : '');
    openDrawer(`
      <div class="d-kicker">JOB · ${esc(b.status.toUpperCase())}</div>
      <div class="d-title">${esc(b.name)}</div>
      ${contactButtons(b.phone, b.address)}
      <dl class="facts">
        <dt>When</dt><dd>${esc(when)} (${esc(b.duration_min >= 480 ? 'all day' : (b.duration_min / 60) + ' h')})</dd>
        <dt>Where</dt><dd>${esc(b.address || '—')}</dd>
        <dt>Service</dt><dd>${esc(b.service || '—')}</dd>
        <dt>Vehicle / place</dt><dd>${esc(b.vehicle || '—')}</dd>
        <dt>Price</dt><dd>${esc(b.price || '—')}</dd>
        <dt>Notes</dt><dd>${esc(b.notes || '—')}</dd>
        ${b.request_id ? `<dt>From</dt><dd>Request ${ticketNo(b.request_id)}</dd>` : ''}
      </dl>
      <div class="d-actions">
        ${b.status === 'confirmed' ? '<button type="button" class="btn-yellow" data-act="done">MARK DONE</button>' : ''}
        ${b.status !== 'confirmed' ? '<button type="button" class="btn-line" data-act="reopen">Back to confirmed</button>' : ''}
        <button type="button" class="btn-line" data-act="edit">Edit / move</button>
        ${b.status !== 'cancelled' ? '<button type="button" class="btn-line danger" data-act="cancel">Cancel job</button>' : ''}
      </div>`);
    const body = $('drawer-body');
    const set = (status, msg) => async () => {
      await api('bookings/' + b.id, { method: 'PATCH', body: { status } });
      toast(msg); closeDrawer(); refreshAll();
    };
    body.querySelector('[data-act="done"]')?.addEventListener('click', set('done', 'Job done'));
    body.querySelector('[data-act="reopen"]')?.addEventListener('click', set('confirmed', 'Back on the board'));
    body.querySelector('[data-act="cancel"]')?.addEventListener('click', () => {
      if (confirm('Cancel the job for ' + b.name + '?')) set('cancelled', 'Job cancelled')();
    });
    body.querySelector('[data-act="edit"]').addEventListener('click', () => openBookingForm(b));
  }

  function openBookingForm(p) {
    const editing = !!p.id;
    const dur = Number(p.duration_min) || 120;
    const durOpts = [[60, '1 hour'], [90, '1.5 hours'], [120, '2 hours'], [180, '3 hours'], [240, '4 hours'], [480, 'All day']];
    if (!durOpts.some(([v]) => v === dur)) durOpts.push([dur, (dur / 60) + ' hours']);
    const svcOpts = SERVICES.includes(p.service) || !p.service ? SERVICES : [p.service, ...SERVICES];
    openDrawer(`
      <div class="d-kicker">${editing ? 'EDIT JOB' : p.request_id ? 'BOOK REQUEST ' + ticketNo(p.request_id) : 'NEW JOB'}</div>
      <div class="d-title">${esc(p.name || 'New job')}</div>
      <form class="form" id="booking-form" autocomplete="off">
        <label>Date<input type="date" name="date" required value="${esc(p.date || todayStr())}"></label>
        <label>Start time (optional)<input type="time" name="start_time" value="${esc(p.start_time || '')}"></label>
        <div class="full"><div class="slots" id="slot-pick">
          ${['morning', 'afternoon', 'allday'].map((s) => `<button type="button" data-s="${s}" class="${(p.slot || 'morning') === s ? 'on' : ''}">${SLOT_LABEL[s]}</button>`).join('')}
        </div></div>
        <label>How long<select name="duration_min">${durOpts.map(([v, t]) => `<option value="${v}" ${v === dur ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Price<input name="price" placeholder="$" value="${esc(p.price || '')}"></label>
        <label class="full">Customer<input name="name" required value="${esc(p.name || '')}"></label>
        <label>Phone<input name="phone" type="tel" value="${esc(p.phone || '')}"></label>
        <label>Service<select name="service">${svcOpts.map((s) => `<option ${s === p.service ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
        <label class="full">Address<input name="address" placeholder="Where he's tinting" value="${esc(p.address || '')}"></label>
        <label class="full">Vehicle / place<input name="vehicle" value="${esc(p.vehicle || '')}"></label>
        <label class="full">Notes<textarea name="notes">${esc(p.notes || '')}</textarea></label>
        <div class="full d-actions"><button type="submit" class="btn-yellow">${editing ? 'SAVE CHANGES' : 'PUT IT ON THE BOARD'}</button></div>
      </form>`);
    const form = $('booking-form');
    let slot = p.slot || 'morning';
    form.querySelectorAll('#slot-pick button').forEach((btn) => btn.addEventListener('click', () => {
      slot = btn.dataset.s;
      form.querySelectorAll('#slot-pick button').forEach((x) => x.classList.toggle('on', x === btn));
      if (slot === 'allday') form.duration_min.value = '480';
    }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      const body = { ...f, slot, duration_min: Number(f.duration_min) };
      if (editing) {
        await api('bookings/' + p.id, { method: 'PATCH', body });
        toast('Job updated');
      } else {
        if (p.request_id) body.request_id = p.request_id;
        await api('bookings', { method: 'POST', body });
        toast('On the board');
      }
      const [from, to] = visibleRange();
      if (f.date < from || f.date > to) state.anchor = state.view === 'week' ? f.date : f.date.slice(0, 8) + '01';
      closeDrawer();
      refreshAll();
    });
  }

  // ------------------------------------------------------------ events
  $('tickets').addEventListener('click', (e) => {
    const t = e.target.closest('.ticket'); if (t) openRequest(Number(t.dataset.id));
  });
  $('week').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip) return openBooking(Number(chip.dataset.booking));
    const lane = e.target.closest('.lane');
    if (lane) openBookingForm({ date: lane.dataset.date, slot: lane.dataset.slot });
  });
  $('month').addEventListener('click', (e) => {
    const cell = e.target.closest('.m-cell'); if (!cell) return;
    state.anchor = cell.dataset.day; setView('week');
  });
  $('req-filter').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.reqFilter = b.dataset.f;
    $('req-filter').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    loadRequests().catch(() => {});
  });
  function setView(v) {
    state.view = v;
    $('view-toggle').querySelectorAll('[data-v]').forEach((x) => x.classList.toggle('on', x.dataset.v === v));
    loadBookings().catch(() => {});
  }
  $('view-toggle').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]'); if (b) setView(b.dataset.v);
  });
  $('today-btn').addEventListener('click', () => { state.anchor = todayStr(); loadBookings().catch(() => {}); });
  $('prev').addEventListener('click', () => step(-1));
  $('next').addEventListener('click', () => step(1));
  function step(dir) {
    if (state.view === 'week') state.anchor = addDays(state.anchor, 7 * dir);
    else { const d = toDate(state.anchor.slice(0, 8) + '01'); d.setUTCMonth(d.getUTCMonth() + dir); state.anchor = toStr(d); }
    loadBookings().catch(() => {});
  }
  $('new-job-btn').addEventListener('click', () => openBookingForm({ date: todayStr() }));
  $('drawer-close').addEventListener('click', closeDrawer);
  $('scrim').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

  // phone tabs
  function showTab(name) {
    $('tabs').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.tab === name));
    $('pane-incoming').classList.toggle('show', name === 'incoming');
    $('pane-board').classList.toggle('show', name === 'board');
  }
  $('tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });
  showTab('incoming');

  // keep it fresh while it's open on the shop phone
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAll(); });
  setInterval(() => { if (!document.hidden) { loadRequests().catch(() => {}); loadPulse().catch(() => {}); } }, 60000);

  refreshAll();
})();
