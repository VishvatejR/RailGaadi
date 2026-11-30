# RailGaadi — Release Readiness & Provider Compliance Report

**Milestone:** Step 19.6 (Portfolio Release Candidate & Integrated QA)  
**Assessment Date:** `2026-11-30`  
**Audit Preservation:** Original audit findings in `PRODUCTION_AUDIT.md` *(internal pre-release audit record)* are preserved untouched.

---

## 1. Release Candidate Verdict

RailGaadi has two distinct deployment postures in a single production Next.js `16.4.6` build:

| Posture | Activation Condition | Verdict | External API / Redis Calls | Suitable Audience |
|---|---|---|---|---|
| **1. Restricted Production (Default)** | Default when `NODE_ENV=production` and no portfolio flag is set | **Safe Fail-Closed Hold** (live provider routes blocked `503`/`403`) | `0` external calls | Internal staging / awaiting external provider approvals & Upstash verification |
| **2. Portfolio Showcase Release Candidate** | Explicit server env `APP_DEPLOYMENT_MODE=portfolio` (or `PORTFOLIO_MODE_ENABLED=1`) | **Ready for Portfolio Showcase Deployment** | `0` external calls | Public portfolio demonstration (non-commercial showcase using curated synthetic journeys & simplified local route map) |
| **3. Public Live Provider-Backed Launch** | Enabling live flags + licenses + Upstash | **NOT READY / BLOCKED** on external licensing, branding, key restriction, & live Upstash verification | Live provider quotas | Cannot enable until Section 6 external blockers are resolved |

---

## 2. Official Provider Compliance Matrix (Verified `2026-11-30`)

Every external provider was reviewed against current official documentation via web search on `2026-11-30` (**zero test API requests were sent to any provider**).

