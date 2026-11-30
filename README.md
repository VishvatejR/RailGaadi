# RailGaadi

**Every journey, in sight.**

RailGaadi is a passenger-focused Indian Railways journey tracking and spatial corridor intelligence web application built with Next.js 16, TypeScript, MapLibre GL JS, Turf.js, and Tailwind CSS.

> **Current Deployment Posture:** This repository ships in an intentional **non-commercial Portfolio showcase mode** (`APP_DEPLOYMENT_MODE=portfolio`) powered by deterministic synthetic journeys (`12951` and `02951`), simplified local route-map geometry, and curated terrain/weather/explore demonstrations — making **zero requests** to live external provider APIs. Public live-provider tracking is disabled by default (`restricted-production`) until external licensing, branding, and deployed Upstash quota prerequisites are satisfied.

---

## Problem Statement

Long-distance railway passengers frequently face fragmented, noisy, or misleading status tools that conflate live GPS telemetry with schedule extrapolations, hide staleness when trains enter low-connectivity stretches, or leak external API quotas under unbounded refreshes and SSRFan-outs. RailGaadi solves this with strict **provenance-first modeling** (observed vs estimated vs scheduled), **fail-closed deployment policies**, and **spatial geometry fidelity** across delays, elevation, arrival-aligned weather, and corridor geography.

---

## Key Features

- **Curated Search & Saved Trains:** Search curated Indian Railways train catalogs with IST origin-date disambiguation, bookmark favourites, and track recent launches cleanly in isolated browser `localStorage` (`/saved`).
- **Journey Dashboard (`/journey/[number]/[date]`):**
  - **Overview:** Delay status with explicit provenance & observation freshness tied directly to timestamp clocks, next-halt / destination ETA comparisons, progress tracking, and clean shareable URLs.
  - **Station Timeline:** Filterable stop-by-stop schedule (`All`, `Upcoming`, `Passed`, optional pass-through stations) distinguishing observed timings from estimated timings and stale observations.
  - **Insights & Terrain Profile:** Delay trajectory visualization and on-demand elevation profiling with Gap/NoData separation, station terrain anchors, and complete symbol legends.
  - **Smart Travel Companion:** Arrival-matched station weather cards (`Weather`) and section-clipped corridor points of interest (`Explore`) loaded strictly on user request.
- **Interactive Railway Corridor Map (`/journey/[number]/[date]/map` & embedded):** Lazy-loaded MapLibre GL JS route corridor (covered vs remaining track split, live train pulse, interactive station/terrain/weather/corridor pins, camera sync) running seamlessly on a self-hosted simplified route canvas in portfolio mode (`0` third-party basemap keys or PBF font assets required).

---

## Portfolio Architecture vs Live-Provider Architecture

- **Portfolio Mode (`APP_DEPLOYMENT_MODE=portfolio`):** Activates curated synthetic journeys (`12951`, `02951`), local simplified route-map rendering (`/portfolio-route-map-style.json` + self-hosted worker), simulated weather/elevation/explore demonstrations explicitly labeled as synthetic data, and isolated `"demo"` browser storage keys while returning `503 FEATURE_DISABLED` on live provider endpoints.
- **Restricted Production (Default when `NODE_ENV=production`):** Fail-closed hold blocking both demo verification parameters (`403 DEMO_DISABLED`) and live provider routes (`503 FEATURE_DISABLED`) unless every licensing flag, stable non-secret `*_ACCOUNT_ID`, reverse-proxy trust policy, and deployed Upstash verification flag (`QUOTA_STORE_DEPLOYED_VERIFIED=1`) are explicitly configured.
- **Live-Provider Architecture (Code Included, Disabled by Default):** Modular backend adapters for **RailRadar**, **OpenTopography (`COP90` streamed GeoTIFF decoder)**, **OpenWeather (`/weather` & `/forecast`)**, **OSM Overpass API**, and single-region **Upstash Redis REST** atomic Lua quota reservations (`reserveUpstreamDispatch`, monotonic `Retry-After` locking, and race-safe period rollover).

---

## Technology Stack

- **Framework:** Next.js `16.4.6` (App Router, Turbopack, React `19.3.0`, per-request nonce CSP in `src/proxy.ts`)
- **Language & Styling:** TypeScript `5.9.3`, Tailwind CSS `4.3.3`, `lucide-react`
- **Mapping & Spatial Geometry:** MapLibre GL JS `6.19.0` (self-hosted CSP Web Worker), modular `@turf/*` (`7.4.0`), `geotiff` `3.0.5` (server-side DEM sampling)
- **Quota Persistence Adapter:** Single-region Upstash Redis REST (`EVAL` atomic Lua scripts)

---

## Technical Engineering Highlights

