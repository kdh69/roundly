# Roundly — Project Memory

**Roundly** is a web app for home health clinicians (nurses, PTs, OTs, SLPs) to manage daily patient visit routes, track mileage, and track weekly productivity points. It's a real working app used daily by Bre (home health RN, Charlotte NC) for her job. Live at **https://roundly-app.netlify.app**.

---

## TECH STACK

| Layer | Technology |
|---|---|
| Frontend | Single-file HTML/CSS/JS (no framework, no build step) |
| Hosting | Netlify (roundly-app.netlify.app), auto-deploys from GitHub `main` |
| Auth | Supabase Google OAuth |
| Database | Supabase (Postgres) with Row Level Security |
| Maps | Leaflet.js + ESRI satellite tiles + OpenStreetMap street tiles, darkened with a CSS filter in dark mode (`.dark-tiles`; CARTO was dropped 2026-12 when it began requiring a key) |
| Road routing | OSRM public demo server (router.project-osrm.org, no API key) — real driving route line + mileage, falls back to haversine straight-line estimates when unreachable |
| Address search | Photon by Komoot (autocomplete-friendly, no API key) — NOT Nominatim, which bans autocomplete use |
| Version control | GitHub — `github.com/kdh69/roundly` |
| Schema migrations | Supabase CLI (`supabase/` folder), linked to the remote project |

---

## SUPABASE PROJECT

- **Project URL:** `https://wxhjfeorwwvruibuvgta.supabase.co`
- **Anon public key:** `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind4aGpmZW9yd3d2cnVpYnV2Z3RhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE5MzQ2MTEsImV4cCI6MjA5NzUxMDYxMX0.rQNUX3j7LwPD4Dhdqg5DIaLHnsCwc0bC_9ejwkJH77U` — safe to keep in client code and commit; real protection is RLS on the DB, not key secrecy. Never commit a `service_role` key if one is ever introduced; that one is genuinely secret.
- **Auth provider:** Google OAuth (configured in both Supabase dashboard and Google Cloud Console)
- **Redirect URL:** `https://roundly-app.netlify.app/**` — must match exactly in both Supabase and Google Cloud Console

### Database tables (all RLS-enabled, schema in `supabase_schema.sql` / `supabase/migrations/`)

```
visits          — patient visits (user_id, num, name, addr, date, time, dur, type, cat, notes, status, lat, lng, pay, phone)
extra_points    — non-visit productivity (user_id, label, date, pts)
saved_patients  — autocomplete history (user_id, name, addr, phone, lat, lng) — unique per user+name
user_settings   — per-user config (user_id, cat_points jsonb, weekly_target, home_label/lat/lng (null until set), labs jsonb, theme_mode, accent_id, pay_mode, cat_pay jsonb)
client_errors   — scrubbed error reports, no patient data (user_id, occurred_at, kind, message, stack, view, version, platform); capped at 100/user/day, 90-day retention
```

**Visit `status`** is free-text: `pending` (default) → `confirmed` (patient confirmed the appt — still counts for points and stays in the route) → `done`, plus `skipped` (dropped from route/points/mileage). Only `skipped` is excluded from point/pay totals; helpers to toggle: `markDone()`, `markConfirmed()`, `markSkip()`.

RLS policy pattern on every table: `for all using (auth.uid() = user_id) with check (auth.uid() = user_id)` — a user can only ever see/edit their own rows, enforced by Postgres itself.

---

## VISIT CATEGORY POINT VALUES (defaults — configurable per user in Settings)

| Category | Points |
|---|---|
| SOC (Start of Care) | 2.50 |
| ROC (Return to Care) | 1.75 |
| Recertification | 1.75 |
| Agency Discharge | 1.50 |
| Discipline Discharge | 1.50 |
| Non-OASIS SOC | 1.50 |
| Discipline Eval | 1.25 |
| IV / High Acuity | 1.25 |
| Routine Visit | 0.90 |

