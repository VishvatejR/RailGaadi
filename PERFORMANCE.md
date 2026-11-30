# RailGaadi — Performance, Bundle & Resource Engineering Report

**Milestone:** Step 19.5 (Performance Optimization & Durable Quota Architecture)  
**Baseline Commit:** `38d9f96`  
**Audit Preservation:** Original audit findings in `PRODUCTION_AUDIT.md` *(internal pre-release audit record)* remain unchanged.

---

## 1. Measurement Methodology & Environment

- **Host environment:** Windows 11, Node.js `v24.13.0`, Next.js `16.4.6` (Turbopack, App Router + Cache Components / Partial Prefetching), headless Google Chrome via CDP (`--disk-cache-size=0`, `Network.setCacheDisabled: true`).
- **Network isolation guarantees:** External origins aborted at CDP `Fetch`; all provider upstream guards enabled (`*_DISABLE_UPSTREAM=1`, external requests = `0`).
- **Runtime distinction (no invalid dev-vs-prod comparisons):**
  - **Restricted Production (`npx next start -p 3197`, `NODE_ENV=production`):** Used for build artifact sizing, uncached browser route JS transfers, cold/warm HTTP latency (1 cold + 5 warm median runs), and server RSS / Private memory (`WorkingSet64`, `PrivateMemorySize64`). Feature-backed `/journey/*` SSR routes render fail-closed disabled/unavailable states in this mode.
  - **Authorized Offline Fixture Mode (`npx next dev -p 3196`, `DEMO_MODE_ENABLED=1`, `NEXT_PUBLIC_OFFLINE_MAP_STYLE=1`):** Measured separately strictly to inspect WebGL MapLibre initialization, canvas lifecycle, DOM growth, and JS heap retention across 16 tab switches (`Overview -> Timeline -> Insights -> Companion`) and map overlay toggles. **Dev-server timings are never compared directly against production timings.**
  - **Node Memory Microbenchmark (`bench-memory.mjs`):** Measured peak server `rss`, `heapUsed`, `heapTotal`, `external`, and `arrayBuffers` over deterministic synthetic small, medium, and large COP90 GeoTIFF rasters and full bounded cache capacity estimates.
- **Limitations:** No Lighthouse or real-user Core Web Vitals telemetry was fabricated or executed. Real network tile fetches (MapTiler, RailRadar, OpenTopography, OpenWeather, Overpass) remain unmeasured at runtime due to zero-external-call policy restrictions.

---

## 2. Production Bundle & Route JS Loading (`PERF-1`)

### Key Optimizations Applied

1. **Lazy Tab Panel & Discovery Geometry Splitting ([`journey-dashboard.tsx`](./src/components/journey/journey-dashboard.tsx)):**
   - Moved `StationTimeline`, `JourneyInsights` (`JourneyDelayChart`, `JourneyElevationSection`, `JourneyElevationChart`, `@turf/length`), `JourneyCompanionSection`, and `JourneyExploreSection` behind `next/dynamic` boundaries rendered on first visit (`mountedSections`) and preserved via `hidden` thereafter so chart zoom and state persist across tab switches.
   - Removed eager top-level imports of `@/lib/discovery/geometry` (which pulled 8 `@turf/*` geometry packages into initial `/journey` downloads); `@/lib/discovery/geometry` now dynamically loads strictly when Explore data is requested or present.
2. **Map Component Decoupling ([`overlays.ts`](./src/lib/map/overlays.ts) & [`journey-map.tsx`](./src/components/journey/journey-map.tsx)):**
   - Moved `formatDiscoveryRelationBadge` and pure map GeoJSON/DOM builders out of `journey-map.tsx` so loading `JourneyMap` no longer pulls `journey-explore-section.tsx` into map bundles.

### Before vs After Measurements (Local Restricted Production Build)

