# RailGaadi — Terrain Elevation Architecture (`ELEVATION.md`)

This document describes RailGaadi's terrain elevation profile integration powered by **OpenTopography Copernicus GLO-90 (`COP90`)** global DEM GeoTIFF tiles and client-independent server-side sampling via `geotiff`.

---

## 1. Provider & Dataset Selection

- **Provider:** OpenTopography Global DEM API (`https://portal.opentopography.org/API/globaldem`)
- **Dataset:** `COP90` (Copernicus DEM 90 m resolution, global WGS84 geographic grid `EPSG:4326`, ~`0.000833333°` ≈ `1/1200°` grid spacing)
- **Vertical Reference:** `EGM2008` geoid metres (per COP90 specification)
- **Why `COP90` Global DEM GeoTIFF over Point Elevation:**
  - OpenTopography's Point Elevation API evaluates one coordinate per request and is unsuitable for corridor sampling (~1,384 km routes).
  - Bounded `outputFormat=GTiff` requests over compact spatial cells allow batching up to hundreds of route samples into <= `12` GeoTIFF requests per corridor while preserving server-side memory and quota budgets.

---

## 2. Sampling Methodology

Located in [`src/lib/elevation/sampler.ts`](src/lib/elevation/sampler.ts), [`src/lib/elevation/cells.ts`](src/lib/elevation/cells.ts), and [`src/lib/elevation/geotiff-decoder.ts`](src/lib/elevation/geotiff-decoder.ts):

1. **Corridor Sampling (`sampleValidatedRouteGeometry`):**
   - Accepts only validated RailRadar railway `LineString` or `MultiLineString` geometries (rejecting `schematic` / missing geometry cleanly).
   - Walks segments in exact upstream route order at a default `1.0 km` interval (`DEFAULT_SAMPLING_INTERVAL_KM`), adaptively widening the step if a long route would exceed `MAX_ELEVATION_SAMPLES = 2,500`.
   - Always includes true segment origin/destination endpoints and records disconnected gaps across `MultiLineString` sub-lines (`disconnectedBefore`).
   - Projects scheduled passenger halts onto the route geometry using `@turf/nearest-point-on-line` / `@turf/line-slice` to attach nearest-halt chainage context.
2. **Bounded Cell Partitioning (`partitionSamplesIntoBoundedCells`):**
   - Quantizes coordinates into compact geographic cells padded by `0.002°`, merging/deduplicating overlapping cells before network requests.
   - Enforces hard server safety caps:
     - `DEFAULT_MAX_RASTER_REQUESTS_PER_PROFILE = 12` cells
     - `DEFAULT_MAX_CELL_RASTER_MEMORY_BYTES = 16 MB`
     - `DEFAULT_MAX_PROFILE_MEMORY_BYTES = 48 MB`
     - `DEFAULT_MAX_RESPONSE_BYTES = 24 MB`
3. **Strict GeoTIFF Validation & Bilinear Sampling (`decodeAndValidateGeoTiff`):**
   - Validates TIFF byte-order magic bytes (`II*` / `MM*`), single-band raster (`SamplesPerPixel === 1`), WGS84 geographic CRS (`EPSG:4326`, rejecting projected CRS such as UTM), vertical units in metres, origin/resolution sign (`north-up` vs `south-up`), and `PixelIsArea` vs `PixelIsPoint` registration.
   - Performs bilinear interpolation across valid adjacent pixels (falling back to nearest valid pixel at raster borders when appropriate) and preserves `0 m` and negative land elevations while converting true `NoData` cells into `null` gaps.

---

## 3. Caching, Quotas & Security Separation

- **No Extra RailRadar Calls:** `GET /api/trains/[number]/elevation` reads exclusively from RailRadar's existing bounded `liveCache` / `routeCache`. If cached geometry has expired, it returns `409 JOURNEY_GEOMETRY_EXPIRED` without hitting RailRadar.
- **Static DEM Cache vs Dynamic Telemetry:** Static elevation samples are cached in-memory (`24h` TTL) keyed by `geometryRevision` (deterministic geometry coordinate hash), `dataset` (`COP90`), `datasetVersion` (`glo90-opentopo`), `samplingIntervalKm`, `samplingAlgorithmVersion` (`v1`), and `samplingMethod` (`bilinear` | `nearest`). Moving train telemetry (`coveredDistanceKm`, train marker chainage, staleness) is overlaid dynamically per request without invalidating the cached DEM profile.
- **Configurable Full-Download Timeout & Memory Guards:** `fetchBoundedCop90Cell` supports configurable timeouts (`deps.timeoutMs` / `OPENTOPOGRAPHY_TIMEOUT_MS`, bounded `1,000–120,000 ms`, default `12,000 ms`) with `AbortController` remaining active through completion of `response.arrayBuffer()`. `decodeAndValidateGeoTiff` verifies both response size ceilings and `width * height * bytesPerPixel <= maxCellMemoryBytes` prior to decoding pixel arrays.
- **Deduplication & Failure Handling:** Concurrent identical profile requests coalesce via an in-flight promise map. Auth errors (`401`/`403`), rate/quota exhaustion (`429`), timeouts, and corrupted rasters fail fast without tight retry loops.
- **Credential Hygiene:** `OPENTOPOGRAPHY_API_KEY` is strictly server-only (`requireServerEnv`) and is stripped before any URL/error logging.

