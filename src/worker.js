// SolarShield Worker: serves the static site, saves quote requests, and runs the
// owner's admin (requests inbox + booking calendar).
//
// Security model
// - /api/quote is public (the site's quote form). Validated, size-limited, honeypot, rate-limited.
// - /admin/* and /api/admin/* need a valid Cloudflare Access login (email one-time code).
//   The Worker checks the Access JWT itself, so the admin stays locked even if Access is
//   misconfigured or the request comes in through another hostname. With no Access settings
//   configured, the admin is simply closed.
// - Local dev only: DEV_ADMIN_BYPASS=1 (in .dev.vars) opens the admin on localhost/127.0.0.1.
// - /api/book/* + /api/weather are public (instant quote + online booking, see booking.js).
//   Prices are always recomputed on the server.

import { handleBook, localNow, clock } from './booking.js';
import { loadConfig, loadHome, sanitize, saveSetting } from './settings.js';
import { notifyOwner, pushReady, vapidPublicKey, validSubscription } from './push.js';
import { geocode } from './geo.js';
import { forecast } from './weather.js';
import { publicPhotos, photoFile, adminPhotos } from './photos.js';

const ADMIN_PATHS = /^\/(admin(\/|$)|api\/admin\/)/;
const STATUSES = ['new', 'contacted', 'booked', 'lost', 'archived'];
const SLOTS = ['morning', 'afternoon', 'evening', 'allday'];
const BOOKING_STATUSES = ['pending', 'confirmed', 'done', 'cancelled'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/quote') return await handleQuote(request, env, ctx);
      if (url.pathname.startsWith('/api/book') || url.pathname === '/api/weather') {
        return await handleBook(request, env, url, ctx, { json, clean, sha256 });
      }

      if (url.pathname === '/api/photos' && request.method === 'GET') return await publicPhotos(env, json);
      const pic = url.pathname.match(/^\/photos\/(\d{1,9})(-t)?\.jpg$/);
      if (pic && request.method === 'GET') return await photoFile(env, Number(pic[1]), !!pic[2]);

      const rcpt = url.pathname.match(/^\/r\/([A-Za-z0-9_-]{20,40})\/?$/);
      if (rcpt) return await receiptPage(env, rcpt[1]);

      if (ADMIN_PATHS.test(url.pathname)) {
        // The Access login only covers the bare domain, so send www admin pages there.
        if (url.hostname.startsWith('www.') && request.method === 'GET' && url.pathname.startsWith('/admin')) {
          url.hostname = url.hostname.slice(4);
          return Response.redirect(url.toString(), 301);
        }
        const who = await adminIdentity(request, env, url);
        if (!who) return deny(url);
        if (url.pathname.startsWith('/api/admin/')) return await handleAdminApi(request, env, url, who, ctx);
        const res = await env.ASSETS.fetch(request);
        return withHeaders(res, { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
      }

      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error('worker error', err && err.stack || err);
      return json({ error: 'Server error' }, 500);
    }
  },

  // Every morning (cron in wrangler.jsonc): "today's jobs" on the owner's phone.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(morningPush(env));
  },
};

async function morningPush(env) {
  const now = localNow();
  if (Math.floor(now.minutes / 60) !== 7) return; // cron fires 11:00 + 12:00 UTC; only the one that is 7am in Florida sends
  const sent = await env.DB.prepare("SELECT value FROM settings WHERE key = 'morning_push'").first();
  if (sent && sent.value === JSON.stringify(now.date)) return;
  await saveSetting(env, 'morning_push', now.date);
  const { results = [] } = await env.DB.prepare(
    "SELECT slot, start_time, status FROM bookings WHERE date = ? AND status IN ('confirmed','pending')").bind(now.date).all();
  if (!results.length) return;
  const order = { morning: 0, allday: 0, afternoon: 1, evening: 2 };
  const label = { morning: 'morning', allday: 'all day', afternoon: 'afternoon', evening: 'evening' };
  const firstJob = results.slice().sort((a, b) =>
    (order[a.slot] ?? 3) - (order[b.slot] ?? 3) || (a.start_time || '99').localeCompare(b.start_time || '99'))[0];
  const first = firstJob.start_time
    ? clock(Number(firstJob.start_time.slice(0, 2)) * 60 + Number(firstJob.start_time.slice(3)))
    : label[firstJob.slot] || 'morning';
  const wx = (await forecast()).days[now.date];
  const pending = results.filter((b) => b.status === 'pending').length;
  await notifyOwner(env, {
    title: `${results.length} job${results.length === 1 ? '' : 's'} today`,
    body: [`First: ${first}`, wx ? `${wx.hi}°, ${wx.rain}% rain` : '', pending ? `${pending} still need your OK` : ''].filter(Boolean).join(' · ') + '\nTap to plan the route.',
    url: '/admin/?route=' + now.date,
    tag: 'morning-' + now.date,
  });
}

