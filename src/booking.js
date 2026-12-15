// Public instant quote + online booking.
//   GET  /api/book/config        prices + options for the quote page
//   GET  /api/book/days?minutes= which days / arrival windows are open, with the forecast
//   POST /api/book               book it (prices recomputed here, never trusted from the page)
//   GET  /api/weather            7-day service-area forecast
// Customers pick an exact START TIME (every 30 min, from his day's start up to its last start).
// A booking holds cars x car_minutes (fleet too; home/business use the window estimate) plus
// travel_min once at the end. Rules + numbers come from SETUP (see settings.js).

import { quote, KINDS, dollars, MAX_CARS, MAX_FLEET } from '../js/pricing.js';
import { loadConfig, publicConfig, DAYS } from './settings.js';
import { forecast } from './weather.js';
import { notifyOwner } from './push.js';

const TZ = 'America/New_York';
const STEP_MIN = 30;   // start times offered every 30 min
const MAX_JOB = 12 * 60; // a long request (fleet) holds at most the rest of the day

// How long a job holds the calendar, before travel.
export function jobLength(cfg, kind, count, minutes) {
  if (kind === 'auto' || kind === 'fleet') {
    const n = Math.max(1, Math.min(kind === 'fleet' ? MAX_FLEET : MAX_CARS, parseInt(count, 10) || 1));
    return Math.min(MAX_JOB, n * cfg.online.car_minutes);
  }
  return Math.min(MAX_JOB, Math.max(30, parseInt(minutes, 10) || cfg.online.car_minutes));
}

export async function handleBook(request, env, url, ctx, helpers) {
  const { json, clean, sha256 } = helpers;
  const path = url.pathname;

  if (path === '/api/weather' && request.method === 'GET') {
    return json(await forecast(), 200, 'public, max-age=900');
  }
  if (path === '/api/book/config' && request.method === 'GET') {
    return json(publicConfig(await loadConfig(env)), 200, 'public, max-age=60');
  }
  if (path === '/api/book/days' && request.method === 'GET') {
    const cfg = await loadConfig(env);
    const kind = KINDS[url.searchParams.get('kind')] ? url.searchParams.get('kind') : 'auto';
    const count = parseInt(url.searchParams.get('count'), 10) || 1;
    const job = { kind, cars: kind === 'auto' ? count : 0, minutes: jobLength(cfg, kind, count, url.searchParams.get('minutes')) };
    const [days, wx] = await Promise.all([openDays(env, cfg, job), forecast()]);
    for (const d of days) d.wx = wx.days[d.date] || null;
    return json({ days });
  }
  if (path === '/api/book' && request.method === 'POST') {
    if (Number(request.headers.get('content-length') || 0) > 20000) return json({ error: 'Too large' }, 413);
    let b;
    try { b = await request.json(); } catch { return json({ error: 'Bad request' }, 400); }
    if (b.website) return json({ ok: true, status: 'pending' }); // honeypot

    const cfg = await loadConfig(env);
    if (!cfg.online.enabled) return json({ error: 'Online booking is not open yet. Please call or text (727) 598-TINT.' }, 403);

    const q = quote(cfg, b.answers);
    if (q.error) return json({ error: q.error }, 400);
    const film = q.films.some((f) => f.id === b.film) ? b.film : null;
    if (!film) return json({ error: 'Pick a film' }, 400);
    const job = { kind: q.kind, cars: q.kind === 'auto' ? q.cars : 0, minutes: jobLength(cfg, q.kind, q.cars, q.minutes) };

    const name = clean(b.name, 120);
    const phone = clean(b.phone, 40);
    const address = clean(b.address, 300);
    if (!name) return json({ error: 'Please add your name' }, 400);
    if (phone.replace(/\D/g, '').length < 10) return json({ error: 'Please add a phone number we can text' }, 400);
    if (address.length < 6) return json({ error: 'Please add the address where we should come' }, 400);
    const email = clean(b.email, 160);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'That email looks off' }, 400);

    const ip = request.headers.get('cf-connecting-ip') || '';
    const ipHash = ip ? await sha256(ip + '|solarshield') : '';
    if (ipHash) {
      const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE ip_hash = ? AND created_at > ?").bind(ipHash, since).first();
      if (recent && recent.n >= 3) return json({ error: 'Too many bookings from here. Please call or text (727) 598-TINT.' }, 429);
    }

    // Re-check the start time is still free for this job's length (someone may have just taken it).
    const days = await openDays(env, cfg, job);
    const day = days.find((d) => d.date === b.date);
    const start = day && day.status === 'open' && day.times.find((t) => t.t === b.start);
    if (!start) return json({ error: 'That time just filled up. Please pick another.', refresh: true }, 409);

    const total = q[film];
    // Cars book instantly (if he has that on); fleet, residential and commercial are requests he OKs.
    const status = q.kind === 'auto' && cfg.online.auto_confirm ? 'confirmed' : 'pending';
    const service = { auto: 'Automotive Tint', home: 'Residential Tint', biz: 'Commercial Tint', fleet: 'Fleet Tint' }[q.kind];
    const price = q.noPrice ? 'Quote needed' : (q.estimate ? 'est. ' : '') + dollars(total);
    const r = await env.DB.prepare(`INSERT INTO bookings
        (created_at, date, slot, start_time, duration_min, name, phone, address, service, vehicle, price, notes, status,
         email, source, quote_json, ip_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'online', ?, ?)`)
      .bind(new Date().toISOString(), b.date, slotAt(toMin(b.start)), b.start, job.minutes, name, phone, address, service, q.summary(film), price,
        clean(b.notes, 1000), status, email,
        JSON.stringify({ answers: b.answers, film, lines: q.lines.map((l) => ({ desc: l.desc, amount: l[film] })), total, estimate: q.estimate }),
        ipHash)
      .run();

    const when = dayLabel(b.date) + ' · ' + start.label;
    ctx.waitUntil(notifyOwner(env, {
      title: status === 'pending' ? 'New ' + KINDS[q.kind].toLowerCase() + ' request · needs your OK' : 'New job booked',
      body: `${when}\n${KINDS[q.kind]}: ${q.summary(film)}\n${price}`,
      url: '/admin/?booking=' + r.meta.last_row_id,
      tag: 'booking-' + r.meta.last_row_id,
    }));
    return json({ ok: true, status, when, price, summary: q.summary(film), estimate: q.estimate, kind: q.kind });
  }
  return json({ error: 'Not found' }, 404);
}

