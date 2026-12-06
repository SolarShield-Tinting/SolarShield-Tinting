# SolarShield Dispatch (owner admin)

`/admin/` — quote requests inbox + booking board for the owner. Not public: Cloudflare Access
(email one-time code) in front, and the Worker re-checks the Access login itself.

## How it fits together
- `src/worker.js` — Worker in front of the static site. Plain pages still come straight from assets;
  only `/api/*` and `/admin*` run through the Worker (`run_worker_first` in `wrangler.jsonc`).
- `POST /api/quote` — public; the quote forms on `index.html` and `contact.html` send here **and** to
  Web3Forms (email). The customer sees success if either one got it.
- `/api/admin/*` — requests (status, notes), bookings (create, move, done, cancel), summary.
- D1 database `solarshield-admin`, schema in `migrations/`.
- Customer asks for a day + AM/PM on the form -> shows as a ticket in INCOMING -> owner taps
  BOOK IT -> job goes on the board, ticket becomes Booked.

## Go-live steps (one time)
1. `npx wrangler d1 create solarshield-admin` -> put the `database_id` in `wrangler.jsonc`.
2. `npx wrangler d1 migrations apply solarshield-admin --remote`
3. Cloudflare dashboard -> Zero Trust -> Access -> Applications -> Add (Self-hosted):
   - domains `solarshieldmobiletinting.com/admin` and `www.solarshieldmobiletinting.com/admin`
     (and the same two with `/api/admin`)
   - policy: Allow -> Emails -> the owner's email; login method: One-time PIN
   - copy the Application Audience (AUD) tag
4. In `wrangler.jsonc` `vars`: `ACCESS_TEAM_DOMAIN` = `<team>.cloudflareaccess.com`,
   `ACCESS_AUD` = the AUD tag, optionally `ADMIN_EMAILS` = owner's email.
5. Push (deploys). Until steps 3-4 are done the admin answers "login required" to everyone.

## Local testing
`.dev.vars` has `DEV_ADMIN_BYPASS=1` (git-ignored, never deployed). It only works on localhost:
```
npx wrangler d1 migrations apply solarshield-admin --local
npx wrangler dev --host localhost --local-protocol http
```
Then open http://127.0.0.1:8787/admin/

## The app (later)
The admin is already an installable web app (`admin/manifest.webmanifest`, S icon): on his phone,
open /admin/ -> Share -> Add to Home Screen and it runs full-screen like an app. Next steps, in order:
1. Push alerts for new requests: add a service worker + Web Push (works on iPhone once installed
   to the home screen). Worker sends the push when `/api/quote` saves a request.
2. Text the customer from a ticket (confirm / on-my-way) — needs an SMS provider (e.g. Twilio);
   the site's SMS consent text already covers quote + appointment messages.
3. Only if he wants it in the App Store: wrap the same /admin/ in Capacitor. Same code, no rewrite.
