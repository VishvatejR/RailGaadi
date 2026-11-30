# RailGaadi — Geographical Discovery Architecture (OpenStreetMap / Overpass)

## 1. Overview & Data Separation

RailGaadi's Geographical Discovery experience (**Companion → Explore** and the optional **Explore (OSM)** MapLibre layer) surfaces geographical landmarks, waterways, terrain peaks/passes, railway structures, and cities near a validated route section without impacting live RailRadar tracking performance or quotas.

All geographical metadata comes strictly from **OpenStreetMap** data via **Overpass API** (`ODbL`) and is presented with clear visible **© OpenStreetMap contributors** (`https://www.openstreetmap.org/copyright`) attribution in both the Explore workspace and map popups, separated from RailRadar live telemetry. In demo scenarios, every card and popup explicitly displays **`Simulated OSM fixture`** and **`Simulated fixture ID`** rather than presenting synthetic IDs as verified external OSM records.

---

## 2. Corridor Coverage Consistency & Section Selection (`geometry.ts`, `demo-discovery.ts`)

- **Cache-Only RailRadar Input:** `GET /api/trains/[number]/discovery` reads route geometry strictly from the already-cached RailRadar response (`409 JOURNEY_EXPIRED` on cache miss) or explicit `?demo=` verification fixtures (`0` extra RailRadar requests).
- **Strict Section Scoping:** Long routes are partitioned cleanly into bounded `3–20 km` slices (`buildCorridorQuerySections`) preserving original unsimplified `sectionCoords` and disconnected `MultiLineString` gaps. Normalization (`normalizeOverpassElementsWithDiagnostics`) snaps and filters candidate ways/nodes strictly against the active section polyline and section chainage bounds (`[startKm, endKm]`) so features outside the inspected section (or belonging to distant parallel/repeated loops) are excluded (`outOfSection`).
- **Passenger-Facing Section Prioritization:** `prioritizeAndSelectDefaultSection` assigns default section priority:
  1. **Near reliable reported/active train position** (`Near train · ...`), when telemetry is fresh and reliable.
  2. **Near next scheduled halt** (`Next halt · ...`).
  3. **Near destination** (`Destination · ...`).
  4. **Explicitly selected section** chosen manually by the passenger.
- **No Unsolicited Fetching:** Changing the section selector or receiving background telemetry updates never triggers automatic Overpass HTTP calls; uncached sections require an explicit button click (`Load selected section` / `Load section`), and in-flight requests are `AbortController`-cancelled on rapid changes so stale results cannot overwrite the active section.

---

## 3. Provisional Resource Bounds & Query Optimization (`query-builder.ts`, `client.ts`)

### Separated Server Memory vs. Client Streamed Limits
*(Provisional local development safeguards—NOT measured production capacity guarantees):*
- **Server execution timeout:** `25 seconds` (`[timeout:25]`).
- **Server query RAM declaration (`maxsize`):** `64 MiB` (`67,108,864` bytes via `[maxsize:67108864]`).
- **Client full-response download timeout:** `60 seconds` (`AbortController` covering complete body stream).
- **Client streamed response ceiling:** `5 MiB` (`5,242,880` bytes hard abort).
- **Upstream concurrency & retries:** `1` concurrent Overpass call max, `0` automatic retries, `0` failover endpoints.

### Candidate Retrieval Strategies Compared (Offline Benchmark)
1. **Strategy A (`polyline-around` — Legacy Baseline):** Used `(around:<meters>,<lat1>,<lng1>,...)` per statement with `nwr` wildcards (`1,568 B` raw QL on `MMCT–BVI` 15 km section; `1,516 B` raw / `2,107 B` URL-encoded on previous Bhor Ghat test; conflat `maxsize:5242880` 5 MiB RAM).
2. **Strategy B (`compact-bbox` — Primary Default):** Computes tight category-padded bounds (`[bbox:south,west,north,east]`) strictly from validated section coordinates using `Math.max(requestedRadius, effectiveSearchRadiusMeters)` (honoring the default `3 km` search envelope and wider category radii cleanly), eliminates `nwr` wildcards and large administrative relation scans, rejects wide/inefficient bounding boxes in `runDiscoveryPreflight` (`max axis <= 38 km`, `area <= 1,050 km²`, `span <= 0.45°`, `length <= 25 km`), requests `out geom qt;` inline geometries (`740 B` raw QL on both 15 km and 3.3 km sections—~`53%` smaller), computes `lengthKm` strictly from rounded section endpoints with `nearestChainageKm` clamped within `[startKm, endKm]`, and executes exact local Turf/geometric filtering against **unsimplified original section geometry**.
   - **Documented Retrieval Limitation:** Compact bounding-box queries may omit long features whose constituent ways cross a box corner without vertices inside the clipped box, and successful query completion over a section does not represent full nationwide OpenStreetMap completeness.

---

## 4. Spatial Classification, Indian Districts & Deduplication (`categories.ts`, `geometry.ts`, `ranking.ts`)