| Provider | Official Reference URLs (`2026-11-30`) | Applicable Plan Requirements | Permitted Application Display & Retention/Redistribution | Attribution & Branding Requirements | Request & Rate Limits | Account / Key & Outstanding Uncertainties |
|---|---|---|---|---|---|---|
| **RailRadar** *(Orthar Technologies)* | `railradar.in/terms`, `railradar.in/indian-railway-api`, `railradar.in` | **Free:** `₹0/mo` (Personal/Non-commercial). **Developer:** `₹999/mo + 18% GST` (`30,000 req/mo`, `30 req/min`). **Growth:** `₹2,999/mo + 18% GST` (`100k/mo`, `60/min`). **Scale:** `₹6,999/mo + 18% GST` (`250k/mo`, `120/min`). **Important:** Purchasing a paid plan does **not** automatically confer commercial third-party display, caching, or redistribution rights without written terms verification. | Crowdsourced live positions & timetables; display only as informational guide alongside official Indian Railways station boards; must explicitly disclaim affiliation with Indian Railways / CRIS / IRCTC. | Independent service disclaimer already rendered in RailGaadi footer (`"Not affiliated with or endorsed by Indian Railways or IRCTC"`). | **Conflicting published free-tier cap:** Pricing table states **`100` req/mo (`10/min`)**, while historical API overview docs referenced `1,000` req/mo; treat verified account dashboard limit as authoritative. | **Blocked (`LIC-4`):** Formal commercial display, caching/retention duration, non-competing use, account-specific limits, and billing-cycle reset dates require explicit confirmation before enabling live access. |
| **MapTiler** | `docs.maptiler.com/guides/developer/credentials/api-key/`, `maptiler.com/cloud/pricing/` | **Free:** `$0/mo` strictly for PoC / prototyping / personal / **non-commercial** use (`5,000` map sessions, `100,000` req/mo). **Flex:** `$30/mo` for commercial web apps. **Custom:** Enterprise reselling / SLA. | Vector/XYZ basemap tiles & styles loaded in browser WebGL (`MapLibre GL JS`) directly from `api.maptiler.com`. Client tiles are **not metered** by backend Redis, and **backend shutdown flags (`*_DISABLE_UPSTREAM=1`) do NOT stop browser tile fetches** when a public key is active. | **Free Plan:** MapTiler logo & `© OpenStreetMap` attribution text **mandatory** visibly on map. **Flex/Paid:** MapTiler logo requirement relaxed; OSM/data attribution remains required. | Free: `5,000` map sessions / `100,000` API req/mo (pauses on exhaustion). Flex: generous base allowance + metered overage. | **Blocked (`SEC-2`):** Public browser key (`NEXT_PUBLIC_MAPTILER_KEY`) MUST remain unset/disabled in portfolio mode and restricted to **Allowed HTTP origins** (`https://<prod-domain>`) + appropriate plan before live activation. |
| **OpenWeather** | `openweathermap.org/price`, `openweathermap.org/terms`, `openweathermap.org/faq` | **Standard Free Tier (`Current Weather` + `5-day / 3-hour forecast`):** `$0/mo` permanently free. (**Distinct from `One Call API 3.0`**, which has a separate `1,000 calls/day` free allowance and `$0.0015/call` overage; RailGaadi uses Current + 5-Day Forecast only.) | Commercial and public-facing apps **permitted** on Standard Free tier under public open-data terms (**ODbL**) provided attribution and rate limits are respected. | **Mandatory when live:** Visible text `"Weather data provided by OpenWeather"`, hyperlink to `https://openweathermap.org/`, **AND the official unmodified OpenWeather logo** (`weather.isSimulated` portfolio fixtures withhold OpenWeather attribution cleanly). | **Standard Free Tier:** **`60 calls/min`** and up to **`1,000,000` calls/month** (`One Call API 3.0` `1,000/day` limit does not apply to `/weather` & `/forecast`). | **Blocked (`LIC-1`):** RailGaadi still lacks the official unmodified OpenWeather logo asset (`OPENWEATHER_BRAND_COMPLIANCE_APPROVED=0`). Live weather stays disabled cleanly until integrated. |
| **OpenTopography** *(COP90)* | `opentopography.org/developers`, `opentopography.org/node/3158` (`/API/globaldem`) | **Free Portal API Key:** Personal/academic/research (`200 calls/24h` academic; **`50 calls/24h` non-academic**; **OT+** higher limits). **Commercial / software integration requires Enterprise API Key** (`info@opentopography.org`). | Underlying **COP90 (GLO-90)** Copernicus DEM dataset is licensed under Copernicus Data Policy (**CC BY 4.0**), requiring attribution to both Copernicus/ESA/Airbus/DLR & OpenTopography. | Must credit both **Copernicus DEM (ESA/Airbus/DLR, CC BY 4.0)** and **OpenTopography** in outputs/UI. | **`4,050,000 km²`** max extent per request; **`50 req/24h` (non-academic)** / `200 req/24h` (academic). | **Blocked (`LIC-3`):** API keys **must never be shared or embedded in client code** and commercial/software deployment requires a written **Enterprise API Key** agreement (`OPENTOPOGRAPHY_COMMERCIAL_APPROVED=0`). |
| **OpenStreetMap / Overpass API** | `wiki.openstreetmap.org/wiki/Overpass_API`, `osmfoundation.org/wiki/Licence` | Public FOSSGIS instance (`overpass-api.de`) is shared free community infrastructure; **heavy/commercial apps must self-host or contract a commercial Overpass provider**. | OpenStreetMap data governed by **Open Database License (ODbL 1.0)**; derived discovery cards/map overlays must preserve ODbL copyright attribution. | **Mandatory ODbL attribution:** Visible link `© OpenStreetMap contributors` -> `https://www.openstreetmap.org/copyright` (separated cleanly from RailRadar live status). | Public server one-off cap (`10k queries`, `1 GB`, `10 min/day`); **automated scripts/apps strictly capped `<100 queries` & `<10 MB/day`**, no parallel scripts, unique `User-Agent`/`Referer`. | **Blocked (`LIC-2`):** Public `overpass-api.de` is blocked in `restricted-production`. Production discovery requires provisioning & verifying a dedicated private/commercial Overpass endpoint (`OVERPASS_API_URL` + `OVERPASS_ALLOWED_HOSTS` + `OVERPASS_PROVIDER_VERIFIED=1`). |

