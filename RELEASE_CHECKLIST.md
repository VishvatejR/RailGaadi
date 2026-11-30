# RailGaadi — Clean Portfolio Release Checklist

**Target Repository:** Clean release snapshot (`main` branch, independent Git history)  
**Source Checkpoint:** Original development repository checkpoint `1b811ec` (`PRODUCTION_AUDIT.md` preserved there untouched)  
**Assessment Date:** `2026-11-30`

---

## 1. Repository & Snapshot Hygiene Checks

- [x] **Original repository preserved:** `C:\Projects\RailGaadi` history preserved intact (`8e1bf38` -> `3ac9e51` -> `cc4a2fa` -> `640fd51` -> `38d9f96` -> `bf3bff5` -> `43b27df` -> `1b811ec`), `PRODUCTION_AUDIT.md` unchanged, zero remotes pushed, `RAILRADAR_DEV_BUDGET=1` untouched.
- [x] **Clean snapshot isolation:** Exported strictly via tracked commit allowlist (`129` source/test/config/CI/doc/asset files; `AGENTS.md` and `PRODUCTION_AUDIT.md` excluded). Zero `.git` history inherited from development repo.
- [x] **Zero unverified glyph binaries in tree or history:** Verified `public/` contains only `portfolio-route-map-style.json`, `dev-offline-map-style.json`, and `maplibre/maplibre-gl-worker.js`. `dev-offline-glyphs.pbf` is completely absent from both working tree and initial release commit history.
- [x] **Zero private files or secrets:** Verified zero `.env.local`, `.env`, `*.pem`, `*.key`, provider dumps, debug screenshots, or personal filesystem paths (`Users\...` / `C:\Projects\...`) in tracked files or `.next/static/chunks/*.js`.
- [x] **No external remotes linked:** `git remote -v` verified empty prior to owner review/push.

---

## 2. Portfolio Presentation & Functionality Verification (`C:\Projects\RailGaadi-Public`)

Verified inside `C:\Projects\RailGaadi-Public` via clean `npm ci && npm test && npm run typecheck && npm run lint && npm run build` and dual `next start` (`NODE_ENV=production`) + headless Chromium CDP runs:

