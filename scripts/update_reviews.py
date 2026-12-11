"""Refresh the Google rating, review count and review cards on index.html.

Runs once a day from .github/workflows/update-reviews.yml (about 30 Google
calls a month, well inside the Places API free monthly allowance).

Needs GOOGLE_PLACES_API_KEY. GOOGLE_PLACE_ID is optional: without it the
business is looked up by name and the ID is printed so it can be saved.
"""
import html
import json
import os
import re
import sys
import urllib.request

INDEX = os.path.join(os.path.dirname(__file__), "..", "index.html")
# Google only hands back 5 reviews per call, so every one we see is kept here and
# the site shows all of them (newest first), not just today's 5.
ARCHIVE = os.path.join(os.path.dirname(__file__), "..", "data", "reviews.json")
SEARCH_NAME = "SolarShield Mobile Tinting"
CARDS = 3


def google(url, field_mask, body=None):
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode() if body else None,
        headers={
            "X-Goog-Api-Key": os.environ["GOOGLE_PLACES_API_KEY"],
            "X-Goog-FieldMask": field_mask,
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def place_id():
    pid = os.environ.get("GOOGLE_PLACE_ID", "").strip()
    if pid:
        return pid
    found = google("https://places.googleapis.com/v1/places:searchText",
                   "places.id,places.displayName,places.formattedAddress",
                   {"textQuery": SEARCH_NAME})
    places = found.get("places") or []
    if not places:
        sys.exit(f"No Google listing found for {SEARCH_NAME!r}")
    p = places[0]
    print(f"Using {p['displayName']['text']} ({p.get('formattedAddress', '')})")
    print(f"Save this as the GOOGLE_PLACE_ID secret: {p['id']}")
    return p["id"]


def short_name(full):
    parts = full.split()
    if len(parts) < 2:
        return full
    return f"{parts[0]} {parts[-1][0]}."


def review_text(review):
    return re.sub(r"\s+", " ", (review.get("originalText") or review.get("text") or {}).get("text", "")).strip()


def load_archive(page):
    """Saved reviews; the first time, start from the cards already on the page."""
    if os.path.exists(ARCHIVE):
        with open(ARCHIVE, encoding="utf-8") as f:
            return json.load(f)
    seeded = []
    for text, name in re.findall(r'line-clamp-6">(.*?)</blockquote>.*?tracking-wide">(.*?)</span>', page, flags=re.S):
        seeded.append({"id": "", "name": html.unescape(name), "text": html.unescape(text), "time": ""})
    return seeded


def merge(archive, reviews):
    for r in reviews:
        if r.get("rating") != 5 or len(review_text(r)) < 40:
            continue
        entry = {"id": r.get("name", ""), "name": short_name(r["authorAttribution"]["displayName"]),
                 "text": review_text(r), "time": r.get("publishTime", "")}
        same = [a for a in archive if (entry["id"] and a["id"] == entry["id"]) or a["text"] == entry["text"]]
        if same:
            same[0].update(entry)   # fills in id/time for the reviews seeded from the page
        else:
            archive.append(entry)
    archive.sort(key=lambda a: a["time"], reverse=True)   # newest first; seeded ones without a date last
    return archive


def card(review, extra=False):
    text = html.escape(review["text"], quote=False)
    name = review["name"]
    initial = html.escape(name[:1].upper() or "G", quote=False)
    name = html.escape(name, quote=False)
    hide = " data-extra hidden" if extra else ""
    return f"""        <figure{hide} class="snap-start shrink-0 w-[85%] sm:w-[60%] md:w-auto flex flex-col rounded-2xl bg-[#0b1a33] border border-blue-900/70 overflow-hidden">
          <div class="flex items-center justify-between px-5 pt-4">
            <span class="text-brand-yellow text-lg tracking-[0.2em]" aria-label="5 out of 5 stars">&#9733;&#9733;&#9733;&#9733;&#9733;</span>
            <svg class="w-8 h-8 text-brand-yellow/30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.2 17.8c-2.1 0-3.7-1.7-3.7-4.1 0-3.4 2.4-6.5 6-7.9l.8 1.4c-2 1-3.3 2.6-3.6 4.3.3-.1.6-.2 1-.2 1.9 0 3.3 1.4 3.3 3.2 0 1.9-1.6 3.3-3.8 3.3zm9.7 0c-2.1 0-3.7-1.7-3.7-4.1 0-3.4 2.4-6.5 6-7.9l.8 1.4c-2 1-3.3 2.6-3.6 4.3.3-.1.6-.2 1-.2 1.9 0 3.3 1.4 3.3 3.2 0 1.9-1.6 3.3-3.8 3.3z"/></svg>
          </div>
          <blockquote class="px-5 pt-3 text-zinc-100 text-[15px] sm:text-base leading-relaxed flex-1 line-clamp-6">{text}</blockquote>
          <figcaption class="mx-5 mt-4 mb-5 pt-4 border-t border-blue-900/60 flex items-center gap-3">
            <span class="w-9 h-9 rounded-full bg-brand-yellow text-black font-racing font-black text-lg grid place-items-center shrink-0" aria-hidden="true">{initial}</span>
            <span class="leading-tight"><span class="block font-racing font-bold text-white text-base tracking-wide">{name}</span><span class="text-xs text-blue-200/70">Google review</span></span>
          </figcaption>
        </figure>
"""


def main():
    data = google(f"https://places.googleapis.com/v1/places/{place_id()}",
                  "rating,userRatingCount,reviews")
    rating = data.get("rating")
    count = data.get("userRatingCount")
    if not rating or not count:
        sys.exit(f"Google returned no rating/count: {data}")

    with open(INDEX, encoding="utf-8", newline="") as f:
        page = f.read()

    page = re.sub(r"<!--RATING-->.*?<!--/RATING-->", f"<!--RATING-->{rating:.1f}<!--/RATING-->", page)
    page = re.sub(r"<!--COUNT-->.*?<!--/COUNT-->", f"<!--COUNT-->{count}<!--/COUNT-->", page)

    # Every 5 star review that says something, newest first: CARDS show, the rest
    # open with the "Show more reviews" button.
    good = merge(load_archive(page), data.get("reviews", []))
    if good:
        grid = ('<!-- REVIEWS:START -->\n'
                '      <div class="reviews-track flex md:grid md:grid-cols-3 gap-4 md:gap-6 scroll-px-4 sm:scroll-px-6 md:scroll-px-0 overflow-x-auto md:overflow-visible snap-x snap-mandatory -mx-4 px-4 sm:-mx-6 sm:px-6 md:mx-0 md:px-0 pb-1">\n'
                + "".join(card(r, i >= CARDS) for i, r in enumerate(good)) +
                '      </div>\n'
                '      <!-- REVIEWS:END -->')
        page = re.sub(r"<!-- REVIEWS:START -->.*?<!-- REVIEWS:END -->", lambda _: grid, page, flags=re.S)
        os.makedirs(os.path.dirname(ARCHIVE), exist_ok=True)
        with open(ARCHIVE, "w", encoding="utf-8") as f:
            json.dump(good, f, indent=1, ensure_ascii=False)

    with open(INDEX, "w", encoding="utf-8", newline="") as f:
        f.write(page)
    print(f"Rating {rating:.1f}, {count} reviews, {len(good)} usable review cards")


if __name__ == "__main__":
    main()