---

## 3. Fixture Provenance & Simulated Reference Clocks

| Fixture / Module | Data Source & Provenance | External Credentials Needed | Simulated Reference Clock & Disclosure |
|---|---|---|---|
| `src/lib/railradar/demo-fixtures.ts` | Author-authored approximate corridor waypoints (`RAJDHANI_CORRIDOR_COORDS` MMCT–NDLS), curated station lists (`12951`, `02951`), synthetic delays & scenarios (`running`, `dense`, `stale`, `outdated`, `completed`, `diverted`, `schematic`, `cancelled`, `missing-location`, `partial`, `estimated`). Zero raw private RailRadar API dumps. | None (`0`) | Anchored to requested/today IST date or default `2026-11-24` / day-2 morning clock (`04:04 IST` / `07:12 IST` / `08:45 IST`); UI explicitly surfaces `"Portfolio sample:"`, `"Demo fixture"`, and `"Simulated observation clock"`. |
| `src/lib/elevation/demo-elevation.ts` | Procedural anchor spline (`evaluateSimulatedTerrainMeters`: ~14 m Konkan coast -> ~548 m Malwa crest -> ~216 m Delhi Ridge) + sinusoidal micro-undulation (`partial` adds simulated NoData void bands). Zero Copernicus/OpenTopography binary GeoTIFF assets stored. | None (`0`) | UI badge `"Simulated demo"` + explicit warning: `"Simulated COP90-scale demo elevation profile — no OpenTopography API requests were made."` |
| `src/lib/weather/demo-weather.ts` | Synthetic corridor weather profiles gradient along MMCT–NDLS (`buildScenarioPreset`) aligned to journey `evaluatedAtIso`. Zero live OpenWeather API dumps. | None (`0`) | Explicitly displays `"Simulated weather fixture · Clock: <evaluatedAtIso IST>"`, `"Fixture data"` disabled refresh, and OpenWeather attribution note. |
| `src/lib/discovery/demo-discovery.ts` | Hand-crafted synthetic GeoJSON/OSM-schema items positioned along corridor waypoints (e.g., *Mithi River*, *Chambal Railway Bridge*, *Chambal River*, *Garh Palace Kota*, *India Gate*) for section-clipping verification (`partial` / `empty` / `default` / `running`). Zero bulk Overpass dumps. | None (`0`) | UI shows `"Simulated OSM fixture"`, `"Static fixture"`, and `"Simulated corridor fixture — not live Overpass data"`. |
| `public/portfolio-route-map-style.json` | Minimal self-authored MapLibre Style v8 JSON (`"sources": {}`, `#08111E` background layer only). Zero remote tile URLs, zero sprites, zero PBF glyph binaries. | None (`0`) | Map UI displays `"Portfolio route map — simplified corridor view (basemap tiles off)"` + AttributionControl `"Portfolio route map · Curated synthetic corridor (external map tiles off)"`. |

---

## 4. Safe Environment Configurations

### A. Intentional Portfolio Showcase Production (Recommended Current Deployment)

Requires **zero external API keys and zero Redis**:

```env
NODE_ENV=production
APP_DEPLOYMENT_MODE=portfolio
NEXT_PUBLIC_APP_URL=https://your-portfolio-domain.example
RAILRADAR_DISABLE_UPSTREAM=1
OPENTOPOGRAPHY_DISABLE_UPSTREAM=1
OPENWEATHER_DISABLE_UPSTREAM=1
OVERPASS_DISABLE_UPSTREAM=1
```

### B. Restricted Fail-Closed Production (Default)

Active whenever `NODE_ENV=production` is set without `APP_DEPLOYMENT_MODE=portfolio` (or if conflicting/malformed mode flags are present):

```env
NODE_ENV=production
NEXT_PUBLIC_APP_URL=https://your-production-domain.example
```

