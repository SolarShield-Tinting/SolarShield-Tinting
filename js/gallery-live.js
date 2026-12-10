// Adds the owner's uploaded job photos (admin PHOTOS tab) to the gallery, newest first, in the
// same card style as the built-in ones. Gallery page: all of them. Homepage carousel: only the
// ones marked "Also show on the homepage". All text goes in via textContent (never as HTML).
(function () {
  var grid = document.getElementById('gallery-grid');   // gallery.html
  var track = document.getElementById('gallery-track'); // index.html carousel
  var host = grid || track;
  if (!host) return;

  function card(p) {
    var c = document.createElement('div');
    c.className = grid
      ? 'gallery-card group rounded-xl overflow-hidden shadow-xl border-2 border-white/10 hover:border-brand-yellow transition-all duration-300 cursor-pointer bg-black'
      : 'gallery-card group relative rounded-xl overflow-hidden shadow-lg border-2 border-white/10 hover:border-brand-yellow transition-all duration-300 cursor-pointer bg-black shrink-0 snap-start w-[80vw] max-w-[320px] sm:max-w-none sm:w-[calc(50%-12px)] lg:w-[calc(25%-18px)]';
    c.setAttribute('data-category', p.category);
    var box = document.createElement('div');
    box.className = 'aspect-[4/3] overflow-hidden bg-zinc-900';
    var img = document.createElement('img');
    img.src = p.thumb; img.loading = 'lazy';
    img.alt = (p.title ? p.title + ' ' : '') + (p.subtitle || 'window tint') + ' by SolarShield';
    img.className = 'w-full h-full object-cover group-hover:scale-110 transition-transform duration-500';
    box.appendChild(img);
    c.appendChild(box);
    var cap = document.createElement('div');
    cap.className = 'p-3 bg-black/90';
    var t = document.createElement('div');
    t.className = 'font-racing font-bold text-base text-white';
    t.textContent = (p.title || 'Recent job').toUpperCase();
    var s = document.createElement('div');
    s.className = 'text-xs text-brand-yellow font-racing';
    s.textContent = p.subtitle || 'Window Tint';
    cap.appendChild(t); cap.appendChild(s);
    c.appendChild(cap);
    c.addEventListener('click', function () {
      if (typeof openLightbox === 'function') openLightbox(p.src, [p.title, p.subtitle].filter(Boolean).join(' - '));
    });
    return c;
  }

  fetch('/api/photos').then(function (r) { return r.ok ? r.json() : { photos: [] }; }).then(function (data) {
    var list = (data.photos || []).filter(function (p) { return grid || p.on_home; });
    if (!list.length) return;
    var first = host.querySelector('.gallery-card');
    list.forEach(function (p) { host.insertBefore(card(p), first); });
    if (track && typeof initGalleryDots === 'function') initGalleryDots();
  }).catch(function () {});
})();