// ---------------------------------------------------------------- public quote form

async function handleQuote(request, env, ctx) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 20000) return json({ error: 'Too large' }, 413);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'Bad request' }, 400); }

  // Honeypot: real people never fill the hidden "website" field. Pretend success.
  if (body.website) return json({ ok: true });

  const name = clean(body.name, 120);
  const phone = clean(body.phone, 40);
  if (!name || phone.replace(/\D/g, '').length < 7) return json({ error: 'Name and phone are required' }, 400);

  const preferredDate = DATE_RE.test(body.preferred_date || '') ? body.preferred_date : null;
  const preferredTime = ['morning', 'afternoon'].includes(body.preferred_time) ? body.preferred_time : 'flexible';
  const count = parseInt(body.vehicle_count, 10);

  const ip = request.headers.get('cf-connecting-ip') || '';
  const ipHash = ip ? await sha256(ip + '|solarshield') : '';
  const now = new Date();
  if (ipHash) {
    const since = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
    const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM requests WHERE ip_hash = ? AND created_at > ?')
      .bind(ipHash, since).first();
    if (recent && recent.n >= 5) return json({ error: 'Too many requests, please call or text us' }, 429);
  }

  await env.DB.prepare(`INSERT INTO requests
      (created_at, name, phone, service, vehicle_count, vehicle_details, details, preferred_date, preferred_time, source, ip_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(now.toISOString(), name, phone, clean(body.service, 80),
      Number.isFinite(count) && count > 0 && count <= 500 ? count : null,
      clean(body.vehicle_details, 300), clean(body.details, 2000),
      preferredDate, preferredTime, clean(body.source, 80), ipHash)
    .run();
  ctx.waitUntil(notifyOwner(env, {
    title: 'New quote request',
    body: [clean(body.service, 80) || 'Quote', clean(body.vehicle_details, 80)].filter(Boolean).join(' · '),
    url: '/admin/',
    tag: 'request',
  }).catch(() => {}));
  return json({ ok: true });
}

// ---------------------------------------------------------------- admin API

async function handleAdminApi(request, env, url, who, ctx) {
  const m = request.method;
  const parts = url.pathname.replace(/^\/api\/admin\//, '').split('/').filter(Boolean);
  const [res, idStr] = parts;
  const id = idStr && res !== 'push' ? parseInt(idStr, 10) : null;
  if (idStr && res !== 'push' && !Number.isInteger(id)) return json({ error: 'Bad id' }, 400);

  // State-changing calls must come from our own pages (blocks cross-site form posts).
  if (m !== 'GET') {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return json({ error: 'Bad origin' }, 403);
  }

  if (res === 'me' && m === 'GET') return json({ email: who });

  if (res === 'summary' && m === 'GET') {
    const today = url.searchParams.get('today');
    const day = DATE_RE.test(today || '') ? today : new Date().toISOString().slice(0, 10);
    const [newReq, todayJobs, upcoming, pending] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS n FROM requests WHERE status = 'new'").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE date = ? AND status != 'cancelled'").bind(day).first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE date >= ? AND status = 'confirmed'").bind(day).first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE status = 'pending'").first(),
    ]);
    return json({ new_requests: newReq.n, today_jobs: todayJobs.n, upcoming_jobs: upcoming.n, pending: pending.n });
  }

  if (res === 'requests') {
    if (m === 'GET' && !id) {
      const status = url.searchParams.get('status');
      const rows = status === 'open'
        ? await env.DB.prepare("SELECT * FROM requests WHERE status IN ('new','contacted') ORDER BY created_at DESC LIMIT 200").all()
        : STATUSES.includes(status)
          ? await env.DB.prepare('SELECT * FROM requests WHERE status = ? ORDER BY created_at DESC LIMIT 200').bind(status).all()
          : await env.DB.prepare('SELECT * FROM requests ORDER BY created_at DESC LIMIT 200').all();
      return json({ requests: rows.results.map(stripPrivate) });
    }
    if (m === 'PATCH' && id) {
      const b = await readJson(request);
      const sets = []; const vals = [];
      if (b.status !== undefined) {
        if (!STATUSES.includes(b.status)) return json({ error: 'Bad status' }, 400);
        sets.push('status = ?'); vals.push(b.status);
      }
      if (b.admin_notes !== undefined) { sets.push('admin_notes = ?'); vals.push(clean(b.admin_notes, 2000)); }
      if (!sets.length) return json({ error: 'Nothing to change' }, 400);
      await env.DB.prepare(`UPDATE requests SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
      const row = await env.DB.prepare('SELECT * FROM requests WHERE id = ?').bind(id).first();
      return row ? json({ request: stripPrivate(row) }) : json({ error: 'Not found' }, 404);
    }
    if (m === 'DELETE' && id) {
      // Spam cleanup. A job booked from this request stays; it just loses the link.
      const r = await env.DB.batch([
        env.DB.prepare('UPDATE bookings SET request_id = NULL WHERE request_id = ?').bind(id),
        env.DB.prepare('DELETE FROM requests WHERE id = ?').bind(id),
      ]);
      return r[1].meta.changes ? json({ ok: true }) : json({ error: 'Not found' }, 404);
    }
  }

  if (res === 'bookings') {
    if (m === 'GET' && !id) {
      if (url.searchParams.get('status') === 'pending') {
        const rows = await env.DB.prepare("SELECT * FROM bookings WHERE status = 'pending' ORDER BY date, slot LIMIT 100").all();
        return json({ bookings: rows.results.map(stripPrivate) });
      }
      const from = url.searchParams.get('from'); const to = url.searchParams.get('to');
      if (!DATE_RE.test(from || '') || !DATE_RE.test(to || '')) return json({ error: 'from/to required' }, 400);
      const rows = await env.DB.prepare('SELECT * FROM bookings WHERE date BETWEEN ? AND ? ORDER BY date, slot, start_time').bind(from, to).all();
      return json({ bookings: rows.results.map(stripPrivate) });
    }
    if (m === 'POST' && !id) {
      const b = await readJson(request);
      const v = bookingFields(b, true);
      if (v.error) return json(v, 400);
      const requestId = Number.isInteger(b.request_id) ? b.request_id : null;
      const r = await env.DB.prepare(`INSERT INTO bookings
          (created_at, request_id, date, slot, start_time, duration_min, name, phone, address, service, vehicle, price, notes, status, email)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)`)
        .bind(new Date().toISOString(), requestId, v.date, v.slot, v.start_time, v.duration_min,
          v.name, v.phone, v.address, v.service, v.vehicle, v.price, v.notes, v.email)
        .run();
      if (requestId) await env.DB.prepare("UPDATE requests SET status = 'booked' WHERE id = ?").bind(requestId).run();
      const row = await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(r.meta.last_row_id).first();
      return json({ booking: stripPrivate(row) }, 201);
    }
    if (m === 'PATCH' && id) {
      const b = await readJson(request);
      const v = bookingFields(b, false);
      if (v.error) return json(v, 400);
      const keys = Object.keys(v);
      if (b.status !== undefined) {
        if (!BOOKING_STATUSES.includes(b.status)) return json({ error: 'Bad status' }, 400);
        keys.push('status'); v.status = b.status;
      }
      if (!keys.length) return json({ error: 'Nothing to change' }, 400);
      await env.DB.prepare(`UPDATE bookings SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ?`)
        .bind(...keys.map(k => v[k]), id).run();
      const row = await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
      return row ? json({ booking: stripPrivate(row) }) : json({ error: 'Not found' }, 404);
    }
  }

  if (res === 'receipts') {
    if (m === 'GET' && !id) {
      const bid = parseInt(url.searchParams.get('booking_id') || '', 10);
      const rows = Number.isInteger(bid)
        ? await env.DB.prepare('SELECT * FROM receipts WHERE booking_id = ? ORDER BY created_at DESC').bind(bid).all()
        : await env.DB.prepare('SELECT * FROM receipts ORDER BY created_at DESC LIMIT 100').all();
      return json({ receipts: rows.results.map(receiptOut) });
    }
    if (m === 'POST' && !id) {
      const v = receiptFields(await readJson(request));
      if (v.error) return json(v, 400);
      const token = randomToken();
      const r = await env.DB.prepare(`INSERT INTO receipts
          (created_at, token, booking_id, customer, phone, email, service, vehicle, address, items,
           discount_cents, tip_cents, total_cents, paid_with, note, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid')`)
        .bind(new Date().toISOString(), token, v.booking_id, v.customer, v.phone, v.email, v.service, v.vehicle,
          v.address, JSON.stringify(v.items), v.discount_cents, v.tip_cents, v.total_cents, v.paid_with, v.note)
        .run();
      if (v.booking_id) await env.DB.prepare("UPDATE bookings SET status = 'done' WHERE id = ? AND status = 'confirmed'").bind(v.booking_id).run();
      const row = await env.DB.prepare('SELECT * FROM receipts WHERE id = ?').bind(r.meta.last_row_id).first();
      return json({ receipt: receiptOut(row) }, 201);
    }
    if (m === 'PATCH' && id) {
      const b = await readJson(request);
      if (!['paid', 'void'].includes(b.status)) return json({ error: 'Bad status' }, 400);
      await env.DB.prepare('UPDATE receipts SET status = ? WHERE id = ?').bind(b.status, id).run();
      const row = await env.DB.prepare('SELECT * FROM receipts WHERE id = ?').bind(id).first();
      return row ? json({ receipt: receiptOut(row) }) : json({ error: 'Not found' }, 404);
    }
  }

  if (res === 'photos') return await adminPhotos(request, env, id, json, clean);

  // ---- SETUP: prices, hours, online booking, home base
  if (res === 'settings') {
    if (m === 'GET') {
      const [config, home] = await Promise.all([loadConfig(env), loadHome(env)]);
      return json({ config, home });
    }
    if (m === 'PUT') {
      const b = await readJson(request);
      const config = sanitize(b.config);
      await saveSetting(env, 'config', config);
      let home = await loadHome(env);
      if (b.home_address !== undefined) {
        const address = clean(b.home_address, 300);
        if (address !== home.address || home.lat == null) {
          const pt = address ? await geocode(address) : null;
          home = { address, lat: pt ? pt.lat : null, lng: pt ? pt.lng : null };
          await saveSetting(env, 'home', home);
        }
      }
      return json({ config, home });
    }
  }

  // ---- Route planning: the day's jobs with map points (looked up once per address).
  if (res === 'route') {
    if (m === 'GET') {
      const date = url.searchParams.get('date');
      if (!DATE_RE.test(date || '')) return json({ error: 'date required' }, 400);
      const { results = [] } = await env.DB.prepare(
        "SELECT * FROM bookings WHERE date = ? AND status != 'cancelled' ORDER BY route_pos, slot, start_time").bind(date).all();
      const todo = results.filter((b) => b.address && b.address !== b.geo_addr).slice(0, 12);
      await Promise.all(todo.map(async (b) => {
        const pt = await geocode(b.address);
        b.lat = pt ? pt.lat : null; b.lng = pt ? pt.lng : null; b.geo_addr = b.address;
        await env.DB.prepare('UPDATE bookings SET lat = ?, lng = ?, geo_addr = ? WHERE id = ?').bind(b.lat, b.lng, b.address, b.id).run();
      }));
      const wx = (await forecast()).days[date] || null;
      return json({ date, home: await loadHome(env), jobs: results.map(stripPrivate), wx });
    }
    if (m === 'POST') {
      const b = await readJson(request);
      if (!DATE_RE.test(b.date || '') || !Array.isArray(b.order)) return json({ error: 'date + order required' }, 400);
      const ids = b.order.map(Number).filter(Number.isInteger).slice(0, 50);
      await env.DB.batch(ids.map((bid, i) => env.DB.prepare('UPDATE bookings SET route_pos = ? WHERE id = ? AND date = ?').bind(i + 1, bid, b.date)));
      return json({ ok: true });
    }
  }

  // ---- Push notifications (owner's phone)
  if (res === 'push') {
    if (m === 'GET' && !idStr) {
      const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subs').first();
      return json({ ready: pushReady(env), key: pushReady(env) ? vapidPublicKey(env) : null, devices: n.n });
    }
    if (m === 'POST' && parts[1] === 'subscribe') {
      const s = validSubscription(await readJson(request));
      if (!s) return json({ error: 'Bad subscription' }, 400);
      await env.DB.prepare(`INSERT INTO push_subs (endpoint, p256dh, auth, created_at, label) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`)
        .bind(s.endpoint, s.p256dh, s.auth, new Date().toISOString(), clean(request.headers.get('user-agent'), 120)).run();
      return json({ ok: true });
    }
    if (m === 'POST' && parts[1] === 'unsubscribe') {
      const b = await readJson(request);
      await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(String(b.endpoint || '')).run();
      return json({ ok: true });
    }
    if (m === 'POST' && parts[1] === 'test') {
      const r = await notifyOwner(env, { title: 'SolarShield Dispatch', body: 'Notifications are on. You\'ll get new bookings here.', url: '/admin/', tag: 'test' });
      return json(r);
    }
  }

  return json({ error: 'Not found' }, 404);
}

