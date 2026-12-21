// SolarShield Dispatch: PHOTOS. Snap or pick job photos, label them, post them to the site.
// Each photo is resized on the phone (max 1600px) and re-encoded as JPEG before upload, which
// also strips GPS/location data, so a customer's address never ends up in a public photo.
(() => {
  'use strict';
  const { api, toast, esc } = window.SSD;
  const $ = (id) => document.getElementById(id);
  const CATS = [['car', 'Car'], ['truck', 'Truck / SUV'], ['res-comm', 'Residential / Commercial']];
  const FILMS = [['Ceramic Window Tint', 'Ceramic'], ['Carbon Window Tint', 'Carbon'], ['Window Film', 'Home / Biz film']];
  let photos = [], drafts = [], editing = null, nextKey = 1, listTop = 0;

  // ------------------------------------------------------------ image prep
  function loadImg(file) {
    return new Promise((res, rej) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not read that photo')); };
      img.src = url;
    });
  }
  function encode(img, max, quality) {
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return new Promise((res) => c.toBlob((b) => res({ blob: b, w, h }), 'image/jpeg', quality));
  }
  async function prep(file) {
    const img = await loadImg(file);
    let full = await encode(img, 1600, 0.82);
    if (full.blob.size > 1400000) full = await encode(img, 1400, 0.7);
    const thumb = await encode(img, 640, 0.78);
    return { full, thumb, preview: URL.createObjectURL(thumb.blob) };
  }

  // ------------------------------------------------------------ screens
  async function openPhotos() {
    const el = $('photos');
    el.classList.remove('hidden');
    editing = null; listTop = 0;
    el.innerHTML = '';
    render();
    try { photos = (await api('photos')).photos; } catch { photos = []; }
    render();
  }
  function closePhotos() {
    if (drafts.length && !confirm('Leave without posting the photos you picked?')) return;
    drafts.forEach((d) => URL.revokeObjectURL(d.preview));
    drafts = [];
    $('photos').classList.add('hidden');
  }

  const chips = (key, list, val, attr) => `<div class="p-chips">${list.map(([v, t]) =>
    `<button type="button" class="p-chip ${val === v ? 'on' : ''}" data-${attr}="${esc(v)}" data-key="${key}">${esc(t)}</button>`).join('')}</div>`;

  function fields(key, p) {
    return `
      <div class="p-label">What is it?</div>${chips(key, CATS, p.category, 'cat')}
      <label class="p-field">Title<input data-key="${key}" data-f="title" maxlength="80" value="${esc(p.title)}" placeholder="2024 Tesla Model Y"></label>
      <div class="p-label">Film</div>${chips(key, FILMS, p.subtitle, 'film')}
      <div class="p-row"><span>Also show on the homepage</span>
        <button type="button" class="sw ${p.on_home ? 'on' : ''}" data-home="${key}" aria-pressed="${!!p.on_home}"><i></i></button></div>`;
  }

  function render() {
    const el = $('photos');
    if (editing) return renderEdit();
    const live = photos.filter((p) => !p.hidden).length;
    const old = el.querySelector('.s-list');
    if (old && !old.dataset.editing) listTop = old.scrollTop;
    el.innerHTML = `<div class="s-wrap">
      <div class="s-head"><h2>PHOTOS</h2><button type="button" class="close s-close" id="p-close" aria-label="Close">&times;</button></div>
      <div class="s-list p-list">
        <label class="btn-yellow p-add">+ ADD PHOTOS<input type="file" id="p-file" accept="image/*" multiple hidden></label>
        ${drafts.map((d) => `<div class="p-draft" data-draft="${d.key}">
            <div class="p-shot">${d.ready ? `<img src="${d.preview}" alt="">` : '<span>Getting it ready…</span>'}
              <button type="button" class="p-x" data-drop="${d.key}" aria-label="Remove">&times;</button></div>
            ${d.error ? `<p class="s-hint warn">${esc(d.error)}</p>` : fields(d.key, d)}
          </div>`).join('')}
        ${drafts.length ? '' : `<p class="s-hint">Tap Add Photos to take one or pick from your camera roll. Location info is removed before it's posted.</p>`}
        <div class="p-label">On your site · ${live} photo${live === 1 ? '' : 's'}</div>
        ${photos.length ? `<div class="p-grid">${photos.map((p) => `<button type="button" class="p-thumb ${p.hidden ? 'off' : ''}" data-edit="${p.id}">
            <img src="${esc(p.thumb)}" alt="" loading="lazy">${p.on_home ? '<i class="p-star">HOME</i>' : ''}${p.hidden ? '<i class="p-hid">HIDDEN</i>' : ''}</button>`).join('')}</div>`
          : '<p class="s-hint">Nothing uploaded yet. The photos already on the site stay as they are.</p>'}
      </div>
      ${drafts.length ? `<div class="s-save"><button type="button" class="btn-yellow" id="p-post" ${drafts.some((d) => !d.ready) ? 'disabled' : ''}>POST ${drafts.length > 1 ? drafts.length + ' PHOTOS' : 'PHOTO'}</button></div>` : '<div></div>'}
    </div>`;
    el.querySelector('.s-list').scrollTop = listTop;
    wire();
  }

  function renderEdit() {
    const p = editing;
    const old = $('photos').querySelector('.s-list');
    if (old && !old.dataset.editing) listTop = old.scrollTop;
    $('photos').innerHTML = `<div class="s-wrap">
      <div class="s-head"><h2>EDIT PHOTO</h2><button type="button" class="close s-close" id="p-back" aria-label="Back">&times;</button></div>
      <div class="s-list p-list" data-editing="1">
        <div class="p-shot big"><img src="${esc(p.src)}" alt=""></div>
        ${fields('edit', p)}
        <div class="d-actions">
          <button type="button" class="btn-line" id="p-hide">${p.hidden ? 'Show on site' : 'Hide from site'}</button>
          <button type="button" class="btn-line danger" id="p-del">Delete</button>
        </div>
      </div>
      <div class="s-save"><button type="button" class="btn-yellow" id="p-save">SAVE</button></div>
    </div>`;
    wire();
    $('p-back').onclick = () => { editing = null; render(); };
    $('p-save').onclick = () => saveEdit({ title: p.title, subtitle: p.subtitle, category: p.category, on_home: p.on_home });
    $('p-hide').onclick = () => saveEdit({ hidden: !p.hidden });
    $('p-del').onclick = async () => {
      if (!confirm('Delete this photo for good?')) return;
      await api('photos/' + p.id, { method: 'DELETE' });
      photos = photos.filter((x) => x.id !== p.id); editing = null; toast('Photo deleted'); render();
    };
  }

  async function saveEdit(body) {
    const { photo } = await api('photos/' + editing.id, { method: 'PATCH', body });
    photos = photos.map((x) => (x.id === photo.id ? photo : x));
    editing = null; toast('Saved'); render();
  }

  function target(key) { return key === 'edit' ? editing : drafts.find((d) => String(d.key) === String(key)); }

  function wire() {
    const el = $('photos');
    $('p-close')?.addEventListener('click', closePhotos);
    $('p-file')?.addEventListener('change', async (e) => {
      const files = [...e.target.files].slice(0, 12);
      e.target.value = '';
      for (const f of files) {
        const d = { key: nextKey++, category: drafts.length ? drafts[drafts.length - 1].category : 'car', title: '',
          subtitle: FILMS[0][0], on_home: false, ready: false };
        drafts.push(d);
        render();
        try { Object.assign(d, await prep(f), { ready: true }); } catch (err) { d.error = err.message; d.ready = true; }
        render();
      }
    });
    el.querySelectorAll('[data-drop]').forEach((b) => b.onclick = () => {
      const d = drafts.find((x) => String(x.key) === b.dataset.drop);
      if (d && d.preview) URL.revokeObjectURL(d.preview);
      drafts = drafts.filter((x) => x !== d); render();
    });
    el.querySelectorAll('[data-cat]').forEach((b) => b.onclick = () => {
      const t = target(b.dataset.key); t.category = b.dataset.cat;
      if (b.dataset.cat === 'res-comm' && t.subtitle !== 'Window Film' && !t.subtitleTouched) t.subtitle = 'Window Film';
      render();
    });
    el.querySelectorAll('[data-film]').forEach((b) => b.onclick = () => { const t = target(b.dataset.key); t.subtitle = b.dataset.film; t.subtitleTouched = true; render(); });
    el.querySelectorAll('[data-home]').forEach((b) => b.onclick = () => { const t = target(b.dataset.home); t.on_home = !t.on_home; render(); });
    el.querySelectorAll('[data-f]').forEach((i) => i.addEventListener('input', () => { target(i.dataset.key)[i.dataset.f] = i.value; }));
    el.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => {
      const p = photos.find((x) => x.id === Number(b.dataset.edit));
      if (p) { editing = { ...p }; render(); }
    });
    $('p-post')?.addEventListener('click', postAll);
  }

  async function postAll() {
    const btn = $('p-post');
    btn.disabled = true;
    const todo = drafts.filter((d) => d.ready && !d.error);
    let ok = 0;
    for (const d of todo) {
      btn.textContent = `POSTING ${ok + 1} OF ${todo.length}…`;
      const fd = new FormData();
      fd.append('full', d.full.blob, 'photo.jpg');
      fd.append('thumb', d.thumb.blob, 'thumb.jpg');
      fd.append('width', d.full.w); fd.append('height', d.full.h);
      fd.append('category', d.category); fd.append('title', d.title); fd.append('subtitle', d.subtitle);
      fd.append('on_home', d.on_home ? '1' : '0');
      try {
        const res = await fetch('/api/admin/photos', { method: 'POST', body: fd, credentials: 'same-origin' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Upload failed');
        photos.unshift(data.photo);
        URL.revokeObjectURL(d.preview);
        drafts = drafts.filter((x) => x !== d);
        ok++;
      } catch (err) {
        d.error = err.message === 'Failed to fetch' ? 'No connection. Try again.' : err.message;
      }
    }
    toast(ok ? `${ok} photo${ok === 1 ? '' : 's'} posted to the site` : 'Nothing posted', !ok);
    render();
  }

  window.SSD.openPhotos = openPhotos;
})();
