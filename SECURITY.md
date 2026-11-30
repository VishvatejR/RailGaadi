# RailGaadi — Security & Feature Gating Architecture

**Effective:** Step 19.2 (Pre-Production Security & Feature Gating)  
**Scope:** Application policy, demo isolation, identity/rate-limiting, SSRF controls, HTTP security headers, and launch blockers.

---

## 1. Threat Model

RailGaadi is a public-facing Next.js 16 application proxying/aggregating data from external APIs (`RailRadar`, `OpenTopography`, `OpenWeather`, `Overpass OSM`) and serving a client-side `MapLibre GL JS` map backed by `MapTiler`:

| Threat Vector | Primary Assets at Risk | Mitigation Layer |
|---|---|---|
| Unauthorized demo / mixed-data parameter spoofing (`SEC-1`) | Brand integrity, user trust, upstream quota | Centralized `src/lib/policy.ts`, `DEMO_MODE_ENABLED` default-off, `NODE_ENV=production` hard block, restricted demo train catalog (`12951` & `02951` only), pre-fetch/pre-cache rejection |
| Rate-limit bypass & memory DoS via forwarding headers / cardinality (`SEC-4`, `BUG-7`) | Upstream API quotas & bills, Node.js heap | `TRUSTED_PROXY_MODE` (default `"none"`), strict `net.isIP()` & conflict rejection, conservative shared buckets, SSR parity, global per-minute limiters, `BoundedCooldownMap` |
| SSRF & credential exfiltration via provider URLs or redirects (`DEPLOY-1`) | Cloud metadata, internal networks, bearer/query API keys | `src/lib/security/provider-url.ts` strict HTTPS + host allowlists + private/loopback IP rejection + `redirect: "error"` + explicit 3xx rejection |
| Browser key abuse (`SEC-2`) | MapTiler account quota & billing | Feature gate `MAPTILER_ENABLED` + `MAPTILER_PRODUCTION_KEY_READY`, zero MapLibre/MapTiler initialization when disabled, origin-restricted key separation guide |
| XSS, clickjacking & unsafe browser APIs (`SEC-3`) | Session data, UI integrity, device permissions | `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`, enforced structural CSP, staged strict `Content-Security-Policy-Report-Only`, HTTPS-scoped HSTS |
| Accidental live quota exhaustion / unapproved redistribution (`LIC-1`..`LIC-4`) | Provider compliance, billing | Fail-closed `restricted-production` defaults, `QuotaStoreBackend` durability check |

---

## 2. Application Deployment Modes

Evaluated strictly server-side by `getServerDeploymentPolicy()` in [`src/lib/policy.ts`](src/lib/policy.ts):

| Mode | Condition | Demo / Portfolio Fixtures | Provider Access | Quotas |
|---|---|---|---|---|
| **`restricted-production`** | Default when `NODE_ENV === "production"`, `APP_DEPLOYMENT_MODE=restricted-production`, OR any missing/unknown/malformed `NODE_ENV` or conflicting flag | **Permanently disabled** (all query params rejected with 403 / unavailable state) | **Disabled by default**; requires explicit licensing/compliance switches, valid credentials, stable non-secret `*_ACCOUNT_ID`, AND a verified durable external `QuotaStoreBackend` | Blocks public live provider calls until durable quota store & stable account IDs exist |
| **`portfolio`** | Explicit server flag `APP_DEPLOYMENT_MODE=portfolio` or `PORTFOLIO_MODE_ENABLED=1` (overridden fail-closed by `APP_DEPLOYMENT_MODE=restricted-production` or malformed flags; zero URL mode switches) | Enabled strictly for **curated synthetic catalog (`12951`, `02951`)** & simplified local corridor map (`/portfolio-route-map-style.json`, zero glyphs) | **Unconditionally disabled** (`mixedVerification`, `liveTracking`, `mapTiles`, `elevation`, `weather`, `discovery` = `false`); zero credentials or Redis required | All live endpoints fail closed `503 FEATURE_DISABLED`; offline curated fixtures = `0` upstream requests |
| **`local-development`** | `NODE_ENV === "development"` (and not forced to restricted-production / portfolio) | Disabled unless `DEMO_MODE_ENABLED=1` | Controlled access with credentials & dev budgets (unless `*_ENABLED=0` or `*_DISABLE_UPSTREAM=1`) | Process-local `devBudgetLimit` & bounded rate limiters |
| `test` | `NODE_ENV === "test"` (and not forced to restricted-production / portfolio) | Disabled unless `DEMO_MODE_ENABLED=1` | Rejects real external HTTP calls when `deps.fetchFn` is omitted (honoring both `NODE_ENV=test` & `*_DISABLE_UPSTREAM=1`) | Isolated per-test or shared quota states |

