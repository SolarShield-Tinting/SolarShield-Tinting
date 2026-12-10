// Web Push to the owner's phone (the installed Dispatch app). Standard VAPID + aes128gcm
// (RFC 8291 / 8292) with built-in WebCrypto, no libraries.
// Secret: VAPID_PRIVATE_JWK (a P-256 private key as JWK). Without it, push is simply off.

const enc = new TextEncoder();
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|android\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

export function b64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s) {
  s = String(s || '');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function concat(...parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function pushReady(env) { return !!env.VAPID_PRIVATE_JWK; }

export function vapidPublicKey(env) {
  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  return b64u(concat(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y)));
}

export function validSubscription(s) {
  if (!s || typeof s !== 'object' || !s.keys) return null;
  let u;
  try { u = new URL(String(s.endpoint)); } catch { return null; }
  if (u.protocol !== 'https:' || !PUSH_HOSTS.test(u.hostname)) return null;
  const p256dh = String(s.keys.p256dh || ''), auth = String(s.keys.auth || '');
  try { if (unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) return null; } catch { return null; }
  return { endpoint: u.toString(), p256dh, auth };
}

async function vapidHeader(env, endpoint) {
  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: 'https://solarshieldmobiletinting.com',
  })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + claims));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${vapidPublicKey(env)}`;
}

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

// RFC 8291 message encryption. `fixed` (salt + sender key pair) is only for the test vector.
export async function encryptPayload(text, p256dh, auth, fixed = {}) {
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  const salt = fixed.salt || crypto.getRandomValues(new Uint8Array(16));
  const as = fixed.keys || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key,
    concat(enc.encode(text), new Uint8Array([2]))));

  const head = new Uint8Array(21 + asPublic.length);
  head.set(salt, 0);
  new DataView(head.buffer).setUint32(16, 4096);
  head[20] = asPublic.length;
  head.set(asPublic, 21);
  return concat(head, sealed);
}

export async function sendPush(env, sub, msg) {
  const body = await encryptPayload(JSON.stringify(msg), sub.p256dh, sub.auth);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'high',
      Authorization: await vapidHeader(env, sub.endpoint),
    },
    body,
  });
  return res.status;
}

// Send to every phone the owner turned notifications on for. Dead subscriptions get removed.
// msg = { title, body, url, tag }
export async function notifyOwner(env, msg) {
  if (!pushReady(env)) return { sent: 0 };
  const { results = [] } = await env.DB.prepare('SELECT * FROM push_subs').all();
  let sent = 0;
  await Promise.all(results.map(async (s) => {
    try {
      const status = await sendPush(env, s, msg);
      if (status === 404 || status === 410) await env.DB.prepare('DELETE FROM push_subs WHERE id = ?').bind(s.id).run();
      else if (status < 300) sent++;
      else console.error('push status', status);
    } catch (err) {
      console.error('push error', err && err.message);
    }
  }));
  return { sent };
}