// ---------------------------------------------------------------- receipts

const PAID_WITH = { cash: 'Cash', card: 'Card', zelle: 'Zelle', venmo: 'Venmo', cashapp: 'Cash App', check: 'Check', other: 'Other' };
const MAX_CENTS = 10000000; // $100,000

function cents(v) {
  const n = Math.round(Number(String(v ?? '').replace(/[$,\s]/g, '')) * 100);
  return Number.isFinite(n) && n >= 0 && n <= MAX_CENTS ? n : null;
}

// Validates a new receipt; the total is always worked out here, never trusted from the page.
function receiptFields(b) {
  const customer = clean(b.customer, 120);
  if (!customer) return { error: 'Customer name is required' };
  const list = Array.isArray(b.items) ? b.items.slice(0, 20) : [];
  const items = [];
  for (const it of list) {
    const desc = clean(it && it.desc, 120);
    const c = cents(it && it.amount);
    if (!desc && !c) continue;
    if (!desc) return { error: 'Every line needs a description' };
    if (c === null) return { error: 'Check the amount on "' + desc + '"' };
    items.push({ desc, cents: c });
  }
  if (!items.length) return { error: 'Add at least one line' };
  const discount = b.discount === '' || b.discount == null ? 0 : cents(b.discount);
  const tip = b.tip === '' || b.tip == null ? 0 : cents(b.tip);
  if (discount === null || tip === null) return { error: 'Check the discount / tip' };
  const subtotal = items.reduce((s, it) => s + it.cents, 0);
  const total = subtotal - discount + tip;
  if (total < 0) return { error: 'Discount is bigger than the total' };
  const email = clean(b.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'That email looks off' };
  return {
    booking_id: Number.isInteger(b.booking_id) ? b.booking_id : null,
    customer, phone: clean(b.phone, 40), email,
    service: clean(b.service, 80), vehicle: clean(b.vehicle, 300), address: clean(b.address, 300),
    items, discount_cents: discount, tip_cents: tip, total_cents: total,
    paid_with: PAID_WITH[b.paid_with] ? b.paid_with : 'cash', note: clean(b.note, 600),
  };
}