- **Fail-Closed Policy Gate (`src/lib/policy.ts`):** Evaluates mode and feature gates server-side; malformed, conflicting, or unconfigured production environments lock down to `restricted-production` without falling through to upstream calls.
- **Per-Request Enforced CSP (`src/proxy.ts`, `src/lib/security/headers.ts`):** Generates cryptographic 128-bit per-request nonces (`script-src 'self' 'nonce-...' 'strict-dynamic'`), enforces `connect-src 'self'`, `worker-src 'self' blob:`, `object-src 'none'`, `frame-ancestors 'none'`, and omits `'unsafe-eval'` and `*` wildcards cleanly.
- **SSRF & Client Isolation (`src/lib/security/provider-url.ts`):** Fixed HTTPS allowlists per provider, private/loopback IP rejection, `redirect: "error"`, plus build-time isolation keeping Redis/GeoTIFF adapters out of client bundles.
- **Streamed GeoTIFF & Bounded Caches:** Incremental `ReadableStream` byte cap (24 MB), TIFF header magic checks, bounded LRU response/cooldown stores (`BoundedTTLCache`, `BoundedCooldownMap`), and lazy `next/dynamic` splits across dashboard tabs.

---

## Data Provenance & Safety Controls

- **Portfolio Demonstrations:** All journeys, delays, terrain elevation curves, weather observations, and corridor discovery waypoints displayed in Portfolio mode are author-authored synthetic fixtures (`0` external requests).
- **Real Provider Safeguards:** When configured for live verification, upstream calls require explicit opt-in flags, per-provider minute/period atomic reservations, SSR rate-limit parity, and immutable static route context separation (`BUG-1`).
- **Kill Switches:** Keep `*_DISABLE_UPSTREAM=1` set in `.env.portfolio.example` and CI workflows; note that server-side upstream kill switches protect backend API clients, while browser MapTiler tile requests are controlled separately via `APP_DEPLOYMENT_MODE`, `MAPTILER_ENABLED=0`, and omitting `NEXT_PUBLIC_MAPTILER_KEY`.

---

## Local Setup & Portfolio Configuration

### Prerequisites
- Node.js `20+` or `24.x` (tested on `v24.13.0`)

### Run Locally in Portfolio Mode

```bash
npm ci
cp .env.portfolio.example .env.local   # Or copy cleanly in PowerShell
npm run build
NODE_ENV=production APP_DEPLOYMENT_MODE=portfolio npm run start
```

Open the local server printed by Next.js in your browser. See [`.env.portfolio.example`](./.env.portfolio.example) for exact non-secret portfolio flags and [`.env.example`](./.env.example) for the complete reference.

---

## Testing & Verification Commands

```bash
npm test          # Node test suite (with *_DISABLE_UPSTREAM=1 guarantees)
npm run typecheck # Next typegen + TypeScript strict check
npm run lint      # ESLint across app & components
npm run build     # Production Next.js build
```

---

## Known Limitations & Future Improvements

- **Live External Providers Currently Gated:** Public live RailRadar tracking, MapTiler vector basemaps, OpenTopography COP90 commercial elevation, OpenWeather unmodified branding, dedicated Overpass hosting, and live single-region Upstash verification remain inactive until commercial/legal approvals and cloud provisioning are completed (see [`RELEASE_READINESS.md`](./RELEASE_READINESS.md) & [`RELEASE_CHECKLIST.md`](./RELEASE_CHECKLIST.md)).
- **Inline Style Exception:** `style-src` keeps `'unsafe-inline'` strictly for React/chart dynamic layout percentages and MapLibre GL JS marker DOM styling; script execution uses strict nonces + `'strict-dynamic'`.
- **Static Boundary Enhancement:** Adding compact static `admin_level=5` boundary polygons would populate district attribution cleanly offline (`DATA-1`).

---

## Independent Disclaimer & Attribution

- RailGaadi is an independent railway tracking software project and is **not affiliated with, endorsed by, or connected to Indian Railways, CRIS, or IRCTC**.
- Curated sample schedules/statuses in portfolio mode are simulated demonstrations and do not represent live railway operations.
- See [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) for complete third-party open-source license notices (including Next.js, React, MapLibre GL JS BSD-3-Clause & bundled Web Worker, Turf.js, GeoTIFF.js, Lucide, and Tailwind CSS) and attribution guidelines.

---

## Documentation Index

- [`RELEASE_READINESS.md`](./RELEASE_READINESS.md) — Provider compliance matrix (`2026-11-30`), fixture provenance, license audit, and launch checklists.
- [`RELEASE_CHECKLIST.md`](./RELEASE_CHECKLIST.md) — Verification summary & release gate status for the clean snapshot.
- [`SECURITY.md`](./SECURITY.md) — Deployment modes, fail-closed policy, CSP nonce architecture, and SSRF controls.
- [`QUOTA.md`](./QUOTA.md) — Single-region Upstash Redis REST atomic quota design, Free vs PAYG billing, and post-restore reconciliation.
- [`PERFORMANCE.md`](./PERFORMANCE.md) — Production bundle sizing, map lifecycle, GeoTIFF memory benchmarks, and hosting notes.
- [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) — Open-source licenses & bundled MapLibre worker notices.