**Fail-closed invariant:** `NODE_ENV` alone is never treated as authorization. Missing or unrecognized `NODE_ENV`, conflicting or malformed boolean flags (`"yes"`, `"maybe"`, or `APP_DEPLOYMENT_MODE=restricted-production` + `PORTFOLIO_MODE_ENABLED=1`), or `APP_DEPLOYMENT_MODE=local-development` alongside `NODE_ENV=production` all resolve fail closed to `restricted-production`. Also `/` and `/saved` use `await connection()` inside React `<Suspense>` so server-side runtime switches (`restricted-production` vs `portfolio`) apply accurately without rebuilding.

---

## 3. Centralized Feature Policy Matrix

Client components receive only sanitized booleans and messages (`PublicFeatureCapabilities` from [`src/lib/capabilities.ts`](src/lib/capabilities.ts)), defaulting to `RESTRICTED_DEFAULT_CAPABILITIES` (all disabled):

| Capability | Production Default | Required Flags / Prerequisites for Production Activation | Client/Server Enforcement Points |
|---|---|---|---|
| **Demo Mode (`demo`)** | `false` | Never allowed in `restricted-production`; dev/test requires `DEMO_MODE_ENABLED=1` | SSR pages (`/`, `/saved`, `/journey/...`, `/journey/.../map`), all `/api/trains/*` handlers, `useIsDemoSavedMode` |
| **Mixed Verification (`mixedVerification`)** | `false` | Never allowed in `restricted-production`; dev/test requires `DEMO_MODE_ENABLED=1` + `MIXED_VERIFICATION_ENABLED=1` | Weather, Elevation, Discovery service entry points (`isDemo` + live fetch) |
| **Live Rail (`liveTracking`)** | `false` | `RAILRADAR_LIVE_ENABLED=1` + `RAILRADAR_USAGE_RIGHTS_APPROVED=1` + `RAILRADAR_API_KEY` + durable `QuotaStoreBackend` | `search`, `live`, `route` handlers/clients, SSR loaders, `TrainSearch`, Refresh controls |
| **Map Tiles (`mapTiles`)** | `false` | `MAPTILER_ENABLED=1` + `MAPTILER_PRODUCTION_KEY_READY=1` + `NEXT_PUBLIC_MAPTILER_KEY` | `JourneyMap` (`styleUrl` stays `null`; MapLibre worker/map not instantiated) |
| **Terrain Elevation (`elevation`)** | `false` | `ELEVATION_ENABLED=1` + `OPENTOPOGRAPHY_COMMERCIAL_APPROVED=1` + `OPENTOPOGRAPHY_API_KEY` + durable `QuotaStoreBackend` | `elevation` handler/client, `JourneyElevationSection` |
| **Weather (`weather`)** | `false` | `WEATHER_ENABLED=1` + `OPENWEATHER_BRAND_COMPLIANCE_APPROVED=1` + `OPENWEATHER_API_KEY` + durable `QuotaStoreBackend` | `weather` handler/client, `JourneyCompanionSection`, Map weather layer toggle |
| **Explore Discovery (`discovery`)** | `false` | `DISCOVERY_ENABLED=1` + `OVERPASS_PROVIDER_VERIFIED=1` + allowlisted private `OVERPASS_API_URL` + durable `QuotaStoreBackend` | `discovery` handler/client, `JourneyExploreSection`, Map explore layer toggle |

---

## 4. Feature Activation Prerequisites

Before any feature flag is flipped on in production, all external/architectural prerequisites must be satisfied:

1. **Shared Atomic Durable Quota Store (`QuotaStoreBackend`):** Implement a multi-instance atomic adapter (Redis/Upstash/PostgreSQL) satisfying [`src/lib/quota-store.ts`](src/lib/quota-store.ts).
2. **RailRadar Licensing:** Confirm commercial/public usage, display, redistribution, and route-geometry caching rights (`RAILRADAR_USAGE_RIGHTS_APPROVED`).
3. **MapTiler Production Key & Plan:** Issue a separate production key restricted to the production HTTP Origin (`https://<domain>`) on an appropriate plan (`MAPTILER_PRODUCTION_KEY_READY`). Note: environment flags document operator readiness; they cannot cryptographically verify remote dashboard settings.
4. **OpenWeather Official Logo & Attribution:** Embed unmodified official OpenWeather brand logo in `OpenWeatherAttribution` and verify ODbL separation (`OPENWEATHER_BRAND_COMPLIANCE_APPROVED`).
5. **OpenTopography Approval:** Obtain written commercial licensing approval before configuring `OPENTOPOGRAPHY_COMMERCIAL_APPROVED=1`. Never enable automatically.
6. **Verified Private OSM Discovery Provider:** Provision a self-hosted or commercial Overpass API instance (`OVERPASS_API_URL` + `OVERPASS_ALLOWED_HOSTS`), complete live verification, then set `OVERPASS_PROVIDER_VERIFIED=1`.