All external provider endpoints and `/journey/...` live features return explicit `503` / `403` disabled states cleanly with zero external network calls.

---

## 5. Repository Hygiene & Dependency License Audit

- **Secrets & Runtime Config Scan (`git log --all` / `git ls-tree -r`):**
  - Verified `.env.local`, `.env`, credentials, keys, and debug artifacts are absent from all Git commits and `HEAD` (`git ls-tree` only shows safe placeholder `.env.example`).
- **Historical Glyph Binary Check (`public/dev-offline-glyphs.pbf`):**
  - `public/` at `HEAD` contains **only** `dev-offline-map-style.json`, `portfolio-route-map-style.json`, and `maplibre/maplibre-gl-worker.js`.
  - **Finding:** Historical commit `640fd51` still contains removed binary `public/dev-offline-glyphs.pbf` (removed in `38d9f96`). **Recommendation:** Keep pre-release development commit history private (or publish an orphan/clean release archive snapshot) before pushing to a public repository so historical third-party font PBF blobs are not distributed in Git packfiles.
- **Dependency License Review (`package.json` & `package-lock.json`):**
  - **Direct dependencies:** Permissive OSI licenses (`MIT`: `next@16.4.6`, `react@19.3.0`, `react-dom@19.3.0`, `geotiff@3.0.5`, all `@turf/*@7.4.0`, `tailwindcss@4.3.3`; `ISC`: `lucide-react@1.79.0`; `BSD-3-Clause`: `maplibre-gl@6.19.0`; `Apache-2.0`: `typescript@5.9.3`).
  - **Transitive notices:** `@img/sharp-libvips-*` / `@img/sharp-win32-*` (`LGPL-3.0-or-later` / `Apache-2.0 AND LGPL-3.0-or-later`, optional Next.js image optimization native bindings), `argparse@2.0.1` (`Python-2.0`), `pako@2.2.0` (`MIT AND Zlib`), `zstddec@0.2.0` (`MIT AND BSD-3-Clause`). Root `package.json` currently has `"private": true` and `UNSPECIFIED` license (add an explicit license such as `MIT` or `Apache-2.0` prior to open-sourcing, and preserve third-party attribution notices for `maplibre-gl` / `sharp`).

---

## 6. Integrated QA Results (Post-Step 19.6 Build)

Executed against a single compiled `next build` (`Next.js 16.4.6`, Turbopack, Cache Components + PPR) under `NODE_ENV=production` in headless Chromium (`1440×900`, `768×1024`, `390×844`, `320×640`) with all upstream providers disabled:

- **Automated Test Suite (`npm test`):** `67/67` tests passing (`typecheck`, `eslint`, and `next build` clean).
- **Bundle & Server-Only Isolation:** `27` static chunks (`2138.65 KB` raw / `616.36 KB` gzip), `0` matches for `UPSTASH_*`, `RAILRADAR_API_KEY`, `OPENTOPOGRAPHY_API_KEY`, `OPENWEATHER_API_KEY`, `UpstashRestQuotaStoreBackend`, or `GeoTIFF` across `.next/static/chunks/*.js`; Homepage initial script transfer `164.95 KB` (`9` scripts).
- **Restricted Production (`127.0.0.1:3101`):** `/` HTTP `200` (search disabled), `/api/trains/search` & `/live` HTTP `503`, `/api/...?demo=running` HTTP `403`, SSR `/journey/...?demo=running` shows `DEMO_DISABLED`, CSP enforces `connect-src 'self'` & `worker-src 'self' blob:`.
- **Portfolio Production (`127.0.0.1:3102`):**
  - `externalRequests = []`, `consoleErrors = []`, `pageExceptions = []`.
  - Curated homepage banner & quick-launch, local catalog search (`12951`, `02951`), isolated browser bookmarks/recents (`railgaadi:demo-saved:*`), concurrent API burst (`6/6` HTTP `200`), local simplified MapLibre corridor map canvas (`870×618` dashboard + fullscreen + summary drawer), user-triggered Elevation (`1320 / 1320` samples + 7-item legend), Weather (`Current` + `NDLS` + simulated clock), Explore (`section-clipped` + ODbL footer), `stale` timeline disclosure (`"Est. (stale)"`), leading-zero `02951`, non-catalog `12301` rejection, and responsive `0 px` horizontal overflow across `1440px`, `768px`, `390px`, and `320px`.