| Metric | Baseline (`38d9f96`) | After Step 19.5 (`bf3bff5`) | Step 19.6 Release Candidate | Delta / Notes |
|---|---|---|---|---|
| Total `.next/static/chunks/*.js` (raw / gzip) | `2073.46 KB` / `590.09 KB` | `2136.23 KB` / `613.91 KB` | **`2138.65 KB` / `616.36 KB`** (`27` chunks) | `+62.77 KB` raw in Step 19.5 came from client [`overlays.ts`](./src/lib/map/overlays.ts) extraction, `next/dynamic` chunk split wrappers, and UI/accessibility controls — **NOT** `quota-upstash.ts` (strictly server-only; `0` client bytes verified). Step 19.6 added `+2.42 KB` raw for portfolio UI & local corridor map wiring. |
| Top JS Chunk: `maplibre-gl` (`3vei8xj7nsk8j.js`) | `1109.70 KB` / `304.10 KB` | Loaded only when active map renders | `1099.85 KB` / `301.96 KB` (map active only) | Not downloaded on `/`, `/saved`, or `restricted-production` disabled routes |
| GeoTIFF.js & `quota-upstash.ts` in client bundles | `0` matches | `0` matches | **`0` matches** | Verified across all `27` `.next/static/chunks/*.js` files (`geotiff-decoder.ts`, `quota-upstash.ts`, `quota-store.ts`, `policy.ts` are server-only) |
| **Homepage `/` uncached Chrome JS** | `11` scripts · `168.14 KB` xfer / `551.96 KB` dec | `10` scripts · `166.95 KB` xfer / `551.93 KB` dec | **`9` scripts · `164.95 KB` xfer** (portfolio runtime) | Zero MapLibre, zero GeoTIFF, zero route-heavy Turf geometry, zero Redis adapter |
| **Saved `/saved` uncached Chrome JS** | `11` scripts · `168.14 KB` xfer / `551.96 KB` dec | `10` scripts · `166.95 KB` xfer / `551.93 KB` dec | Unchanged lightweight shell | Identical clean baseline footprint |
| **Journey `/journey/12951/2026-11-24` uncached Chrome JS** | `16` scripts · `234.64 KB` xfer / `799.26 KB` dec | `15` scripts · **`204.38 KB`** xfer / **`666.31 KB`** dec | Preserves `next/dynamic` panel splits | **`-12.9%` xfer / `-16.6%` dec**; unvisited tabs & `@/lib/discovery/geometry` stay lazy |
| **Fullscreen Map `/journey/.../map` uncached JS** | `10` scripts · `157.25 KB` xfer / `511.87 KB` dec | `9` scripts · `156.79 KB` xfer / `511.82 KB` dec | Zero MapLibre in `restricted-production`; lazy MapLibre in `portfolio` | Zero external tile/glyph fetches in both production modes |

### HTTP Response Timing & Server Memory (`next start` — Restricted Production)

| Route | Baseline Cold / Warm Median | After Cold / Warm Median | Response Status |
|---|---|---|---|
| `/` | `14.53 ms` / `6.91 ms` | `14.71 ms` / `6.67 ms` | `200` (`22,148 B`) |
| `/saved` | `19.80 ms` / `5.40 ms` | `32.21 ms` / `6.70 ms` | `200` (`20,119 B`) |
| `/journey/12951/2026-11-24` | `250.10 ms` / `37.68 ms` | `258.42 ms` / `32.47 ms` | `200` (`60,701 B`) |
| `/journey/12951/2026-11-24/map` | `67.03 ms` / `25.15 ms` | `73.90 ms` / `30.32 ms` | `200` (`41,252 B`) |
| Server Process RSS (before -> after Chrome crawl) | `95.17 MB -> 131.30 MB` | `96.06 MB -> 132.46 MB` | Private memory `106.91 -> 145.34 MB` |

---

## 3. Map Rendering & Lifecycle Analysis (`PERF-2`)

Using authorized offline demo fixture mode (`next dev`, `?demo=dense`, `1` MapLibre instance):

| Lifecycle Metric (`dev-offline` harness, `?demo=dense`) | Before | After |
|---|---|---|
| Active `.railgaadi-map-container canvas` count (initial -> 16 tab switches + toggles) | `1 -> 1` | `1 -> 1` |
| Initial DOM node count on Overview (`domNodesInitial` -> after 16 tab switches) | `1074 -> 1097` | **`365 -> 1083`** (unvisited tab panels deferred cleanly) |
| Browser JS heap growth during 16 tab switches & layer toggles | `16.18 MB -> 21.24 MB` (`+5.06 MB`) | `16.24 MB -> 17.44 MB` (**`+1.20 MB`**, `-76%` heap delta) |
| Map init (dev) / Fullscreen map init (dev) | `2740 ms` / `1815.3 ms` | `2525.4 ms` / `1834.6 ms` |

Targeted fixes implemented in [`journey-map.tsx`](./src/components/journey/journey-map.tsx) & [`overlays.ts`](./src/lib/map/overlays.ts):
- Reuses existing Weather `Marker` DOM nodes via `updateWeatherPinSelectionDom()` rather than destroying and rebuilding every weather pin on click.
- Separates Discovery `src.setData(discoveryGeoJson)` from visibility (`setLayoutProperty`) and selection (`setFilter`) effects to avoid unnecessary GeoJSON worker serialization on layer toggles or feature clicks.
- Cancels all queued `requestAnimationFrame` focus/camera pan handles (`focusRestoreRafRef` and effect cleanups) and maintains live `prefersReducedMotionRef`.

---