Weekly target: **30 points** (configurable per user in Settings).

**Pay mode (salaried vs PPV):** a per-user Settings toggle (`pay_mode`, default `salaried`). In **PPV (Paid-Per-Visit)** mode each category also has a default dollar rate (`cat_pay` jsonb, edited in Settings), auto-filled into each visit and overridable per-visit (`visits.pay`; blank/null = use the category default via `getPay()`). Salaried mode is unchanged (points only). PPV additionally shows dollars alongside points — a header earnings strip (day/week), a pay chip per visit card, per-day/week earnings in the Points and Summary views, and pay in the exported summary. Helpers: `isPPV()`, `getPay(v)`, `calcDayPay()`, `calcWeekPay()`, `fmtMoney()`.

---

## APP FEATURES (fully built)

- Google sign-in via Supabase OAuth, per-user data separation via RLS. The iPhone app adds Sign in with Apple (`signInWithApple()`), which Apple requires next to Google
- Visit management — add/edit/delete visits with address, time, type, category, notes; deleting shows a 6-second **Undo** bar (immediate delete + `restoreDeletedVisit()`, no blocking confirm)
- Visits screen — the date row replaces the brand row in the header (`renderDaySub()` = stops left, home time, weather), Bre's points card stays as is (she asked to keep it), then next-stop hero → one-line rows (`visitRowHtml()`) → finished/skipped visits folded into a line. Each visit appears once. Tap a row = all actions (`openVisitMenu()`), arrow = navigate, swipe = done/skip; sort lives behind an icon (`openSortMenu()`)
- Quick add — the + in the middle of the tab bar opens the add panel collapsed to name + address (rest defaulted); the visit is flagged `needs_details` (migration `20260705140000`) and shows "Add details" on its row/hero (plus a notice if it was finished without them) until opened + saved through the full form (`openQuickAddPanel()`, `applyQuickMode()`)
- Address autocomplete via Photon, biased toward home base location
- Saved patients — repeat-patient autocomplete by name; auto-fills address, coords, and the last-used category / visit type / duration (and pay rate in PPV) for a one-tap repeat visit (`saved_patients.cat/type/dur`, `applyPatientDefaults()`)
- Date navigation — view/add visits for any date (date strip in Visits tab)
- Route map — full height (`body.on-map` hides the points card); date, map style, locate, fit and route options float on top, Drive bottom right. One stop card below (`mapCardStop()`: the picked stop, else the next open one) with Navigate/Done/⋯; pins, arrows and swipes pick the stop, and finishing it moves on. Leaflet satellite/street/hybrid + road-following line (OSRM), layer remembered per device. The blue location dot (`startMapWatch()`) runs only while the Map tab is on screen, in memory only
- Route optimization — nearest-neighbor + 2-opt improvement; optimized days follow the stored visit `num` order (flag kept in localStorage per device), all other days follow appointment-time order (`routeVisits()` is the single source of driving order)
- Miles-saved payoff — after optimizing, the list shows a banner + toast with the estimated miles saved vs. driving in appointment-time order (`estSavedMiles()`; straight-line haversine estimate, always labeled `~`)
- Visit confirmation — a `confirmed` status (patient confirmed the appt) between pending and done; distinct blue styling on cards/hero/pins/calendar and a count in the day Summary
- Quick texts — optional per-patient phone (`visits.phone`, carried from `saved_patients`) powers a message action on cards + next-stop hero: a bottom-sheet with Call, "On my way", "Running late", and a custom message, all via `sms:`/`tel:` deep links (`openQuickText()`, `smsHref()`)
- Drive Mode — full-screen, one-stop-at-a-time hands-free view (`enterDriveMode()` / `renderDriveMode()`), entered from the Drive button on Visits or the Map controls. Steps through the selected day's driving order (`routeVisits`), big Navigate/Text/Call buttons + inline Confirm/Done/Skip; marking Done or Skip auto-advances; swipe or ‹ Prev / Next › to move; segmented progress bar; celebrates when all stops are complete. Full-screen overlay at `z-index:800` (quick-text sheet raised to `900` so it layers above). Live **arrival detection** while driving via `navigator.geolocation.watchPosition` (`driveWatchId`, `onDrivePos`)
- Offline reliability — service worker app shell (`sw.js`, network-first page so deploys land immediately, cache-first `/vendor/`) + an offline **outbox** that queues visit status writes when there's no signal and flushes on reconnect (`outbox`, `outboxKey()`); refetch-on-return keeps data fresh
- Starting with no signal — someone signed in on the device always gets in (`storedUser()`), even with an expired login; the first load holds the screen 10 seconds at most. The **iPhone app only** also keeps the last 62 days and coming visits in its private storage (`saveOfflineCopy()`, folder `LIBRARY_NO_CLOUD`, never in iCloud backups, no patient notes or doctors) so the day is there after iOS closes the app. While it is on screen (`usingCopy`) settings, patient notes and backup stay locked. Every way of signing out must go through `endSession()`, which removes the login, the outbox and that copy even offline
- Labs tab — each account's own specimen drop-off sites (`user_settings.labs` jsonb, in memory as `labBook`), added/edited/removed in the app (`openLabPanel()`, `saveLab()`), on their own Leaflet map (`labsMap`), ranked by straight-line distance from the current GPS fix (falls back to home base), with live open / lunch / closed status (`labStatus()`), and Go → Google Maps. New accounts start empty; accounts from before 2026-12-22 were given the 16 Atrium sites that used to be built in. Labs are written only by `saveLabs()`, never by `settingsRow()`, so an older app or a queued settings change can't erase them. Location is held in memory only
- Mileage tracking — real road distance via OSRM (round trip from home base), haversine straight-line as offline fallback; UI labels which one is showing
- Productivity points — per-visit points auto-calculated by category, configurable per user
- Pay mode (salaried / PPV) — optional Paid-Per-Visit tracking: per-category dollar rates, per-visit override, day/week earnings shown alongside points (see Pay mode note above)
- Extra points — non-visit productivity (meetings, education, training) toward weekly goal
- Weekly progress — progress bar toward target, browsable week-by-week, with a "points to go → visits needed" forecast line
- Calendar view — month + week views with visit dots and daily point totals
- Light/dark mode — auto (follows system) or manual override
- Color themes — 13 accent options (Sunset default, Ocean, Teal, Plum, Rose, Forest, Slate, Amber, Sky, Berry, Sage, Indigo, Clay); "soft sunset" visual system: ambient accent-tinted glow blobs painted on `#app`, borderless cards with warm soft shadows, gradient primary actions via the `--accent-grad` token (derived from each accent's two stops)
- Condensed header — the shared `.app-header` shows one summary card (a conic-gradient progress ring to the weekly target + a lead line + forecast, then a 3-mini-stat row: today pts, miles, and To target / Week pay in PPV) instead of the old 4 stat tiles + weekly bar + earnings strip; `renderStats()` populates it. This also gives the Map view more room.
- Bottom nav uses inline SVG line icons (stroke `currentColor`, so they follow the active accent); visit-card number bubbles are solid rounded-square chips colored by status (accent pending, blue confirmed, teal done, gray skipped). Leaflet zoom control is restyled to match the app.
- PIN lock — local quick-lock per device (localStorage keyed to Google account ID); salted SHA-256 via WebCrypto (`hashPin`/`pinMatches`, legacy `h…` hashes auto-upgrade on next unlock), 5-miss doubling lockout, and a **15-min idle re-lock** when a PIN is set (`maybeIdleLock`; never during Drive Mode)
- Delete my account and data — Settings → Account, double-confirmed (`deleteMyAccount()`): one call to the `delete_my_account()` database function removes the login, and every row goes with it by cascade; then local PIN/outbox and sign-out. Any new table needs `user_id ... references auth.users(id) on delete cascade` or deletion leaves data behind
- Backup/restore — export all data as JSON, restore merges into current account
- Export — daily route summary (mileage, points, and pay in PPV mode) via native share sheet on mobile (`navigator.share`), `.txt` download fallback on desktop
- PWA ready — `manifest.json` for Add to Home Screen on iOS/Android

---

## FILE STRUCTURE

```
roundly/
├── index.html               # Entire app — HTML + CSS + JS in one file
├── manifest.json             # PWA manifest for home screen install
├── sw.js                     # Offline app shell (network-first page, cache-first /vendor/)
├── vendor/                   # Self-hosted pinned libs: leaflet 1.9.4, supabase-js 2.110.5, Nunito fonts
├── netlify/functions/npi.js  # NPPES doctor-registry CORS proxy (no patient data)
├── netlify.toml              # 404s for repo internals/tests + security headers (CSP allowlist)
├── tests/check.js            # Pre-deploy gate: static checks + tests (Netlify build command)
├── tests/hipaa_tests.js      # Node VM harness: PIN/lock/outbox/loading/deletion paths (`node tests/hipaa_tests.js`)
├── supabase_schema.sql       # Original DB schema dump, kept for reference
├── supabase/                 # Supabase CLI project (migrations, config)
│   ├── config.toml
│   └── migrations/
├── .gitignore
├── CLAUDE.md                 # This file — durable facts + standing rules
├── PLAN.md                   # Friction-reduction slice plan (near-complete)
└── HANDOFF.md                # Current-state snapshot + outstanding items
```

---

## STANDING RULES FOR ALL SESSIONS

- The app is a **single HTML file** — all CSS and JS is inline, no build step, no bundler. **Never split it into separate files** unless explicitly decided together as a deliberate refactor.
- **No emoji anywhere in the app** (Bre and Kyle's call, 2026-12-22): use a line icon from `ICONS` via `ico()`, or just words. ✓ and ✕ are fine. **Text uses only the seven `--fs-*` sizes.** `tests/check.js` enforces both.
- **Logo:** a white R with a dot (`#logo-mark`), in a circle of the chosen accent color inside the app; the app icon, launch and sign-in screens use the brand blue. Words in the accent color use `--accent-text`, never `--accent`, so they stay readable in dark mode.
- **Run `node tests/check.js` before every push.** It checks that the inline script parses, `<div>`s balance, nothing loads from a CDN, and internal root files are blocked from the public site, then runs `tests/hipaa_tests.js`, `tests/error_tests.js`, `tests/visits_tests.js`, `tests/native_tests.js`, `tests/offline_tests.js` and `tests/account_tests.js` (shared setup in `tests/harness.js`). Netlify runs it too, and a failure stops the deploy. Add tests there when you touch untested logic.
- **Error reports must never contain patient data.** Everything goes through `scrubErrText()` / `scrubErrStack()` before it is stored or sent to `client_errors`. Never put a name, address, note, phone or server message in a report by hand, and don't loosen the scrubbing without adding a leak test.
- **Every table is locked to its owner, twice.** RLS with an only-my-own-rows policy, plus `revoke all ... from anon`. `tests/check.js` reads the migrations and stops the deploy if a table lacks either, lacks the delete-with-account cascade, or a policy allows more.
- **New accounts start clean.** Nothing personal or local to Charlotte may be built into the page. `homeCoords` is null until someone sets a home base, so always handle null (`haversine()` counts a missing end as 0). `onSignedIn()` clears everything from the last person first; add any new per-person state there.
- **Read whole tables with `fetchAllRows(table, uid)`, never a bare `select('*')`** — Supabase silently cuts any response off at 1,000 rows by default, which would drop a long-time user's newest visits.
- The app is used by real clinicians for real patient data — test carefully before deploying.
- Date strings must be built from LOCAL date parts (use the `toDateStr()` helper) — never `toISOString().slice(0,10)`, which is UTC and flips "today" to tomorrow after ~7-8 PM Eastern.
- Address search must stay on Photon, not Nominatim (which bans autocomplete). Currently the public `photon.komoot.io` instance; the go-to-market plan replaces it with a self-hosted Photon (same API) — see HANDOFF.md.
- Google OAuth redirect URL must stay in sync as `https://roundly-app.netlify.app/**` in both Supabase and Google Cloud Console.
- Schema changes should go through Supabase CLI migrations (`supabase/migrations/`), not the raw SQL editor, so history stays tracked in git.
- `git push` to `main` auto-deploys to `roundly-app.netlify.app` via the Netlify GitHub integration — no manual uploads needed. Kyle runs the project solo: push straight to `main`, no PRs.
- **All JS/CSS/fonts are self-hosted under `vendor/` at pinned versions — never reintroduce CDN `<script>`/`<link>` tags** (supply-chain + HIPAA). Changing any `/vendor/` asset requires bumping the `CACHE` name in `sw.js`.
- **CSP allowlist:** `netlify.toml` enforces a Content-Security-Policy listing every external host the app may contact. Any new external service must be added there deliberately — and because visits contain patient data (PHI), any host that would receive patient info needs a HIPAA BAA evaluation first.
- **iPhone app:** a Capacitor 9 shell in a **separate private repo, `kdh69/roundly-ios`** (cloned next to this folder; its README has the Xcode, Supabase and App Store steps). It bundles this repo's `index.html` as is, so there is still one copy of the app. Rules: never add the iOS project to this repo (Netlify serves its root); anything that behaves differently in the app goes through the "IPHONE APP BRIDGE" helpers (`isNativeApp()`, `nativePlugin()`, `saveFile()`, `geoNow()/geoWatch()`), never bare `navigator.geolocation` or blob downloads; `NATIVE_AUTH_URL` must match the app's Info.plist and Supabase's redirect list. A web change reaches the App Store only through a new app build. TestFlight for Bre is fine now; no public listing until the HIPAA items close.
- **HIPAA status (2026-08-26):** code-side hardening is done (commit `edc635e`; see HANDOFF.md for the itemized list), but the app is **NOT yet HIPAA-compliant for commercial use**. Outstanding, all non-code: (1) database under a BAA — Supabase Team + HIPAA add-on (roughly $950/mo) *or* self-host on AWS/GCP whose BAAs are free; (2) self-host OSRM + Photon so patient addresses/coords stop flowing to Photon, Census, and the OSRM demo (also non-commercial-only + revocable); (3) Netlify BAA or a written no-PHI-on-Netlify analysis; (4) paperwork — customer BAA template, risk analysis, breach plan, privacy policy/ToS in-app. Target posture = competitor ZigBuddy's: sell to individual clinicians, say "HIPAA-**aligned**" (never "compliant" until 1–3 close), offer a BAA to any agency that asks. Fine for Bre's personal use today.

---

## MAKING A SCHEMA CHANGE

Each contributor links the CLI once per machine, then applies changes as tracked migrations:

```
npx supabase login                                            # once per machine, own access token
npx supabase link --project-ref wxhjfeorwwvruibuvgta -p <db password>   # once per machine
npx supabase migration new <short_description>                # creates supabase/migrations/<ts>_<name>.sql
# edit the generated SQL file
npx supabase db push                                           # applies it to the shared remote DB
git add supabase/migrations/ && git commit && git push          # so the change is tracked in history
```

---

## COLLABORATORS

- **Bre Huntzinger** (brehuntzinger@gmail.com, GitHub `brehuntz`) — primary developer, home health RN, Charlotte NC
- **Kyle** (husband) — collaborator; repo lives under his GitHub account (`kdh69/roundly`), Bre has push access
- Both share the same Supabase project but have separate Google accounts / separate data rows in the app (enforced by RLS)
