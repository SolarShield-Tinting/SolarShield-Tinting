// Sends a quote request to the owner's Dispatch board (/api/quote), alongside the email.
// Used by the quote forms on index.html and contact.html.
(function () {
  function field(form, name) {
    const el = form.elements.namedItem(name);
    return el && 'value' in el ? el.value : '';
  }

  window.sendToDispatch = function (form, fleetCount) {
    const time = form.querySelector('input[name="preferred_time"]:checked');
    return fetch('/api/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: field(form, 'name'),
        phone: field(form, 'phone'),
        service: field(form, 'service'),
        vehicle_count: fleetCount || null,
        vehicle_details: field(form, 'vehicle_details'),
        details: field(form, 'details'),
        preferred_date: field(form, 'preferred_date'),
        preferred_time: time ? time.value : 'flexible',
        website: field(form, 'website'),
        source: location.pathname
      })
    }).then(function (res) {
      if (!res.ok) throw new Error('Dispatch save failed: ' + res.status);
      return res.json();
    });
  };

  // Human-readable "Thu, Dec 11 - Morning" for the email copy.
  window.preferredDayText = function (form) {
    const d = field(form, 'preferred_date');
    const t = form.querySelector('input[name="preferred_time"]:checked');
    const slot = t && t.value !== 'flexible' ? (t.value === 'morning' ? 'Morning' : 'Afternoon') : 'Any time';
    if (!d) return slot === 'Any time' ? '' : slot;
    const [y, m, day] = d.split('-').map(Number);
    const label = new Date(y, m - 1, day).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    return label + ' - ' + slot;
  };

  // Once the owner turns on online booking (admin SETUP), the main quote buttons go to the
  // instant-price page instead of the contact form. Off = nothing changes.
  document.addEventListener('DOMContentLoaded', function () {
    const links = document.querySelectorAll('a[data-instant]');
    const banners = document.querySelectorAll('[data-instant-banner]');
    if (!links.length && !banners.length) return;
    fetch('/api/book/config').then(function (r) { return r.ok ? r.json() : null; }).then(function (cfg) {
      if (!cfg || !cfg.online || !cfg.online.enabled) return;
      links.forEach(function (a) { a.href = '/quote'; });
      banners.forEach(function (b) {
        b.style.display = 'flex';
        // The old request form steps aside: the instant quote is the way in. A small link keeps
        // it reachable for fleets and questions the quote page doesn't cover.
        const form = b.parentNode && b.parentNode.querySelector('#quote-form');
        if (!form) return;
        form.style.display = 'none';
        const more = document.createElement('button');
        more.type = 'button';
        more.textContent = 'Fleet or something else? Send us a message instead';
        more.style.cssText = 'display:block;margin:4px auto 0;background:none;border:0;color:#52525b;text-decoration:underline;font-size:14px;cursor:pointer';
        more.onclick = function () { form.style.display = ''; more.remove(); };
        form.parentNode.insertBefore(more, form);
      });
    }).catch(function () {});
  });

  // No picking days in the past.
  document.addEventListener('DOMContentLoaded', function () {
    const now = new Date();
    const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    document.querySelectorAll('input[name="preferred_date"]').forEach(function (el) { el.min = today; });
  });
})();