---

## 5. Demo Isolation

- Simulated journeys (`buildDemoJourneyFixture`) strictly allow verified scenario IDs (`SUPPORTED_DEMO_JOURNEY_SCENARIOS`) and **only the curated verification trains `"12951"` and `"02951"`** (preventing arbitrary train numbers from rendering fabricated RailRadar journeys).
- Static pages (`/` and `/saved`) evaluate `getPublicFeatureCapabilities()` at build/prerender time so static shells remain fast and fail-closed by default, while dynamic SSR pages (`/journey/[number]/[date]`, `/map`) and every `/api/trains/*` handler re-evaluate `getServerDeploymentPolicy()` authoritatively on each runtime request.
- All demo API requests (`/api/trains/[number]/elevation|weather|discovery`) and SSR page loaders (`resolveJourneyPageInitialData`) validate query parameters (`?demo=`, `?weather=`, `?discover=`) **before** reading provider caches or calling upstreams.
- Rejected or unauthorized demo requests return `403 DEMO_DISABLED` or `400 INVALID_QUERY` cleanly — **never falling through to real RailRadar/OpenWeather/OpenTopography/Overpass fetches**.
- Real and demo browser `localStorage` collections remain segregated under separate storage keys (`railgaadi:saved:*` vs `railgaadi:demo-saved:*`), and client code only enters demo saved mode when `capabilities.demo.enabled === true`.
- `TrainSearch`, `live`, and `route` endpoints explicitly reject verification query parameters.

---

## 6. Client Identity Trust Policy (`src/lib/railradar/http.ts`)

- `TRUSTED_PROXY_MODE` defaults to `"none"` (fail closed). Under `"none"` or unrecognized values, `X-Forwarded-For`, `X-Real-IP`, `Forwarded`, `X-Vercel-Forwarded-For`, and `CF-Connecting-IP` are **completely ignored**, mapping requests to `"untrusted:direct"` (or `"untrusted:ssr-direct"` for SSR).
- When `TRUSTED_PROXY_MODE` is explicitly configured (`vercel`, `cloudflare`, `reverse-proxy`), `extractClientKeyFromHeaders()`:
  - Normalizes and checks every candidate IP via Node `net.isIP()`.
  - Rejects malformed IPs (`"untrusted:malformed-ip"`).
  - Rejects conflicting multi-value or cross-header forwarding IPs (`"untrusted:conflicting-headers"`).
- **Important deployment note:** Proxy trust is not verified until the application is deployed behind a configured reverse proxy / CDN that strips/overwrites client-supplied forwarding headers. Never set `TRUSTED_PROXY_MODE` to trust headers on a directly internet-exposed Node.js socket.
- **SSR parity:** Server-rendered journey and map pages extract `clientKey` via `extractClientKeyFromHeaders(await headers(), { isSsr: true })` and go through the exact same rate limiters, global cross-client limiters (`globalRateLimiter`), and upstream budgets — zero exempt SSR buckets exist.

---

## 7. Quota Limitations & Durable Atomic Store (`QUOTA.md`)

- Without `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`, `getQuotaStoreBackendInfo()` reports `{ isDurable: false, kind: "process-local-memory" }`, blocking public live provider access in `restricted-production`.
- [`src/lib/quota-upstash.ts`](src/lib/quota-upstash.ts) implements `UpstashRestQuotaStoreBackend` targeting a single-region Upstash Redis REST primary (`noeviction` mode) with atomic single-command Lua (`EVAL`) request reservations (`UPSTASH_RESERVE_UPSTREAM_LUA`), monotonic provider-wide restriction locks (`UPSTASH_RECORD_RESTRICTION_LUA`), and atomic accounting-period rollover (`UPSTASH_ROLLOVER_PERIOD_LUA`).
- `policy.ts` preserves a four-stage barrier (`adapter-implemented` -> locally tested -> `QUOTA_STORE_DEPLOYED_VERIFIED=1` -> provider licensing flags): setting credentials alone never unlocks production traffic. Store outages, auth failures, rate-limited responses (429), capacity exhaustion (OOM), corrupted records, uninitialized periods, and ambiguous timeouts all fail closed (`retryable: false`) without falling back to process-local memory.
- Full quota semantics, rollover behavior, and Upstash command cost estimates are documented in [`QUOTA.md`](./QUOTA.md).

---

## 8. Provider Endpoint Restrictions & SSRF Controls

All server-to-provider URLs pass [`src/lib/security/provider-url.ts`](src/lib/security/provider-url.ts):