---

## 4. Known Accuracy Limitations

- **Surface Terrain vs Engineered Trackbed:** COP90 represents ground/surface terrain (~90 m horizontal posting), **not** railway track survey level. Bridges, viaducts, embankments, cuttings, and mountain tunnels follow ground or overburden surface rather than actual rail height.
- **Sampling Semantics & Gaps (`NoData`):** Even a `100%` sampled profile represents point/bilinear DEM samples spaced at the configured interval rather than a continuous trackbed survey. Ocean crossings, coastal edge voids, or masked tiles produce `null` samples rendered as grouped chart gap intervals rather than synthetic `0 m` flatlines. For partial profiles (`isPartial` / `isSubstantiallyIncomplete`), minimum and maximum values are explicitly labeled as the lowest/highest **available sample** rather than definitive route-wide extremes.

---

## 5. Attribution & Commercial Blockers

- **Attribution:** OpenTopography (`https://portal.opentopography.org`) + Copernicus DEM GLO-90 (`COP90`, European Space Agency / Airbus).
- **Commercial Use Block:** OpenTopography's non-commercial / academic API terms prohibit unapproved commercial redistribution. Commercial deployment is hard-blocked (`COMMERCIAL_DISABLED`) unless `OPENTOPOGRAPHY_COMMERCIAL_APPROVED=1` is explicitly configured after obtaining commercial licensing/approval.

---

## 6. Offline Synthetic Resource Benchmark

Deterministic synthetic benchmark across candidate grid spans (`0.25°`, `0.5°`, `0.75°`, `1.0°`, `1.5°`) under production caps (`12` raster requests max, `16 MB` max decoded per cell, `48 MB` max decoded per profile):

| Route | Orientation | Samples (`Δ km`) | Cells (Span) | Est. Download Range (MB, unverified) | Est. Decoded Memory (MB) | Fits Prod Budget? |
| --- | --- | --- | --- | --- | --- | --- |
| `100 km` | N-S / E-W | `101` (`1.0 km`) | `4` (`0.25°`) | `0.01–0.03` | `0.02` | Yes |
| `100 km` | Diagonal/Curved | `101` (`1.0 km`) | `5` (`0.25°`) | `0.21–0.48` | `0.47` | Yes |
| `300 km` | N-S / E-W | `301` (`1.0 km`) | `11` / `12` (`0.25°`) | `0.03–0.09` | `0.06` | Yes |
| `300 km` | Diagonal/Curved | `301` (`1.0 km`) | `7` (`0.50°`) | `1.34–3.00` | `2.99` | Yes |
| `700 km` | N-S / E-W | `701` (`1.0 km`) | `9` (`0.75°`) | `0.06–0.17` | `0.14–0.15` | Yes |
| `700 km` | Diagonal/Curved | `702` (`1.0 km`) | `11` (`0.75°`) | `4.31–9.60` | `9.58` | Yes |
| `1,400 km` | N-S / E-W | `1,401` (`1.0 km`) | `9` (`1.50°`) | `0.13–0.32` | `0.29–0.30` | Yes |
| `1,400 km` | Diagonal/Curved | `1,402` (`1.0 km`) | `12` (`1.50°`) | `17.22–38.30` | `38.28` | Yes |
| `2,500 km` | N-S / E-W / Diagonal | `2,274–2,277` (`1.1 km`) | `15` / `16` / `21` (exceeds at `1.50°`) | `0.23–10.91` | `0.50–10.67` | **No** (`BUDGET_EXCEEDED`) |

- **Key Scalability Findings:**
  - Disconnected `MultiLineString` segments preserve segment identity and do not bridge gaps with synthetic terrain.
  - Diagonal/curved corridors trigger super-linear bounding-box expansion compared to cardinal alignments (`38.28 MB` decoded vs `0.30 MB` at `1,400 km`).
  - Long-haul routes (~`2,500 km`) exceed the `12`-request ceiling at the maximum `1.50°` grid span; larger cells cannot safely close the gap without risking the `16 MB` per-cell decoded ceiling or OpenTopography server processing timeouts.