// ---------------------------------------------------------------- availability

export function localNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
export function addDays(s, n) {
  const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
function dow(s) { return DAYS[new Date(s + 'T12:00:00Z').getUTCDay()]; }
function toMin(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
export function clock(min) {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return ((h + 11) % 12 + 1) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm');
}
export function dayLabel(s) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(s + 'T12:00:00Z'));
}
function slotAt(m) { return m < 12 * 60 ? 'morning' : m < 17 * 60 ? 'afternoon' : 'evening'; }
function hhmm(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }

// The time a booking holds: [start, start + length + travel). Old bookings without a start time
// sit at the start of their arrival window; "all day" holds the whole day.
function held(cfg, b, open) {
  const len = Number(b.duration_min) || cfg.online.car_minutes;
  if (b.slot === 'allday') return [0, 24 * 60];
  const start = b.start_time ? toMin(b.start_time)
    : Math.max(open, b.slot === 'afternoon' ? 12 * 60 : b.slot === 'evening' ? 17 * 60 : 0);
  return [start, start + len + cfg.online.travel_min];
}

// Open start times on one day for `job` ({ kind, cars, minutes }).
// status: open | full | closed | toomany (one-customer day and more cars than it takes)
export function dayTimes(cfg, date, booked, job, now) {
  const h = cfg.hours[dow(date)];
  if (!h || !h.open || cfg.days_off.includes(date)) return { status: 'closed', times: [] };
  const open = toMin(h.start), last = toMin(h.end);
  if (h.one_job) {
    if (booked.length) return { status: 'full', times: [] };
    if (job.kind === 'auto' && job.cars > cfg.online.one_job_max_cars) return { status: 'toomany', times: [] };
  }
  const busy = booked.map((b) => held(cfg, b, open));
  const ahead = now ? (Date.parse(date) - Date.parse(now.date)) / 60000 - now.minutes : Infinity;
  const times = [];
  for (let t = open; t <= last; t += STEP_MIN) {
    if (ahead + t < cfg.online.lead_min) continue;
    const end = t + job.minutes + cfg.online.travel_min;
    if (busy.some(([a, z]) => t < z && a < end)) continue;
    times.push({ t: hhmm(t), label: clock(t) });
  }
  return { status: times.length ? 'open' : 'full', times };
}

async function openDays(env, cfg, job) {
  const now = localNow();
  const from = now.date, to = addDays(from, cfg.online.days_ahead);
  const { results = [] } = await env.DB.prepare(
    "SELECT date, slot, start_time, duration_min FROM bookings WHERE date BETWEEN ? AND ? AND status != 'cancelled'")
    .bind(from, to).all();
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = dayTimes(cfg, d, results.filter((b) => b.date === d), job, now);
    out.push({ date: d, status: r.status, times: r.times });
  }
  return out;
}
