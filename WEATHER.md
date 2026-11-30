# RailGaadi — Smart Travel Companion: Weather Architecture (`WEATHER.md`)

This document describes RailGaadi's arrival-time-aware weather companion integration powered by OpenWeather Standard Free-Access APIs, including verified API responses from controlled testing on `2026-11-28`.

---

## 1. Provider Contracts

- **Endpoints (`units=metric`):**
  - Current weather: `GET https://api.openweathermap.org/data/2.5/weather?lat={lat}&lon={lng}&units=metric&appid={key}`
  - 5-day / 3-hour forecast: `GET https://api.openweathermap.org/data/2.5/forecast?lat={lat}&lon={lng}&units=metric&appid={key}`
- **Paid Plans / Geocode Exclusion:** Uses standard free-access endpoints only (`2.5/weather`, `2.5/forecast`). Does not subscribe to One Call or paid tile/radar plans, and performs zero geocoding calls.

---

## 2. Authentication Error Classification

- HTTP `401` and `403` responses map to general `PROVIDER_AUTH_ERROR` (`HTTP 502` upstream gateway mapping) rather than assuming a single root cause.
- Sanitized error messaging explains all three standard causes without exposing `appid` or credentials:
  1. Incorrect or invalid API key.
  2. Newly issued API key awaiting activation.
  3. Missing endpoint subscription/access.

---

## 3. Weather Data Models (`src/lib/weather/types.ts` & `validation.ts`)

- Normalizes metric measurements with explicit `null` preservation for unavailable fields:
  - Coordinates: `requestedCoords`, `providerCoords`, `providerLocationName`.
  - Timestamps: `observedAtIso`, `fetchedAtIso`, `forecastForIso` (UTC ISO strings; formatted to `Asia/Kolkata` IST in UI).
  - Measurements: `temperatureC` (`°C`), `feelsLikeC` (`°C`), `humidityPercent` (`%`), `windSpeedKmh` (`m/s × 3.6`), `windDirectionDeg` (`0–360°`), `pressureHpa`, `visibilityKm`, `cloudCoverPercent` (displayed separately from rainfall), `condition` (`code`, `main`, `description`, `iconCode`, `dayOrNight`, mapped `category`).
  - Honesty rules: preserves `precipitationProbabilityPercent = 0` (`pop: 0`) separately from missing `null`; records explicit accumulation windows (`rain["1h"]` / `rain["3h"]`, `snow["1h"]` / `snow["3h"]`); maps missing conditions to `"unknown"` rather than clear skies.

---

## 4. Location Selection & Stop Identity (`location-selection.ts`, `client.ts`)

- Reuses **only validated RailRadar coordinates** from the trusted normalized journey cache.
- Priority:
  1. Current or last reported train coordinates (`progress.coordinates`, falling back to current/last-reported station).
  2. Next scheduled passenger halt.
  3. Destination stop.
  4. Evenly spaced representative upcoming passenger halts capped at **6 unique upcoming locations** initially (`MAX_INITIAL_UPCOMING_WEATHER_LOCATIONS = 6`), deferring remaining stops to `extraEligibleStations`.
- **Stop-Sequence Identity:** Individual extra-station inspections accept optional `sequence` alongside `station` (`?station=CODE&sequence=SEQ`) to disambiguate loop routes or repeated station codes, and reject any station/sequence not present in the journey's validated `stops` list (`INVALID_QUERY`, HTTP `400`) without triggering upstream RailRadar requests.
- **Lifecycle Guards:**
  - Cancelled runs withhold future forecasts.
  - Completed runs omit historical station forecasts and label destination current weather as independent local weather.
  - Stale rail telemetry labels current conditions as `"Weather near last reported location"` and keeps weather freshness independent of rail freshness.

---

## 5. Arrival-Time Forecast Matching (`forecast-matcher.ts`)

- Target arrival prioritizes `actualOrEstimatedArrival`, falling back to `scheduledArrival` only when estimated arrival is absent.
- Strictly separates **past arrival filtering** from the **±90-minute slot-matching tolerance**:
  - Past `observed` arrivals immediately resolve to `past-arrival` and never match future forecast slots.
  - Unobserved arrivals (`estimated` / `scheduled`) earlier than `evaluatedAtMs` (`arrivalMs < evaluatedAtMs`) resolve to `eta-outdated` (`"Forecast unavailable (ETA outdated)"`) — never classified as future merely because `< 90` minutes have elapsed.
  - Only eligible upcoming arrivals (`arrivalMs >= evaluatedAtMs`) use nearest discrete 3-hour slot selection within **±90 minutes** (`DEFAULT_FORECAST_MATCH_TOLERANCE_MINUTES = 90`) in UTC without interpolation across slots.
  - Arrivals beyond the forecast horizon resolve to `outside-horizon`.

---

## 6. Cache Architecture, Quotas & Security (`quota.ts`, `client.ts`)