- [x] **`npm ci`:** `403` packages installed from `package-lock.json`, `found 0 vulnerabilities`.
- [x] **`npm test`:** `68 / 68` tests passed (`0` failed, `0` skipped) with all upstream guards enabled.
- [x] **`npm run typecheck` & `npm run lint` & `npm run build`:** Passed with exit code `0` cleanly without external dependencies.
- [x] **Portfolio Homepage & Catalog Search:** Understandable curated quick-launch samples (`12951 Tejas Rajdhani — Live-style running`, `100-stop corridor`, `Delayed update (stale)`, `Completed arrival`, `02951 AC Special — Scheduled run`); searches for `12951` & `02951` match curated train identities identically across search, bookmarks, recents, dashboard, and fullscreen.
- [x] **Journey Flows & Companion Modules:** Verified `running` (`12951` & `02951`), `dense`, `stale` (`"Est. (stale)"` across Summary & Timeline), `completed`, Overview, Timeline, Insights, Elevation chart + 7-item legend, simulated Weather + populated Explore corridor (`Chambal`), simplified local MapLibre route canvas + worker (`/maplibre/maplibre-gl-worker.js`) + fullscreen HUD with explicit `(simulated clock)` disclosures.
- [x] **Attribution Honesty:** Simulated Weather & Explore explicitly disclose synthetic origin (`not supplied by OpenWeather` / `not supplied by OpenStreetMap / Overpass`) without falsely attributing synthetic fixtures to external data providers. Live provider attribution & third-party library notices preserved in [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
- [x] **Saved Trains, Recents & Shareable URLs:** Visiting portfolio journeys records Recents into isolated browser `"demo"` scope (`/saved` verified cleanly); `buildShareableJourneyUrl()` strips dev-only params (`mapMockError`, `refresh`, `weather`, `discover`) without hardcoding `localhost` or placeholder domains.
- [x] **Validation & Mobile Responsiveness:** Non-catalog/invalid trains & malformed queries fail cleanly (`503`/`400`); `390×844` mobile layout verified with `0 px` horizontal overflow.
- [x] **Fail-Closed Default Verification:** Unconfigured `restricted-production` blocks `/` search, `/api/trains/search` (`503`), and `?demo=` (`403`) cleanly.

---

## 3. Enforced Content Security Policy (`SEC-3`) Verification

- [x] **Per-request cryptographic nonces (`src/proxy.ts` + `src/app/layout.tsx` + `src/lib/security/headers.ts`):**
  - Enforced header on HTML documents: `default-src 'self'; script-src 'self' 'nonce-<per-request>' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; child-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';` (+ `upgrade-insecure-requests` on non-localhost HTTPS).
  - Verified unique random nonces per HTTP request, zero `'unsafe-eval'`, zero `*` wildcards.
  - Verified inline event-handler XSS probe (`<img onerror=...>`) is actively blocked (`inlineHandlerBlocked: true`, `script-src-attr` violation fired) while legitimate SSR hydration, `next/dynamic` lazy tabs, charts, and local MapLibre Web Workers run with zero CSP errors.
  - **Narrow documented exception:** `style-src` retains `'unsafe-inline'` strictly for React/chart dynamic layout percentages and MapLibre GL JS marker/control element styles.

---

## 4. Expenditure & External Provider Count Verification

- RailRadar requests: **`0`**
- MapTiler requests: **`0`**
- OpenWeather requests: **`0`**
- OpenTopography requests: **`0`**
- Overpass requests: **`0`**
- External Redis / database requests: **`0`**
- Headless Chromium browser `externalRequests`: **`[]`**

---

## 5. Remaining Gates

### Before Public Portfolio Deployment (GitHub + Vercel Hobby)
1. Push clean `RailGaadi-Public` `main` branch manually under owner review; verify `.github/workflows/ci.yml` passes in GitHub Actions.
2. Deploy on Vercel Hobby strictly for personal non-commercial showcase using `.env.portfolio.example` values (`APP_DEPLOYMENT_MODE=portfolio` + all `*_DISABLE_UPSTREAM=1`) and set `NEXT_PUBLIC_APP_URL` to the actual assigned HTTPS origin (verify HTTPS headers including HSTS after deployment).
3. Confirm explicit RailGaadi owner licensing terms (`package.json` stays `"private": true` unless owner chooses an explicit license).

### Separate Blockers Required Before Any Public Live-Provider Service
1. **RailRadar (`LIC-4`, `BUG-6`):** Written commercial display/retention/redistribution rights confirmation (paid Developer+ subscription alone does not grant redistribution rights) + confirmed billing-cycle reset schedule + verified account quota matching.
2. **MapTiler (`SEC-2`):** Dedicated production key with strict HTTP Origin restrictions (`https://<domain>`) on appropriate plan (`MAPTILER_PRODUCTION_KEY_READY=1`).
3. **OpenWeather (`LIC-1`):** Integrate unmodified official OpenWeather brand logo alongside `"Weather data provided by OpenWeather"` link (`OPENWEATHER_BRAND_COMPLIANCE_APPROVED=1`).
4. **OpenTopography (`LIC-3`):** Written Enterprise API Key commercial approval (`OPENTOPOGRAPHY_COMMERCIAL_APPROVED=1`).
5. **Overpass / OSM (`LIC-2`, `DATA-1`):** Dedicated private or commercial Overpass provider (`OVERPASS_API_URL` + `OVERPASS_ALLOWED_HOSTS` + `OVERPASS_PROVIDER_VERIFIED=1`).
6. **Upstash Redis & Edge Trust (`INFRA-3`, `SEC-4`, `BUG-7`):** Provision live single-region Upstash REST primary (`noeviction`), verify Lua scripts live, configure explicit non-secret `*_ACCOUNT_ID` vars, seed initial periods (`QUOTA_STORE_DEPLOYED_VERIFIED=1`), configure `TRUSTED_PROXY_MODE`, and execute multi-client load + manual screen-reader checks.