- **Water Tags Fixed & Distinguished:** Supports `waterway=river`, named `waterway=stream`, `waterway=waterfall`, and `natural=water` (`water=lake|reservoir|river`) consistently in both query clauses and tag classification. Planar crossings report `"Crosses the mapped railway line"` without assuming a physical bridge or tunnel exists.
- **Category-Specific Distance Thresholds:**
  - `waterbody`: `river | lake | reservoir` `<= 3.0 km`; named `stream` & `waterfall` `<= 1.8 km`.
  - `peak_pass`: `<= 4.0 km`.
  - `landmark`: `<= 3.5 km`.
  - `settlement`: `city` `<= 8.0 km`, `town` `<= 5.0 km`.
  - `railway_structure`: `<= 0.14 km` (`140 m`) candidate band ONLY before structural evidence checks.
- **Evidence-Based Railway Bridges & Tunnels:** Proximity `<= 140 m` or a 2D line crossing alone is NOT treated as confirmed traversal. `evaluateRailwayStructureAlignment` checks longitudinal multi-point offset (`mean <= 65 m`), minimum span (`>= 15 m`), and axial heading delta (`<= 30°`), classifying verified spans as `"Matches mapped route alignment"` while downgrading grade-separated crossings/parallel sidings (`> 65 m` or missing axial alignment) to `"Crossing / insufficient alignment"` or `"Nearby railway infrastructure"` (`isAlignmentVerified: false`).
- **Indian Administrative Hierarchy (`admin_level`):** Strictly follows OpenStreetMap India conventions:
  - `admin_level=4` -> State / Union Territory (excluded from district attribution).
  - `admin_level=5` -> **District (accepted ONLY with complete verified outer polygon containment excluding inner enclave holes)**.
  - `admin_level=6` -> Subdistrict / Tehsil / Taluka (never classified as district).
  - When verified `admin_level=5` polygons are absent (`districtName === null`), UI cards and map popups suppress misleading `"District: Unavailable"` tags rather than noise-filling every feature; administrative boundary relations remain excluded from corridor discovery fetches.
- **Conservative Deduplication:** Preserves exact `osmType/osmId` deduplication and verified shared Wikidata/close overlapping node-of-way consolidation (`<= 30 m`) while keeping distinct bridges and tunnels separate regardless of matching names or proximity.

---

## 5. Production Provider Protection & Deployment Options

- Shared public `overpass-api.de` instances are **strictly blocked in `NODE_ENV=production`** (`503 PRODUCTION_PROVIDER_NOT_CONFIGURED`) with **zero** environment bypass flags (`OVERPASS_ALLOW_PUBLIC_PRODUCTION` removed).
- Supported future production paths:
  1. **Self-hosted dedicated Overpass API instance** provisioned behind private VPC/internal routing (`OVERPASS_API_URL`).
  2. **Dedicated commercial hosted Overpass provider** configured via private `OVERPASS_API_URL`.
  3. **Preprocessed static OSM extracts** (regional PBF -> corridor feature store built offline per scheduled Indian Railways route geometry, zero runtime Overpass calls).

---

- **Cache Separation, Live Re-Projection & Static Fallback (Step 19.3A / 19.3B):** `handleTrainDiscoveryGet` falls back safely from 2-minute `liveCache` to 60-minute `staticRouteContextCache` without calling RailRadar upstream (`409 JOURNEY_EXPIRED` once both expire). When `isStaticContextOnly` holds (including expired `completed` runs), `resolveDiscoveryTelemetryBasis` forces `telemetryBasis: "unavailable"` and `journeyStatus: "unknown"`, and suppresses `"near-train"`, `"ahead"`, and `"passed"` tags. Client-side `reapplyDiscoveryTelemetryToResponse` (`geometry.ts` + `journey-dashboard.tsx`) re-projects cached section features whenever live telemetry updates (with per-section identity cache keys `(mode, trainNumber, departureDate, fingerprint, sectionIdx)` and stale async drop guards, triggering zero extra Overpass calls). In demo verification runs, section refresh renders disabled `"Static fixture"` with no 60 s cooldown.

---

## 6. Controlled Real Overpass Verification Log (`2 / 2` Cumulative Requests)

Enforced via persistent ledger (`milestone-overpass-ledger.json`, RailRadar/OpenTopography/OpenWeather upstream guards active):
1. **Milestone 1 (`1/2`, `2026-11-28T17:41:04Z`):** `17.8 km` Palasdari–Thakurwadi–Khandala–Lonavala Bhor Ghat test corridor (`polyline-around`, `12` union clauses including `nwr`, `maxsize:5242880`, `45s` client abort) -> timed out (`PROVIDER_TIMEOUT` HTTP 504), `0` retries.
2. **Milestone 2 (`2/2`, `2026-11-28T18:19:48Z`):** `3.3 km` Khandala (`18.7548°N, 73.3769°E`) -> Lonavala (`18.7493°N, 73.4081°E`) independent test corridor (`compact-bbox` `[18.731334,73.357927,18.772766,73.427073]`, `33.5 km²`, `740 B` raw QL, `timeout:25`, `maxsize:67108864`, `60s` client timeout, `5 MiB` cap) -> upstream returned **`HTTP 502` (`PROVIDER_ERROR`, `640 ms`)**, `0` retries, `0` failover. Verification stopped cleanly at `2/2` ledger limit without fixture substitution.