function receiptOut(row) {
  let items = [];
  try { items = JSON.parse(row.items); } catch {}
  return { ...row, items, number: receiptNo(row.id), path: '/r/' + row.token };
}
function receiptNo(id) { return 'R-' + String(id).padStart(4, '0'); }
function money(c) { return '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function escHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// The page a customer opens from the texted / emailed link.
async function receiptPage(env, token) {
  const row = await env.DB.prepare('SELECT * FROM receipts WHERE token = ?').bind(token).first();
  const head = { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
  if (!row) return new Response('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Receipt not found</title><p style="font-family:system-ui;padding:24px">This receipt link isn\'t valid. Call or text (727) 598-TINT and we\'ll resend it.</p>', { status: 404, headers: head });
  const r = receiptOut(row);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(r.created_at));
  const subtotal = r.items.reduce((s, it) => s + it.cents, 0);
  const vehicleJob = /auto|fleet|windshield|vehicle|car|truck/i.test(r.service + ' ' + r.vehicle) && !/resid|commer/i.test(r.service);
  const lines = r.items.map(it => `<tr><td>${escHtml(it.desc)}</td><td class="amt">${money(it.cents)}</td></tr>`).join('');
  const extra = (r.discount_cents ? `<tr class="sub"><td>Discount</td><td class="amt">-${money(r.discount_cents)}</td></tr>` : '') +
    (r.tip_cents ? `<tr class="sub"><td>Tip</td><td class="amt">${money(r.tip_cents)}</td></tr>` : '');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Receipt ${r.number} · SolarShield Mobile Tinting</title>
<style>
  *{box-sizing:border-box} body{margin:0;background:#e9e7e1;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:#15171a}
  .sheet{max-width:460px;margin:0 auto;background:#fff;min-height:100vh;box-shadow:0 0 0 1px #d8d4c8}
  .band{background:#0b0c0f;padding:22px 22px 18px;border-bottom:4px solid #ffd000}
  .band img{height:40px;width:auto;display:block}
  .band p{margin:10px 0 0;color:#c7cad2;font-size:13px}
  .band a{color:#ffd000;text-decoration:none;font-weight:600}
  main{padding:22px}
  .void{background:#fee2e2;color:#991b1b;font-weight:800;text-align:center;padding:10px;border-radius:8px;margin-bottom:16px;letter-spacing:.06em}
  .row{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
  .no{font-weight:800;font-size:13px;letter-spacing:.12em;color:#6b6656}
  .day{font-size:13px;color:#6b6656}
  h1{margin:6px 0 2px;font-size:26px;line-height:1.1}
  .what{color:#4b4f58;font-size:14px;margin:0}
  table{width:100%;border-collapse:collapse;margin:20px 0 6px;font-size:15px}
  td{padding:10px 0;border-bottom:1px dashed #d9d4c4;vertical-align:top}
  td.amt{text-align:right;white-space:nowrap;padding-left:12px;font-variant-numeric:tabular-nums}
  tr.sub td{color:#4b4f58;font-size:14px}
  .total{display:flex;justify-content:space-between;align-items:baseline;margin-top:8px;padding:14px 16px;background:#0b0c0f;color:#fff;border-radius:10px}
  .total span{font-size:13px;letter-spacing:.12em;font-weight:700;color:#ffd000}
  .total b{font-size:30px;font-variant-numeric:tabular-nums}
  .paid{margin:12px 0 0;font-size:14px;color:#15803d;font-weight:700}
  .note{margin:14px 0 0;font-size:14px;color:#4b4f58;white-space:pre-wrap}
  .warranty{margin:20px 0 0;padding:12px 14px;border:2px solid #ffd000;border-radius:10px;font-size:14px;font-weight:600}
  .thanks{margin:22px 0 0;font-size:14px;color:#4b4f58}
  .print{margin:22px 0 8px;width:100%;padding:14px;border:0;border-radius:10px;background:#ffd000;font:inherit;font-weight:800;font-size:16px;cursor:pointer}
  @media print{body{background:#fff}.sheet{box-shadow:none}.print{display:none}}
</style></head><body><div class="sheet">
<header class="band"><img src="/images/solar_shield_logo.png" alt="SolarShield Mobile Tinting">
<p>Mobile window tinting · <a href="tel:7275988468">(727) 598-TINT</a> · solarshieldmobiletinting.com</p></header>
<main>
${r.status === 'void' ? '<div class="void">THIS RECEIPT WAS VOIDED</div>' : ''}
<div class="row"><span class="no">RECEIPT ${r.number}</span><span class="day">${escHtml(day)}</span></div>
<h1>${escHtml(r.customer)}</h1>
<p class="what">${escHtml([r.service, r.vehicle].filter(Boolean).join(' · '))}</p>
<table>${lines}${(r.discount_cents || r.tip_cents) ? `<tr class="sub"><td>Subtotal</td><td class="amt">${money(subtotal)}</td></tr>` : ''}${extra}</table>
<div class="total"><span>TOTAL</span><b>${money(r.total_cents)}</b></div>
${r.status === 'paid' ? `<p class="paid">&#10003; Paid in full · ${escHtml(PAID_WITH[r.paid_with] || 'Other')}</p>` : ''}
${r.note ? `<p class="note">${escHtml(r.note)}</p>` : ''}
${vehicleJob ? '<p class="warranty">Lifetime warranty for as long as you own the vehicle.</p>' : ''}
<p class="thanks">Thank you for choosing SolarShield Mobile Tinting! Questions about your tint? Call or text (727) 598-TINT.</p>
<button class="print" onclick="window.print()">Save or print this receipt</button>
</main></div></body></html>`;
  return new Response(html, { headers: head });
}

// Validates booking input. `full` = creating (date + name required); otherwise only given fields.
function bookingFields(b, full) {
  const out = {};
  if (full || b.date !== undefined) {
    if (!DATE_RE.test(b.date || '')) return { error: 'Pick a date' };
    out.date = b.date;
  }
  if (full || b.slot !== undefined) {
    out.slot = SLOTS.includes(b.slot) ? b.slot : 'morning';
  }
  if (full || b.start_time !== undefined) {
    out.start_time = TIME_RE.test(b.start_time || '') ? b.start_time : null;
  }
  if (full || b.duration_min !== undefined) {
    const d = parseInt(b.duration_min, 10);
    out.duration_min = Number.isFinite(d) && d >= 15 && d <= 1440 ? d : 120;
  }
  if (full || b.name !== undefined) {
    out.name = clean(b.name, 120);
    if (!out.name) return { error: 'Customer name is required' };
  }
  for (const [k, max] of [['phone', 40], ['address', 300], ['service', 80], ['vehicle', 300], ['price', 40], ['notes', 2000], ['email', 160]]) {
    if (full || b[k] !== undefined) out[k] = clean(b[k], max);
  }
  return out;
}

// ---------------------------------------------------------------- Cloudflare Access check

let jwksCache = { at: 0, keys: null, team: '' };

async function adminIdentity(request, env, url) {
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (local && env.DEV_ADMIN_BYPASS === '1') return 'dev@localhost';

  const team = (env.ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const aud = env.ACCESS_AUD || '';
  if (!team || !aud) return null; // not set up yet -> closed

  const token = request.headers.get('cf-access-jwt-assertion') || cookie(request, 'CF_Authorization');
  if (!token) return null;
  const [h64, p64, s64] = token.split('.');
  if (!h64 || !p64 || !s64) return null;

  let header, payload;
  try { header = JSON.parse(b64urlText(h64)); payload = JSON.parse(b64urlText(p64)); } catch { return null; }
  if (header.alg !== 'RS256') return null;

  const now = Math.floor(Date.now() / 1000);
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) return null;
  if (payload.iss !== `https://${team}`) return null;
  if (!payload.exp || payload.exp < now - 30) return null;
  if (payload.nbf && payload.nbf > now + 30) return null;

  const key = await accessKey(team, header.kid);
  if (!key) return null;
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(s64),
    new TextEncoder().encode(`${h64}.${p64}`));
  if (!ok) return null;

  // Optional extra lock: only these emails, even if the Access policy is loosened later.
  const allow = (env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  const email = String(payload.email || '').toLowerCase();
  if (allow.length && !allow.includes(email)) return null;
  return email || 'access-user';
}

async function accessKey(team, kid) {
  const fresh = jwksCache.team === team && Date.now() - jwksCache.at < 60 * 60 * 1000;
  if (!fresh || !jwksCache.keys || !jwksCache.keys.has(kid)) {
    const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
    if (!res.ok) return null;
    const { keys = [] } = await res.json();
    const map = new Map();
    for (const jwk of keys) {
      if (jwk.kty !== 'RSA') continue;
      map.set(jwk.kid, await crypto.subtle.importKey('jwk', jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
    }
    jwksCache = { at: Date.now(), keys: map, team };
  }
  return jwksCache.keys.get(kid) || null;
}

function deny(url) {
  if (url.pathname.startsWith('/api/')) return json({ error: 'Login required' }, 401);
  return new Response('SolarShield admin: login required.', {
    status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex' },
  });
}

// ---------------------------------------------------------------- helpers

function json(data, status = 200, cache = 'no-store') {
  return new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache },
  });
}
function withHeaders(res, extra) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(extra)) r.headers.set(k, v);
  return r;
}
async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}
function clean(v, max) {
  return String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}
function stripPrivate(row) {
  const { ip_hash, geo_addr, ...rest } = row;
  return rest;
}
function cookie(request, name) {
  const c = request.headers.get('cookie') || '';
  const m = c.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : '';
}
function b64urlBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, ch => ch.charCodeAt(0));
}
function b64urlText(s) {
  return new TextDecoder().decode(b64urlBytes(s));
}
async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('');
}
