// Owner's job photos. Uploaded from the admin PHOTOS tab, stored in D1, shown on the site.
//   public  GET /api/photos          list (no image bytes), cached 60s
//   public  GET /photos/<id>.jpg      full image   /photos/<id>-t.jpg thumbnail (cached for a year)
//   admin   GET/POST /api/admin/photos, PATCH/DELETE /api/admin/photos/<id>
// The phone resizes + re-encodes each photo before upload, which also drops GPS/EXIF data.

const CATS = ['car', 'truck', 'res-comm'];
const MAX_FULL = 1500000, MAX_THUMB = 300000; // D1 rows top out at 2 MB

function meta(r) {
  return { id: r.id, created_at: r.created_at, category: r.category, title: r.title, subtitle: r.subtitle,
    on_home: !!r.on_home, hidden: !!r.hidden, width: r.width, height: r.height,
    src: `/photos/${r.id}.jpg`, thumb: `/photos/${r.id}-t.jpg` };
}
const COLS = 'id, created_at, category, title, subtitle, on_home, hidden, width, height';

export async function publicPhotos(env, json) {
  const { results = [] } = await env.DB.prepare(`SELECT ${COLS} FROM photos WHERE hidden = 0 ORDER BY created_at DESC LIMIT 200`).all();
  return json({ photos: results.map(meta) }, 200, 'public, max-age=60');
}

export async function photoFile(env, id, thumb) {
  const row = await env.DB.prepare(`SELECT ${thumb ? 'thumb' : 'full'} AS img, hidden FROM photos WHERE id = ?`).bind(id).first();
  if (!row || row.hidden) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(row.img), {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
  });
}

function isJpeg(b) { return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff; }

export async function adminPhotos(request, env, id, json, clean) {
  const m = request.method;
  if (m === 'GET' && !id) {
    const { results = [] } = await env.DB.prepare(`SELECT ${COLS} FROM photos ORDER BY created_at DESC LIMIT 500`).all();
    return json({ photos: results.map(meta) });
  }
  if (m === 'POST' && !id) {
    if (Number(request.headers.get('content-length') || 0) > 2500000) return json({ error: 'Photo too big' }, 413);
    let form;
    try { form = await request.formData(); } catch { return json({ error: 'Bad upload' }, 400); }
    const full = form.get('full'), thumb = form.get('thumb');
    if (!full || !thumb || typeof full === 'string' || typeof thumb === 'string') return json({ error: 'Missing photo' }, 400);
    const fb = new Uint8Array(await full.arrayBuffer()), tb = new Uint8Array(await thumb.arrayBuffer());
    if (!isJpeg(fb) || !isJpeg(tb)) return json({ error: 'Photos must be JPEG' }, 400);
    if (fb.length > MAX_FULL || tb.length > MAX_THUMB) return json({ error: 'Photo too big' }, 413);
    const cat = CATS.includes(form.get('category')) ? form.get('category') : 'car';
    const w = Math.min(10000, parseInt(form.get('width'), 10) || 0), h = Math.min(10000, parseInt(form.get('height'), 10) || 0);
    const r = await env.DB.prepare(`INSERT INTO photos (created_at, category, title, subtitle, on_home, hidden, width, height, full, thumb)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`)
      .bind(new Date().toISOString(), cat, clean(form.get('title'), 80), clean(form.get('subtitle'), 80),
        form.get('on_home') === '1' ? 1 : 0, w, h, fb, tb).run();
    const row = await env.DB.prepare(`SELECT ${COLS} FROM photos WHERE id = ?`).bind(r.meta.last_row_id).first();
    return json({ photo: meta(row) }, 201);
  }
  if (m === 'PATCH' && id) {
    let b; try { b = await request.json(); } catch { b = {}; }
    const sets = [], vals = [];
    if (b.title !== undefined) { sets.push('title = ?'); vals.push(clean(b.title, 80)); }
    if (b.subtitle !== undefined) { sets.push('subtitle = ?'); vals.push(clean(b.subtitle, 80)); }
    if (b.category !== undefined) { if (!CATS.includes(b.category)) return json({ error: 'Bad category' }, 400); sets.push('category = ?'); vals.push(b.category); }
    if (b.on_home !== undefined) { sets.push('on_home = ?'); vals.push(b.on_home ? 1 : 0); }
    if (b.hidden !== undefined) { sets.push('hidden = ?'); vals.push(b.hidden ? 1 : 0); }
    if (!sets.length) return json({ error: 'Nothing to change' }, 400);
    await env.DB.prepare(`UPDATE photos SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
    const row = await env.DB.prepare(`SELECT ${COLS} FROM photos WHERE id = ?`).bind(id).first();
    return row ? json({ photo: meta(row) }) : json({ error: 'Not found' }, 404);
  }
  if (m === 'DELETE' && id) {
    await env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(id).run();
    return json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}