---

## 7. Verified Real-Route Measurements (`Train 12127`, `2026-11-26` IST)

- **Selected Journey:** Train `12127 Pune Intercity SF Express`, `Mumbai CSMT (CSMT)` → `Pune Jn (PUNE)`, origin departure date `2026-11-26` (IST), `completed`, `187.3 km` timetable & route geometry (`LineString`, `620` points, `56/56` stations with coordinates).
- **Timeout Behavior & Resource Safety (Updated Step 19.3A):** An initial attempt using the legacy `12,000 ms` default client timeout failed with `PROVIDER_TIMEOUT` on Cell 1. Increasing `OPENTOPOGRAPHY_TIMEOUT_MS` default to `60,000 ms` (`MIN: 1,000 ms`, `MAX: 120,000 ms`, strict positive integer parsing) alongside a bounded `150,000 ms` profile-wide deadline (`OPENTOPOGRAPHY_PROFILE_DEADLINE_MS`) accommodates multi-cell sequential COP90 requests (`14,170 ms` and `12,574 ms` observed durations). Note that external serverless/edge hosting timeouts (e.g., 10 s–60 s max function execution limits) must also be aligned before enabling multi-cell production execution. Downloads stream incrementally via `readResponseBytesBounded()` enforcing the `24 MB` byte ceiling, early TIFF header verification, and immediate reader cancellation + socket abort on overflow without `response.arrayBuffer()` unbounded buffering. Route lookups also fall back cleanly to `staticRouteContextCache` after 2-minute live telemetry expires, displaying `trainPositionKind: "unavailable"` without guessing live position.
- **Actual Raster Metadata & Timings (`COP90`, Sequential):**

| Cell | Requested BBox (`S, N, W, E`) | Actual GeoTIFF Bounds (`W, S, E, N`) | Dimensions | Response Size | Decoded Array | Download / Decode Time |
| --- | --- | --- | --- | --- | --- | --- |
| `1.5:48:12` | `18.738544, 19.192022, 72.830791, 73.497870` | `72.830833, 18.738333, 73.497500, 19.191667` | `800 × 544` (`435,200 px`) | `1,762,924 B` (`1.681 MB`) | `1,740,800 B` (`1.660 MB`) | `14,170.2 ms` / `342.88 ms` |
| `1.5:49:12` | `18.526632, 18.769530, 73.503162, 73.876340` | `73.503333, 18.526667, 73.876667, 18.769167` | `448 × 291` (`130,368 px`) | `527,132 B` (`0.503 MB`) | `521,472 B` (`0.497 MB`) | `12,574.4 ms` / `113.39 ms` |

- **GeoTIFF Encoding & Vertical Reference Details:**
  - Horizontal CRS: `EPSG:4326` (WGS 84 geographic degrees, `GeogAngularUnitsGeoKey = 9102`).
  - Resolution & Orientation: `[+0.0008333333°, -0.0008333333°]` (~`1/1200°` / ~90 m), west-to-east (`+`) and north-up (`-`), `PixelIsPoint` (`GTRasterTypeGeoKey = 2`), single-band, `NoData = null`.
  - Vertical Datum: `VerticalCSTypeGeoKey` is omitted in OpenTopography GeoTIFF GeoKeys (`verticalDatumInMetadata: false`); resolved from official COP90 specification as `EGM2008 geoid (metres)`.
  - Total pipeline wall time (`27,701 ms` end-to-end; `495.68 ms` combined production decode/sampling/profile build).
  - Sampled Node.js memory (`process.memoryUsage()` snapshots — not continuous allocator peak): before `98.62 MB` RSS (`38.40 MB` heapUsed), after Cell 1 decode `221.67 MB` RSS (`110.50 MB` heapUsed, `11.55 MB` arrayBuffers), after profile `170.29 MB` RSS (`70.46 MB` heapUsed, `9.46 MB` arrayBuffers).
- **Verified Profile Summary (`geo_b0755d89_620`):**
  - `189 / 189` samples (`100%` coverage), `1.0 km` spacing, ordered non-decreasing chainage, `isSimulated: false`, `isPartial: false`.
  - Origin `CSMT`: `16 m`, Lowest sampled (`34 km`, Thane basin): `3 m`, `Lonavala` (`123.5 km`): `624 m`, Highest sampled (`145 km`, Deccan plateau crest east of Lonavala): `628 m`, Destination `PUNE` (`187.3 km`): `559 m` (`+543 m` delta).
  - Notice `0.002°` (`~2.4 px`) cell padding absorbed OpenTopography's `PixelIsPoint` edge snapping (`73.497870°E` requested vs `73.497500°E` returned) with `0` out-of-bounds drops.