- **Fixed Allowlists:**
  - RailRadar: `https://api.railradar.in` (`expectedExactPath: "/"`)
  - OpenWeather: `https://api.openweathermap.org/data/2.5` (`expectedExactPath: "/data/2.5"`)
  - OpenTopography: `https://portal.opentopography.org/API/globaldem` (`expectedExactPath: "/API/globaldem"`)
  - Overpass (dev default only): `https://overpass-api.de/api/interpreter`; custom endpoints require `OVERPASS_API_URL` paired with exact host match in `OVERPASS_ALLOWED_HOSTS` (`expectedPathPrefix: "/api/interpreter"`).
- **Hard Rejections:** non-HTTPS schemes, embedded URL credentials, non-standard ports, query/fragment injection in base URLs, private/loopback/link-local/single-label/IP-literal hosts (`127.0.0.1`, `169.254.169.254`, `10.0.0.0/8`, `[::1]`, `localhost`, etc.), and `..` path traversal.
- **Redirect Protection:** Every outbound fetch sets `redirect: "error"` and explicitly rejects any `3xx` or `response.redirected === true` response.
- **Limitation note:** Hostname/URL validation mitigates configuration and redirect SSRF, but does not by itself prevent low-level DNS rebinding against a compromised resolver without network-layer egress filtering.

---

## 9. Credential Management

- Server-only secrets (`RAILRADAR_API_KEY`, `OPENTOPOGRAPHY_API_KEY`, `OPENWEATHER_API_KEY`) are read only via `requireServerEnv()` / server policy checks, throw if invoked when `window` exists, are redacted in logs/errors, and never appear in `NEXT_PUBLIC_*` variables or serialized `PublicFeatureCapabilities`.
- `NEXT_PUBLIC_MAPTILER_KEY` is intentionally browser-accessible per MapTiler architecture, must be separate between dev and production, and relies on MapTiler HTTP origin restrictions in production.
- Service/management tokens (e.g. MapTiler account tokens) must never be configured as `NEXT_PUBLIC_*`.

---

## 10. Security Headers (`src/lib/security/headers.ts` & `next.config.ts`)

| Header | Configuration | Notes |
|---|---|---|
| `X-Content-Type-Options` | `nosniff` | Enforced on all routes |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Enforced on all routes |
| `X-Frame-Options` | `DENY` | Enforced on all routes |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()` | Blocks unused hardware & tracking APIs |
| `Content-Security-Policy` | **Page documents (`src/proxy.ts`):** `default-src 'self'; script-src 'self' 'nonce-<per-request>' 'strict-dynamic'[' 'unsafe-eval' in dev only]; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:[...]; font-src 'self'[...]; connect-src 'self'[...]; worker-src 'self' blob:; child-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';` (+ `upgrade-insecure-requests` on HTTPS prod). **API/static (`next.config.ts`):** enforced fetch/worker/frame/object directives. | **Active enforced nonce XSS protection (`SEC-3`):** Per-request 128-bit cryptographic nonces (`x-nonce` via Next.js 16 `src/proxy.ts` + dynamic `RootLayout` `headers()`) block unauthorized inline `<script>` execution cleanly. Trade-off: `cacheComponents` / PPR static outer shells omitted because Next.js 16 PPR shells cannot embed request-specific nonces (all 4 routes were already dynamically rendered). `style-src` keeps `'unsafe-inline'` narrowly for React layout inline style attributes and MapLibre DOM markers/controls. |
| `Content-Security-Policy-Report-Only` | Strict baseline fallback emitted only on non-nonce API/static paths (`script-src 'self'`, zero `'unsafe-eval'` in prod, zero `*`) | Document-level script enforcement is promoted cleanly to `Content-Security-Policy` via `src/proxy.ts`. |
| `Strict-Transport-Security` | `max-age=31536000` (no `includeSubDomains` / `preload`) | Emitted **only** when `NODE_ENV=production` AND `NEXT_PUBLIC_APP_URL` is a non-localhost `https://` origin |

---

## 11. Outstanding External Verification & Pre-Launch Gates

1. **Live Upstash Store Provisioning & Deployed Verification (`QUOTA_STORE_DEPLOYED_VERIFIED=1`):** Provision single-region Upstash Redis (`noeviction`), verify atomic Lua scripts against the live store, and seed initial provider accounting periods (`INFRA-3`, `BUG-6`).
2. RailRadar API legal/redistribution/retention agreement sign-off (`LIC-4`).
3. Production MapTiler key creation with HTTP origin restrictions & billing plan (`SEC-2`).
4. OpenWeather unmodified brand logo integration (`LIC-1`).
5. OpenTopography written commercial approval if Terrain Elevation is to run commercially (`LIC-3`).
6. Provisioning and end-to-end verification of a dedicated private/commercial Overpass endpoint before enabling Discovery (`LIC-2`).
7. Transitioning `Content-Security-Policy-Report-Only` `script-src` rule to full enforcement after staging audit + live proxy verification of `TRUSTED_PROXY_MODE` on the target host.