## 4. Memory, GeoTIFF & Bounded Cache Benchmarks

### Synthetic COP90 GeoTIFF Workloads (`bench-memory.mjs`, Float32 synthetic tiles)

| Workload | Cells | Corridor Samples | Total Input TIFF | Elapsed Time | Cached Profile JSON | Peak Process RSS | Peak `heapUsed` -> Post | Peak `external` / `arrayBuffers` |
|---|---|---|---|---|---|---|---|---|
| **Small** (`12.5 km`, `64×64`) | `1` | `16` | `0.02 MB` | `54.54 ms` | `4.10 KB` | `134.74 MB` | `67.34 -> 67.34 MB` | `3.57 MB` / `0.13 MB` |
| **Medium** (`~420 km`, `512×512`) | `8` | `307` | `8.01 MB` | `1631.17 ms` | `50.18 KB` | `205.39 MB` | `83.21 -> 59.87 MB` | `23.94 MB` / `20.49 MB` |
| **Large** (`~1389 km`, `1024×1024`) | `11` | `1320` | `44.01 MB` | `8518.43 ms` | `211.81 KB` | `238.85 MB` | `78.75 -> 33.66 MB` | `55.88 MB` / `52.43 MB` |

- Sequential tile loop in [`elevation/client.ts`](./src/lib/elevation/client.ts) explicitly nulls `raster = null` in a `finally` block right after sampling each cell, keeping peak `heapUsed` under `84 MB` even across `44 MB` of cumulative TIFF inputs.
- Enforces **24 MB** streamed download cap (`readResponseBytesBounded`), early 4-byte TIFF magic rejection, **150-second** multi-cell profile deadline, and `MAX_CONCURRENT_ELEVATION_PROFILES = 2` to prevent concurrent routes from exhausting Node RSS.

### Process-Local Cache Efficiency & Footprint

- Normalized payload footprints measured on `dense`: `TrainJourneyResponse` = `53.22 KB`, `JourneyWeatherResponse` = `7.96 KB`, `JourneyDiscoveryResponse` (section) = `60.50 KB`, `ElevationProfileResponse` = `211.43 KB`.
- Worst-case full bounded LRU cache payload capacity (`100` RailRadar search/live/static + `40` elevation + `120` weather + `60` discovery): **`~23.60 MB`** JSON baseline (excluding V8 overhead).
- **Cross-instance cache limitation:** Route/geometry, Weather, Elevation, and Discovery data caches remain process-local rather than duplicated into Redis (`no automatic copy of complete upstream responses`). Separate serverless instances keep independent warm data caches while sharing authoritative quota & provider restriction state cleanly through `UpstashRestQuotaStoreBackend`.

---

## 5. Hosting Suitability Assessment (Vercel Hobby vs Public Live)

Grounded directly in official Vercel documentation (`vercel.com/docs/plans/hobby`, `vercel.com/docs/functions/limitations`, `vercel.com/docs/fluid-compute`):

| Hosting Dimension | Vercel Hobby Limits (Fluid Compute) | Non-Commercial Portfolio Simulation | Public Live Provider-Backed Deployment |
|---|---|---|---|
| **Public/Commercial Rule** | Strictly **personal, non-commercial use only** (public websites allowed under non-commercial terms; commercial sites prohibited) | Compliant if non-commercial curated portfolio simulation | Commercial sites/operations require **Vercel Pro+** (or paid Node container hosting) regardless of public visibility |
| **Function Duration** | `300 s` default & max (cannot be increased on Hobby) | Safe (`< 100 ms` simulated responses) | Technically accommodates `150 s` elevation cap, **but multi-cell OpenTopography runs tie up execution & risk partial timeouts (`504`) under slow upstream raster loads** |
| **Memory & CPU** | Fixed `2 GB / 1 vCPU` (non-configurable) | Safe (`< 140 MB` RSS measured) | Single dense elevation peak (`239 MB` RSS) fits; concurrency limit (`MAX=2`) prevents OOM per instance |
| **Bundle / Package Size** | `250 MB` standard (`5 GB` Large Functions opt-in) | Clean (MapLibre is client-only; server bundle minimal) | Clean |
| **Monthly Quotas / Billing** | Fixed `100 GB` transfer, `1M` invocations, `4h` Active CPU; hard-paused on exhaustion | Well within free caps | Heavy GeoTIFF transfers (`<= 24 MB/cell`) and active CPU (`~8.5 s` large decode) require Pro metering or precomputed static DEM storage for scale |
| **Cold Starts & Caches** | Instance-isolated in-memory caches | Zero upstream quota impact | Requires deployed Upstash single-region quota store (`QUOTA.md`) + `TRUSTED_PROXY_MODE="vercel"` |
