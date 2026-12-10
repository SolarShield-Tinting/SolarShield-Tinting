// Public instant quote + online booking.
//   GET  /api/book/config        prices + options for the quote page
//   GET  /api/book/days?minutes= which days / arrival windows are open, with the forecast
//   POST /api/book               book it (prices recomputed here, never trusted from the page)
//   GET  /api/weather            7-day service-area forecast
// Customers pick an ARRIVAL WINDOW (morning / afternoon / evening), not an exact time, so the
// owner can still order his day by route. Windows come from his weekly hours in SETUP.

import { quote, FILMS, KINDS, dollars } from '../js/pricing.js';
import { loadConfig, publicConfig, DAYS } from './settings.js';
import { forecast } from './weather.js';
import { notifyOwner } from './push.js';

const TZ = 'America/New_York';
const TRAVEL_MIN = 30; // drive + setup buffer between jobs
export const WINDOWS = [
  { slot: 'morning', from: 0, to: 12 * 60 },
  { slot: 'afternoon', from: 12 * 60, to: 17 * 60 },
  { slot: 'evening', from: 17 * 60, to: 24 * 60 },
];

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
    const minutes = Math.min(600, Math.max(30, parseInt(url.searchParams.get('minutes'), 10) || 120));
    const [days, wx] = await Promise.all([openDays(env, cfg, minutes), forecast()]);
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
    const film = FILMS[b.film] ? b.film : null;
    if (!film) return json({ error: 'Pick Carbon or Ceramic' }, 400);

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

    // Re-check the window is still open for this job's length (someone may have just taken it).
    const days = await openDays(env, cfg, q.minutes);
    const day = days.find((d) => d.date === b.date);
    const win = day && day.windows.find((w) => w.slot === b.slot);
    if (!win || !win.ok) return json({ error: 'That time just filled up. Please pick another.', refresh: true }, 409);

    const total = q[film];
    const status = cfg.online.auto_confirm ? 'confirmed' : 'pending';
    const service = q.kind === 'auto' ? 'Automotive Tint' : q.kind === 'home' ? 'Residential Tint' : 'Commercial Tint';
    const price = (q.estimate ? 'est. ' : '') + dollars(total);
    const r = await env.DB.prepare(`INSERT INTO bookings
        (created_at, date, slot, start_time, duration_min, name, phone, address, service, vehicle, price, notes, status,
         email, source, quote_json, ip_hash)
        VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'online', ?, ?)`)
      .bind(new Date().toISOString(), b.date, b.slot, q.minutes, name, phone, address, service, q.summary(film), price,
        clean(b.notes, 1000), status, email,
        JSON.stringify({ answers: b.answers, film, lines: q.lines.map((l) => ({ desc: l.desc, amount: l[film] })), total, estimate: q.estimate }),
        ipHash)
      .run();

    const when = dayLabel(b.date) + ' · ' + win.label;
    ctx.waitUntil(notifyOwner(env, {
      title: status === 'pending' ? 'New booking request' : 'New job booked',
      body: `${when}\n${KINDS[q.kind]}: ${q.summary(film)}\n${price}`,
      url: '/admin/?booking=' + r.meta.last_row_id,
      tag: 'booking-' + r.meta.last_row_id,
    }));
    return json({ ok: true, status, when, price, summary: q.summary(film), estimate: q.estimate });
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
function slotOf(b) {
  if (b.slot === 'allday') return 'allday';
  if (b.start_time) {
    const m = toMin(b.start_time);
    return m < 12 * 60 ? 'morning' : m < 17 * 60 ? 'afternoon' : 'evening';
  }
  return WINDOWS.some((w) => w.slot === b.slot) ? b.slot : 'morning';
}

// The day's arrival windows (clipped to his hours), each with whether a job of `minutes` fits.
// The day is simulated in order: each window's booked jobs (+ travel) push the clock forward, the
// new job goes after the jobs already in its window, it must arrive before the window ends, and
// everything still has to finish by closing time. Windows too short for this job are left out.
export function dayWindows(cfg, date, booked, minutes, now) {
  const h = cfg.hours[dow(date)];
  if (!h || !h.open || cfg.days_off.includes(date)) return { status: 'closed', windows: [] };
  const open = toMin(h.start), close = toMin(h.end);
  if (booked.some((b) => slotOf(b) === 'allday')) return { status: 'full', windows: [] };

  const wins = WINDOWS.map((w) => ({ ...w, from: Math.max(open, w.from), to: Math.min(close, w.to) }))
    .filter((w) => w.to - w.from >= 60);
  const used = (slot) => booked.filter((b) => slotOf(b) === slot).reduce((n, b) => n + (Number(b.duration_min) || 120) + TRAVEL_MIN, 0);

  const windows = [];
  for (const w of wins) {
    if (w.from + minutes > close) continue; // can never fit this job
    let t = open, arrive = null;
    for (const x of wins) {
      t = Math.max(t, x.from) + used(x.slot);
      if (x.slot === w.slot) { arrive = t; t += minutes + TRAVEL_MIN; }
    }
    let ok = arrive < w.to && t - TRAVEL_MIN <= close;
    if (ok && now) {
      const ahead = (Date.parse(date) - Date.parse(now.date)) / 60000 + w.from - now.minutes;
      if (ahead < cfg.online.lead_hours * 60) ok = false;
    }
    windows.push({ slot: w.slot, label: clock(w.from) + '–' + clock(w.to), ok });
  }
  if (!windows.length) return { status: wins.length ? 'full' : 'closed', windows };
  return { status: windows.some((w) => w.ok) ? 'open' : 'full', windows };
}

async function openDays(env, cfg, minutes) {
  const now = localNow();
  const from = now.date, to = addDays(from, cfg.online.days_ahead);
  const { results = [] } = await env.DB.prepare(
    "SELECT date, slot, start_time, duration_min FROM bookings WHERE date BETWEEN ? AND ? AND status != 'cancelled'")
    .bind(from, to).all();
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = dayWindows(cfg, d, results.filter((b) => b.date === d), minutes, now);
    out.push({ date: d, status: r.status, windows: r.windows });
  }
  return out;
}