---

## 7. Hosting Recommendation, Launch Blockers & Rollback

### Hosting Fit
- **Portfolio Showcase Candidate:** Public visibility on Vercel Hobby is permissible strictly when deployment complies with **personal, non-commercial use terms** (`vercel.com/docs/plans/hobby`) with zero business, client, or monetized traffic (`NEXT_PUBLIC_MAPTILER_KEY` omitted cleanly). Any commercial usage requires Vercel Pro+ or paid Node container hosting.
- **Public Live Launch:** Public live provider operation on Hobby free hosting risks exceeding both non-commercial terms (e.g. if commercialized) and single-function execution limits without reverse-proxy tuning; commercial deployments require **Vercel Pro+** or dedicated Node containers behind a verified reverse proxy (`TRUSTED_PROXY_MODE`).

### Remaining Non-Code Blockers Before Turning On Live Providers
1. Confirm **RailRadar** paid Developer+ plan, redistribution/retention rights, and reset dates -> set `RAILRADAR_USAGE_RIGHTS_APPROVED=1` + `RAILRADAR_ACCOUNT_ID` + `RAILRADAR_PERIOD_*`.
2. Issue origin-restricted production **MapTiler** key (`https://<domain>`) on Flex+ (if commercial) -> set `MAPTILER_PRODUCTION_KEY_READY=1`.
3. Integrate official unmodified **OpenWeather** logo -> set `OPENWEATHER_BRAND_COMPLIANCE_APPROVED=1` + `OPENWEATHER_ACCOUNT_ID`.
4. Obtain written **OpenTopography Enterprise API Key** for commercial elevation -> set `OPENTOPOGRAPHY_COMMERCIAL_APPROVED=1` + `OPENTOPOGRAPHY_ACCOUNT_ID`.
5. Provision & test dedicated private/commercial **Overpass** host (`OVERPASS_API_URL` + `OVERPASS_ALLOWED_HOSTS`) -> set `OVERPASS_PROVIDER_VERIFIED=1` + `OVERPASS_ACCOUNT_ID` (and optionally static `admin_level=5` boundaries for `DATA-1`).
6. Provision single-region **Upstash Redis (`noeviction`)**, test Lua scripts/outage failover live, seed initial period (`initializeAccountingPeriod`) -> set `QUOTA_STORE_DEPLOYED_VERIFIED=1`.
7. Configure reverse-proxy header stripping & test multi-client concurrency behind the hosting proxy (`SEC-4`, `BUG-7`), and run a manual assistive-technology screen-reader pass (`A11Y-2`, `A11Y-3`).

### Rollback Procedure
- **Instant Safe Rollback from Portfolio or Live to Restricted Production:** Set `APP_DEPLOYMENT_MODE=restricted-production` (and/or unset `PORTFOLIO_MODE_ENABLED` and `*_LIVE_ENABLED` / `QUOTA_STORE_DEPLOYED_VERIFIED`) in server runtime environment and restart/redeploy; dynamic App Router pages (`/`, `/saved`, `/journey/...`, `/journey/.../map`), `src/proxy.ts`, and API handlers immediately lock down without requiring source edits.
- **Emergency Provider Cut-Off:** Set `RAILRADAR_DISABLE_UPSTREAM=1`, `OPENTOPOGRAPHY_DISABLE_UPSTREAM=1`, `OPENWEATHER_DISABLE_UPSTREAM=1`, and `OVERPASS_DISABLE_UPSTREAM=1` (or record indefinite restriction `"INF"` in Upstash) to halt all outbound provider fetches immediately.