- **Spatial Key & Limitations:** Coordinates round to `0.02°` latitude/longitude buckets (`~2.2 km × 2.2 km`, `buildWeatherSpatialKey`), allowing ETA changes and multiple trains passing nearby corridors to reuse the same cached forecast series with `0` extra upstream requests.
  - *Spatial Tradeoff:* Because `0.02°` collapses stations within ~1–2 km (and treats elevation/coastal gradients inside one ~2.2 km box uniformly), micro-climate differences across steep terrain (e.g., Bhor Ghat foothills vs ridge plateaus within ~2 km) share one OpenWeather grid fetch.
- **TTLs & Resilience:**
  - Current weather TTL: `10 minutes` (`OPENWEATHER_CURRENT_TTL_MS`).
  - 3-hour forecast TTL: `30 minutes` (`OPENWEATHER_FORECAST_TTL_MS`).
  - Stale grace fallback: `60 minutes` preserves previously valid measurements as `isStale: true` across transient refresh errors (excluding auth/credential errors).
- **Safety Guards:** In-flight deduplication, max `2` concurrent fetches, global `50 req/min` limiter under OpenWeather's `60 req/min` free cap, `OPENWEATHER_DEV_BUDGET`, `OPENWEATHER_DISABLE_UPSTREAM=1` & `NODE_ENV=test` mock guards, full-download `AbortController` timeout (`10,000 ms`), `1 MB` payload ceiling, `appid` redaction, canonical `sequence` station disambiguation (`BUG-9`, rejecting ambiguous circular-route code-only queries and reusing cached `spatialKey` forecasts when coordinates repeat), `staticRouteContextCache` scheduled-only arrival matching after 2-minute live telemetry expiry without fabricating current train weather (`409 JOURNEY_EXPIRED` once both expire), and explicit `isMixedVerification: true` flagging when real weather is tested alongside simulated railway journeys.

---

## 7. Attribution & Licensing Review

- **Required Free-Plan Attribution:** OpenWeather self-service terms require visible `"Weather data provided by OpenWeather"` copy, direct hyperlink to `https://openweathermap.org/`, and the unmodified **official OpenWeather logo** where weather data appears.
- **Outstanding Production Review Items:**
  1. Download the official OpenWeather brand-kit logo asset from `https://openweather.co.uk/brand-guidelines` and verify exact light/dark surface placement and clear-space compliance prior to public production launch (unofficial custom icons must not be substituted).
  2. **ODbL Obligations:** End-user UI rendering qualifies as a *Produced Work* requiring visible attribution, whereas any downstream API redistribution or persistent derived weather database export would invoke ODbL share-alike terms. Keep OpenWeather caches ephemeral, server-local, and separated from proprietary railway datasets.

---

## 8. Verified Real OpenWeather API Results (`2026-11-28` IST)

Across all milestone verification runs (zero RailRadar and zero OpenTopography requests in this milestone):

1. **Prior Failed Attempt (`#1`, earlier pre-activation key):** `GET /data/2.5/weather` (`lat=18.94094, lon=72.83600`) returned `HTTP 401` (`246.2 ms`, `{"cod","message"}`) and stopped immediately without retries.
2. **Controlled Verification Call #1 (`#2` total): Current Weather (`Mumbai CSMT`):**
   - `GET https://api.openweathermap.org/data/2.5/weather?lat=18.94094&lon=72.83600&units=metric&appid=REDACTED`
   - **Result:** `HTTP 200 OK` (`201.6 ms`, `496 bytes`), provider name `"Kala Ghoda"` (`[72.836, 18.9409]`).
   - **Observed (`dt`):** `2026-11-28T17:01:33.000Z` (`28 Nov 2026, 22:31 IST`).
   - **Normalized:** `29°C` (`feelsLikeC: 29.4°C`), `48%` humidity, `9.3 km/h` ENE (`60°`), `1017 hPa`, `2.5 km` visibility, `0%` clouds, code `711` (`Smoke`, `50n` night → `mist-fog`); `pop`, `rain`, `snow` cleanly `null`. Repeat lookup hit cache (`0` upstream calls).
3. **Controlled Verification Call #2 (`#3` total): 5-Day / 3-Hour Forecast (`New Delhi`):**
   - `GET https://api.openweathermap.org/data/2.5/forecast?lat=28.64289&lon=77.21909&units=metric&appid=REDACTED`
   - **Result:** `HTTP 200 OK` (`124.5 ms`, `16,446 bytes`), provider city `"Connaught Place"` (`[77.2191, 28.6429]`).
   - **Horizon & Spacing:** `40` slots spanning `2026-11-28T18:00:00Z` (`28 Nov 2026, 23:30 IST`) to `2026-12-03T15:00:00Z` (`3 Dec 2026, 20:30 IST`) at uniform **3-hour** intervals. Valid `pop = 0%` preserved across all `40` slots (`rain`/`snow` absent).
   - **Controlled Matching:** Verified `+22m` future match (`29 Nov, 08:52 IST` → `08:30 IST`, `19.6°C`, `0%`), `-35m` ETA-shift cache reuse (`0` upstream calls), `-25m` past-ETA rejection (`eta-outdated`), and `+4h` post-horizon rejection (`outside-horizon`).
