// SolarShield Dispatch — owner admin (requests inbox + booking board).
// Everything a customer typed is untrusted: it only ever reaches the page through esc().
(() => {
  'use strict';

  const TZ = 'America/New_York';
  const SERVICES = ['Automotive Tint', 'Residential Tint', 'Commercial Tint', 'Fleet Tint', 'Windshield Tint', 'Removal and Retint'];
  const SLOT_LABEL = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', allday: 'All day', flexible: 'Flexible' };
  const STATUS_LABEL = { new: 'New', contacted: 'Contacted', booked: 'Booked', lost: 'Lost', archived: 'Archived' };
  const DOW = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

  const state = {
    reqFilter: 'open',
    view: 'week',
    anchor: todayStr(),
    requests: [],
    bookings: [],
    pending: [],
    wx: {},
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
    const [{ requests }, { bookings }] = await Promise.all([
      api('requests?status=' + encodeURIComponent(state.reqFilter)),
      api('bookings?status=pending'),
    ]);
    state.requests = requests;
    state.pending = bookings;
    renderTickets();
  }
  async function loadWeather() {
    try { state.wx = (await (await fetch('/api/weather')).json()).days || {}; } catch { state.wx = {}; }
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
    if (s.pending) $('pulse').innerHTML = `<b class="hot">${s.pending} to OK</b> · ` + $('pulse').innerHTML;
    $('tab-count').textContent = (s.new_requests + s.pending) || '';
  }
  function refreshAll() { return Promise.all([loadRequests(), loadBookings(), loadPulse()]).catch(() => {}); }

  // ------------------------------------------------------------ incoming tickets
  // Online bookings waiting for his OK sit on top of the request tickets.
  function pendingHtml(b) {
    return `<li class="ticket new online" data-booking="${b.id}">
        <div class="t-row"><span class="t-no">${/fleet/i.test(b.service) ? 'FLEET REQUEST' : /resid/i.test(b.service) ? 'RESIDENTIAL REQUEST' : /commer/i.test(b.service) ? 'COMMERCIAL REQUEST' : 'ONLINE BOOKING'}</span><span class="t-when">${esc(fmtStamp(b.created_at))}</span></div>
        <div class="t-name">${esc(b.name)}</div>
        <div class="t-what">${esc(b.vehicle || shortSvc(b.service))}</div>
        <div class="t-foot"><span class="stamp okme">Needs OK</span><span class="wish">${esc(fmtDay(b.date, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + (b.start_time ? fmtTime(b.start_time) : SLOT_LABEL[b.slot] || ''))}</span><span class="wish">${esc(b.price)}</span></div>
      </li>`;
  }
  function renderTickets() {
    const list = $('tickets');
    const pend = state.pending.map(pendingHtml).join('');
    if (!state.requests.length) {
      list.innerHTML = pend + (pend ? '' : `<li class="empty">${state.reqFilter === 'open' ? 'No open requests. Nice.' : 'Nothing here yet.'}</li>`);
      return;
    }
    list.innerHTML = pend + state.requests.map((r) => `
      <li class="ticket ${r.status === 'new' ? 'new' : ''}" data-id="${r.id}">
        <div class="t-row"><span class="t-no">${ticketNo(r.id)}</span><span class="t-when">${esc(fmtStamp(r.created_at))}</span></div>
        <div class="t-name">${esc(r.name)}</div>
        <div class="t-what">${esc(shortSvc(r.service) || 'Quote')}${r.vehicle_count ? ' ×' + esc(r.vehicle_count) : ''}${r.vehicle_details ? ' — ' + esc(r.vehicle_details) : ''}</div>
        <div class="t-foot"><span class="stamp ${esc(r.status)}">${esc(STATUS_LABEL[r.status] || r.status)}</span><span class="wish">${esc(wish(r))}</span></div>
      </li>`).join('');
  }

  // ------------------------------------------------------------ board
  function chipHtml(b) {
    const when = b.start_time ? fmtTime(b.start_time) + ' · ' : b.slot === 'evening' ? 'Eve · ' : '';
    return `<div class="chip ${svcClass(b.service)} ${b.status === 'done' ? 'done' : ''} ${b.status === 'pending' ? 'pending' : ''} ${b.slot === 'allday' ? 'allday' : ''}" data-booking="${b.id}">
      <b>${esc(b.name)}</b><span>${esc(when + (shortSvc(b.service) || ''))}${b.vehicle ? ' · ' + esc(b.vehicle) : ''}</span></div>`;
  }
  const phone = matchMedia('(max-width: 899px)');
  // Phone week view: a plain day-by-day list with full names (the 7-lane grid is too small to read).
  function agendaHtml(from, live, today) {
    const order = { morning: 0, allday: 0, afternoon: 1, evening: 2 };
    const whenOf = (b) => b.start_time ? fmtTime(b.start_time) : (SLOT_LABEL[b.slot] || '');
    let html = '';
    for (let i = 0; i < 7; i++) {
      const day = addDays(from, i);
      const jobs = live.filter((b) => b.date === day)
        .sort((a, b) => (order[a.slot] ?? 3) - (order[b.slot] ?? 3) || (a.start_time || '').localeCompare(b.start_time || ''));
      const wx = state.wx[day];
      const temp = wx ? (wx.hi ?? wx.lo) : null;
      const wxTxt = temp != null ? `<span class="ag-wx ${wx.rain >= 50 ? 'wet' : ''}">${esc(temp)}°${wx.rain >= 20 ? ' · ' + esc(wx.rain) + '% rain' : ''}</span>` : '<span></span>';
      if (!jobs.length) {
        // Free day: one short row, tap to add a job.
        html += `<button type="button" class="ag-free ${day === today ? 'today' : ''} ${day < today ? 'past' : ''}" data-add="${day}">
          <span class="ag-date">${fmtDay(day, { weekday: 'short' }).toUpperCase()} ${Number(day.slice(8))}</span>${wxTxt}<span class="ag-plus">Free · + Add</span></button>`;
        continue;
      }
      html += `<section class="ag-day ${day === today ? 'today' : ''} ${day < today ? 'past' : ''}">
        <button type="button" class="ag-head" data-route="${day}">
          <span class="ag-date">${fmtDay(day, { weekday: 'short' }).toUpperCase()} ${Number(day.slice(8))}</span>
          ${wxTxt}
          ${jobs.length > 1 ? '<span class="ag-route">ROUTE ›</span>' : ''}
        </button>
        ${jobs.map((b) => `<button type="button" class="ag-job ${svcClass(b.service)} ${b.status}" data-booking="${b.id}">
            <span class="ag-when">${esc(whenOf(b))}</span>
            <span class="ag-main"><b>${esc(b.name)}</b><span>${esc([shortSvc(b.service), b.vehicle].filter(Boolean).join(' · '))}</span></span>
            ${b.status === 'pending' ? '<span class="ag-tag">NEEDS OK</span>' : b.status === 'done' ? '<span class="ag-tag done">DONE</span>' : ''}
          </button>`).join('')}
      </section>`;
    }
    return html;
  }
  function renderBoard() {
    const today = todayStr();
    const live = state.bookings.filter((b) => b.status !== 'cancelled');
    $('week').classList.toggle('agenda', state.view === 'week' && phone.matches);
    if (state.view === 'week' && phone.matches) {
      const [from, to] = visibleRange();
      $('range-label').textContent = from === today ? 'NEXT 7 DAYS' :
        (fmtDay(from, { month: 'short', day: 'numeric' }) + ' – ' + fmtDay(to, { month: 'short', day: 'numeric' })).toUpperCase();
      $('week').innerHTML = agendaHtml(from, live, today);
    } else if (state.view === 'week') {
      const [from, to] = visibleRange();
      $('range-label').textContent = from === today ? 'NEXT 7 DAYS' :
        (fmtDay(from, { month: 'short', day: 'numeric' }) + ' – ' + fmtDay(to, { month: 'short', day: 'numeric' })).toUpperCase();
      let html = '';
      for (let i = 0; i < 7; i++) {
        const day = addDays(from, i);
        const jobs = live.filter((b) => b.date === day);
        const am = jobs.filter((b) => b.slot === 'morning' || b.slot === 'allday');
        const pm = jobs.filter((b) => b.slot === 'afternoon' || b.slot === 'evening' || b.slot === 'allday');
        const wx = state.wx[day];
        html += `<div class="day ${day === today ? 'today' : ''} ${day < today ? 'past' : ''}">
          <button type="button" class="day-head" data-route="${day}" title="Plan this day's route"><span class="dow">${fmtDay(day, { weekday: 'short' }).toUpperCase()}</span><span class="num">${Number(day.slice(8))}</span>
            ${wx && (wx.hi ?? wx.lo) != null ? `<span class="wx-mini ${wx.rain >= 50 ? 'wet' : ''}">${wx.hi ?? wx.lo}°${wx.rain >= 20 ? ' · ' + wx.rain + '%' : ''}</span>` : ''}
            ${jobs.length > 1 ? '<span class="route-go">ROUTE</span>' : ''}</button>
          <div class="lane" data-label="AM" data-date="${day}" data-slot="morning">${am.map(chipHtml).join('')}</div>
          <div class="lane" data-label="PM · EVE" data-date="${day}" data-slot="afternoon">${pm.map(chipHtml).join('')}</div>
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
        <button type="button" class="btn-line danger" data-act="delete">Delete</button>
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
    body.querySelector('[data-act="delete"]').addEventListener('click', async () => {
      if (!confirm('Delete ' + r.name + '\'s request for good? Use this for spam.')) return;
      await api('requests/' + r.id, { method: 'DELETE' });
      toast('Request deleted');
      closeDrawer(); refreshAll();
    });
    const book = body.querySelector('[data-act="book"]');
    if (book) book.addEventListener('click', () => openBookingForm({
      request_id: r.id, name: r.name, phone: r.phone, service: r.service,
      vehicle: [r.vehicle_count ? r.vehicle_count + ' vehicles' : '', r.vehicle_details].filter(Boolean).join(' — '),
      notes: r.details, date: r.preferred_date || todayStr(),
      slot: r.preferred_time === 'afternoon' ? 'afternoon' : 'morning',
    }));
  }

  function confirmText(b, ok) {
    const when = fmtDay(b.date, { weekday: 'long', month: 'short', day: 'numeric' }) + ', ' + (SLOT_LABEL[b.slot] || '').toLowerCase();
    return ok
      ? `Hi ${firstName(b.name)}, this is SolarShield Mobile Tinting. You're confirmed for ${when} (${b.price}). We'll text a closer arrival time the day before. Thanks!`
      : `Hi ${firstName(b.name)}, this is SolarShield Mobile Tinting. Sorry, we can't make ${when} work. Reply with another day that suits you and we'll get you in!`;
  }
  // One-tap texts from Drew's own phone (opens Messages, he taps Send)
  function jobWhen(b) {
    return fmtDay(b.date, { weekday: 'short', month: 'short', day: 'numeric' }) +
      (b.start_time ? ' at ' + new Date('2000-01-01T' + b.start_time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ', ' + (SLOT_LABEL[b.slot] || '').toLowerCase());
  }
  function bookedText(b) {
    return `Hi ${firstName(b.name)}, this is SolarShield Mobile Tinting. You're booked for ${jobWhen(b)}` +
      (b.service ? `: ${b.service}` : '') + (b.price ? `. Total ${b.price}` : '') +
      `. We come to you${b.address ? ' at ' + b.address : ''}. Reply here with any questions!`;
  }
  function reminderText(b) {
    return `Hi ${firstName(b.name)}, SolarShield Mobile Tinting here. Quick reminder: we'll see you ${jobWhen(b)}` +
      (b.address ? ` at ${b.address}` : '') + `. Reply here if anything changes. See you then!`;
  }
  async function openBookingById(id) {
    let b = state.bookings.find((x) => x.id === id) || state.pending.find((x) => x.id === id);
    if (!b) {
      const { bookings } = await api('bookings?status=pending');
      state.pending = bookings;
      b = bookings.find((x) => x.id === id);
    }
    if (b) openBooking(b.id, b);
  }
  function openBooking(id, given) {
    const b = given || state.bookings.find((x) => x.id === id) || state.pending.find((x) => x.id === id);
    if (!b) return;
    const wx = state.wx[b.date];
    const when = fmtDay(b.date, { weekday: 'long', month: 'short', day: 'numeric' }) + ' · ' + SLOT_LABEL[b.slot] + (b.start_time ? ' · ' + fmtTime(b.start_time) : '');
    openDrawer(`
      <div class="d-kicker">${b.status === 'pending' ? 'ONLINE BOOKING · NEEDS YOUR OK' : 'JOB · ' + esc(b.status.toUpperCase())}</div>
      <div class="d-title">${esc(b.name)}</div>
      ${contactButtons(b.phone, b.address)}
      <dl class="facts">
        <dt>When</dt><dd>${esc(when)} (${esc(b.duration_min >= 480 ? 'all day' : (b.duration_min / 60) + ' h')})</dd>
        <dt>Where</dt><dd>${esc(b.address || '—')}</dd>
        <dt>Service</dt><dd>${esc(b.service || '—')}</dd>
        <dt>Vehicle / place</dt><dd>${esc(b.vehicle || '—')}</dd>
        <dt>Price</dt><dd>${esc(b.price || '—')}</dd>
        ${b.email ? `<dt>Email</dt><dd>${esc(b.email)}</dd>` : ''}
        ${wx ? `<dt>Weather</dt><dd>${esc(wx.text)} · ${esc(wx.hi ?? wx.lo)}°${wx.rain ? ' · ' + esc(wx.rain) + '% rain' : ''}</dd>` : ''}
        <dt>Notes</dt><dd>${esc(b.notes || '—')}</dd>
        ${b.request_id ? `<dt>From</dt><dd>Request ${ticketNo(b.request_id)}</dd>` : ''}
      </dl>
      ${b.status === 'confirmed' && b.phone ? `<div class="d-actions">
        <a class="btn-yellow" href="${esc(smsLink(b.phone, bookedText(b)))}">TEXT CONFIRMATION</a>
        <a class="btn-dark" href="${esc(smsLink(b.phone, reminderText(b)))}">TEXT REMINDER</a></div>` : ''}
      ${b.status === 'pending' ? `<div class="d-actions">
        <button type="button" class="btn-yellow" data-act="ok">CONFIRM + TEXT</button>
        <button type="button" class="btn-line danger" data-act="no">Can't make it</button></div>` : ''}
      <div class="d-actions">
        ${b.status !== 'cancelled' && b.status !== 'pending' ? '<button type="button" class="btn-yellow" data-act="receipt">RECEIPT</button>' : ''}
        ${b.status === 'confirmed' ? '<button type="button" class="btn-line" data-act="done">Mark done</button>' : ''}
        ${b.status !== 'confirmed' && b.status !== 'pending' ? '<button type="button" class="btn-line" data-act="reopen">Back to confirmed</button>' : ''}
        <button type="button" class="btn-line" data-act="edit">Edit / move</button>
        ${b.status !== 'cancelled' ? '<button type="button" class="btn-line danger" data-act="cancel">Cancel job</button>' : ''}
      </div>
      <div class="d-section hidden" id="job-receipts"><h3>Receipts</h3><ul class="r-list"></ul></div>`);
    const body = $('drawer-body');
    body.querySelector('[data-act="receipt"]')?.addEventListener('click', () => openReceiptForm(b));
    api('receipts?booking_id=' + b.id).then(({ receipts }) => {
      if (!receipts.length || !$('job-receipts')) return;
      $('job-receipts').classList.remove('hidden');
      $('job-receipts').querySelector('.r-list').innerHTML = receipts.map(receiptRow).join('');
      wireReceiptRows($('job-receipts'), receipts);
    }).catch(() => {});
    const set = (status, msg) => async () => {
      await api('bookings/' + b.id, { method: 'PATCH', body: { status } });
      toast(msg); closeDrawer(); refreshAll();
    };
    body.querySelector('[data-act="done"]')?.addEventListener('click', set('done', 'Job done'));
    const answer = (ok) => async () => {
      if (!ok && !confirm('Turn down ' + b.name + '\'s booking? It comes off the board.')) return;
      await api('bookings/' + b.id, { method: 'PATCH', body: { status: ok ? 'confirmed' : 'cancelled' } });
      toast(ok ? 'Confirmed' : 'Turned down');
      refreshAll();
      if (b.phone) location.href = smsLink(b.phone, confirmText(b, ok));
      closeDrawer();
    };
    body.querySelector('[data-act="ok"]')?.addEventListener('click', answer(true));
    body.querySelector('[data-act="no"]')?.addEventListener('click', answer(false));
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
          ${['morning', 'afternoon', 'evening', 'allday'].map((s) => `<button type="button" data-s="${s}" class="${(p.slot || 'morning') === s ? 'on' : ''}">${SLOT_LABEL[s]}</button>`).join('')}
        </div></div>
        <label>How long<select name="duration_min">${durOpts.map(([v, t]) => `<option value="${v}" ${v === dur ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Price<input name="price" placeholder="$" value="${esc(p.price || '')}"></label>
        <label class="full">Customer<input name="name" required value="${esc(p.name || '')}"></label>
        <label>Phone<input name="phone" type="tel" value="${esc(p.phone || '')}"></label>
        <label>Email<input name="email" type="email" value="${esc(p.email || '')}"></label>
        <label class="full">Service<select name="service">${svcOpts.map((s) => `<option ${s === p.service ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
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

  // ------------------------------------------------------------ receipts (made on the spot at the job)
  const PAID_WITH = [['cash', 'Cash'], ['card', 'Card'], ['zelle', 'Zelle'], ['venmo', 'Venmo'], ['cashapp', 'Cash App'], ['check', 'Check'], ['other', 'Other']];
  const QUICK_LINES = ['Windshield strip', 'Full windshield', 'Extra window', 'Old tint removal', 'Sunroof'];
  function toCents(v) {
    const n = Math.round(Number(String(v ?? '').replace(/[$,\s]/g, '')) * 100);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }
  function money(c) { return '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function receiptUrl(r) { return location.origin + r.path; }
  function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || 'there'; }
  function receiptMessage(r) {
    return `Hi ${firstName(r.customer)}, thanks for choosing SolarShield Mobile Tinting! Here's your receipt (${money(r.total_cents)}): ${receiptUrl(r)}`;
  }
  function smsLink(phone, text) { return 'sms:' + String(phone || '').replace(/[^\d+]/g, '') + '?&body=' + encodeURIComponent(text); }
  function mailLink(email, r) {
    return 'mailto:' + encodeURIComponent(email || '') + '?subject=' + encodeURIComponent('Your SolarShield receipt ' + r.number) +
      '&body=' + encodeURIComponent(receiptMessage(r) + '\n\nSolarShield Mobile Tinting\n(727) 598-TINT');
  }

  function receiptRow(r) {
    return `<li class="r-row ${r.status === 'void' ? 'void' : ''}" data-rid="${r.id}">
      <span><b>${esc(r.number)}</b> · ${esc(fmtStamp(r.created_at))}</span><span class="r-amt">${esc(money(r.total_cents))}</span></li>`;
  }
  function wireReceiptRows(root, receipts) {
    root.querySelectorAll('.r-row').forEach((li) => li.addEventListener('click', () => {
      const r = receipts.find((x) => x.id === Number(li.dataset.rid)); if (r) openReceiptSent(r);
    }));
  }

  function lineHtml(desc, amount) {
    return `<div class="r-line"><input class="r-desc" placeholder="What you did" value="${esc(desc)}" maxlength="120">
      <input class="r-money" inputmode="decimal" placeholder="$0" value="${esc(amount)}"><button type="button" class="r-x" aria-label="Remove line">&times;</button></div>`;
  }

  function openReceiptForm(b) {
    const priceCents = toCents(b.price);
    const firstDesc = [shortSvc(b.service) || 'Window tint', b.vehicle].filter(Boolean).join(' — ');
    let paid = 'cash';
    openDrawer(`
      <div class="d-kicker">NEW RECEIPT</div>
      <div class="d-title">${esc(b.name)}</div>
      <div class="r-total"><span>TOTAL</span><b id="r-total">$0.00</b></div>
      <div class="r-lines" id="r-lines">${lineHtml(firstDesc, priceCents ? (priceCents / 100).toFixed(2) : '')}</div>
      <div class="r-quick">${QUICK_LINES.map((q) => `<button type="button" data-q="${esc(q)}">+ ${esc(q)}</button>`).join('')}<button type="button" data-q="">+ Line</button></div>
      <div class="r-label">PAID WITH</div>
      <div class="r-paid" id="r-paid">${PAID_WITH.map(([k, t]) => `<button type="button" data-p="${k}" class="${k === paid ? 'on' : ''}">${t}</button>`).join('')}</div>
      <details class="r-more"><summary>+ Discount, tip, email, note</summary>
      <div class="form r-extra">
        <label>Discount<input id="r-discount" inputmode="decimal" placeholder="$0"></label>
        <label>Tip<input id="r-tip" inputmode="decimal" placeholder="$0"></label>
        <label class="full">Email (optional)<input id="r-email" type="email" placeholder="To email the receipt"></label>
        <label class="full">Note on receipt (optional)<input id="r-note" maxlength="600" placeholder="Film used, shade, anything to remember"></label>
      </div></details>
      <div class="d-actions"><button type="button" class="btn-yellow r-save" id="r-save">SAVE RECEIPT</button></div>`);
    const body = $('drawer-body');
    const lines = $('r-lines');
    const recalc = () => {
      let sum = 0;
      lines.querySelectorAll('.r-money').forEach((i) => { sum += toCents(i.value); });
      const t = sum - toCents($('r-discount').value) + toCents($('r-tip').value);
      $('r-total').textContent = money(Math.max(0, t));
    };
    lines.addEventListener('input', recalc);
    body.querySelector('.r-extra').addEventListener('input', recalc);
    lines.addEventListener('click', (e) => {
      const x = e.target.closest('.r-x'); if (!x) return;
      if (lines.children.length > 1) x.parentElement.remove(); else x.parentElement.querySelectorAll('input').forEach((i) => { i.value = ''; });
      recalc();
    });
    body.querySelector('.r-quick').addEventListener('click', (e) => {
      const q = e.target.closest('[data-q]'); if (!q) return;
      lines.insertAdjacentHTML('beforeend', lineHtml(q.dataset.q, ''));
      const added = lines.lastElementChild;
      (q.dataset.q ? added.querySelector('.r-money') : added.querySelector('.r-desc')).focus();
    });
    $('r-paid').addEventListener('click', (e) => {
      const p = e.target.closest('[data-p]'); if (!p) return;
      paid = p.dataset.p;
      $('r-paid').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === p));
    });
    recalc();
    $('r-save').addEventListener('click', async () => {
      const items = [...lines.querySelectorAll('.r-line')].map((l) => ({ desc: l.querySelector('.r-desc').value, amount: l.querySelector('.r-money').value }));
      $('r-save').disabled = true;
      try {
        const { receipt } = await api('receipts', { method: 'POST', body: {
          booking_id: b.id, customer: b.name, phone: b.phone, service: b.service, vehicle: b.vehicle, address: b.address,
          items, discount: $('r-discount').value, tip: $('r-tip').value, email: $('r-email').value, note: $('r-note').value, paid_with: paid,
        } });
        toast('Receipt ' + receipt.number + ' saved');
        refreshAll();
        openReceiptSent(receipt);
      } catch { $('r-save').disabled = false; }
    });
  }

  // After saving (or tapping an old receipt): send it.
  function openReceiptSent(r) {
    const canShare = !!navigator.share;
    openDrawer(`
      <div class="d-kicker">RECEIPT ${esc(r.number)}${r.status === 'void' ? ' · VOID' : ''}</div>
      <div class="d-title">${esc(r.customer)}</div>
      <div class="r-total"><span>${r.status === 'void' ? 'VOIDED' : 'PAID · ' + esc((PAID_WITH.find(([k]) => k === r.paid_with) || [, 'Other'])[1]).toUpperCase()}</span><b>${esc(money(r.total_cents))}</b></div>
      <div class="r-send">
        ${r.phone ? `<a class="btn-yellow" href="${esc(smsLink(r.phone, receiptMessage(r)))}">TEXT IT</a>` : ''}
        <a class="btn-dark" href="${esc(mailLink(r.email, r))}">EMAIL IT</a>
        ${canShare ? '<button type="button" class="btn-line" data-act="share">SHARE</button>' : ''}
        <a class="btn-line" target="_blank" rel="noopener" href="${esc(r.path)}">OPEN</a>
      </div>
      ${r.phone ? '' : '<p class="r-hint">No phone on this job: use Email or Share.</p>'}
      <div class="d-actions">
        <button type="button" class="btn-line" data-act="copy">Copy link</button>
        ${r.status === 'paid' ? '<button type="button" class="btn-line danger" data-act="void">Void receipt</button>' : ''}
      </div>`);
    const body = $('drawer-body');
    body.querySelector('[data-act="share"]')?.addEventListener('click', () => {
      navigator.share({ title: 'SolarShield receipt ' + r.number, text: receiptMessage(r).replace(/: https?:\S+$/, ''), url: receiptUrl(r) }).catch(() => {});
    });
    body.querySelector('[data-act="copy"]').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(receiptUrl(r)); toast('Link copied'); } catch { prompt('Receipt link:', receiptUrl(r)); }
    });
    body.querySelector('[data-act="void"]')?.addEventListener('click', async () => {
      if (!confirm('Void receipt ' + r.number + '? The customer\'s link will show it as voided.')) return;
      const { receipt } = await api('receipts/' + r.id, { method: 'PATCH', body: { status: 'void' } });
      toast('Receipt voided'); openReceiptSent(receipt);
    });
  }

  // ------------------------------------------------------------ events
  $('tickets').addEventListener('click', (e) => {
    const t = e.target.closest('.ticket'); if (!t) return;
    if (t.dataset.booking) openBooking(Number(t.dataset.booking)); else openRequest(Number(t.dataset.id));
  });
  $('week').addEventListener('click', (e) => {
    const head = e.target.closest('[data-route]');
    if (head) return window.SSD.openRoute && window.SSD.openRoute(head.dataset.route);
    const chip = e.target.closest('[data-booking]');
    if (chip) return openBooking(Number(chip.dataset.booking));
    const add = e.target.closest('[data-add]');
    if (add) return openBookingForm({ date: add.dataset.add, slot: 'morning' });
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
  // Today: back to the week starting today (from any view or week), then open today's plan so it visibly does something
  $('today-btn').addEventListener('click', () => {
    state.anchor = todayStr();
    if (state.view !== 'week') setView('week'); else loadBookings().catch(() => {});
    if (window.SSD.openRoute) window.SSD.openRoute(state.anchor);
  });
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
    if (name === 'setup') { if (window.SSD.openSetup) window.SSD.openSetup(); return; }
    if (name === 'photos') { if (window.SSD.openPhotos) window.SSD.openPhotos(); return; }
    $('tabs').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.tab === name));
    $('pane-incoming').classList.toggle('show', name === 'incoming');
    $('pane-board').classList.toggle('show', name === 'board');
  }
  $('tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });
  $('setup-btn').addEventListener('click', () => showTab('setup'));
  $('photos-btn').addEventListener('click', () => showTab('photos'));
  phone.addEventListener('change', () => renderBoard());
  showTab('incoming');

  // shared with setup.js / route.js
  window.SSD = { api, toast, esc, openDrawer, closeDrawer, todayStr, addDays, fmtDay, fmtTime, refreshAll, state, SLOT_LABEL, smsLink, showTab,
    openBookingFromRoute: (j) => openBooking(j.id, j) };

  // links from notifications: /admin/?booking=12, /admin/?route=2026-12-14
  const qs = new URLSearchParams(location.search);
  if (qs.get('booking')) openBookingById(Number(qs.get('booking'))).catch(() => {});
  if (/^\d{4}-\d{2}-\d{2}$/.test(qs.get('route') || '')) setTimeout(() => window.SSD.openRoute && window.SSD.openRoute(qs.get('route')), 0);
  if (qs.toString()) history.replaceState(null, '', location.pathname);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' }).catch(() => {});

  // keep it fresh while it's open on the shop phone
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAll(); });
  setInterval(() => { if (!document.hidden) { loadRequests().catch(() => {}); loadPulse().catch(() => {}); } }, 60000);

  loadWeather().then(() => renderBoard());
  refreshAll();
})();
