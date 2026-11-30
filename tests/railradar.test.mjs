import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = "test";
}

// Test-level offline network guarantee (allows loopback localhost/127.0.0.1/::1 only,
// blocking any unmocked real external HTTP/HTTPS dispatch fail-fast without needing env vars).
const originalGlobalFetch = globalThis.fetch;
if (typeof originalGlobalFetch === "function") {
  globalThis.fetch = async function guardedTestFetch(input, init) {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input?.url ?? "";
    let parsedHostname = "";
    try {
      parsedHostname = new URL(rawUrl).hostname.toLowerCase();
    } catch {
      parsedHostname = "";
    }
    const isLoopback =
      parsedHostname === "localhost" ||
      parsedHostname === "127.0.0.1" ||
      parsedHostname === "::1" ||
      parsedHostname === "[::1]";
    if (!isLoopback) {
      throw new Error(
        `Blocked unmocked external network fetch during tests: ${parsedHostname || "unknown-host"}`
      );
    }
    return originalGlobalFetch.call(this, input, init);
  };
}

const projectRoot = process.cwd();
const srcRoot = path.join(projectRoot, "src");
const require = createRequire(import.meta.url);

// Lightweight in-memory TypeScript loader for testing src/ modules without extra test dependencies.
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveWithAlias(request, parent, isMain, options) {
  let mappedRequest = request;
  if (mappedRequest.startsWith("@/")) {
    mappedRequest = path.join(srcRoot, mappedRequest.slice(2));
  } else if (
    parent?.filename &&
    mappedRequest.startsWith(".") &&
    !path.extname(mappedRequest)
  ) {
    const candidateTs = path.resolve(path.dirname(parent.filename), `${mappedRequest}.ts`);
    if (fs.existsSync(candidateTs)) {
      mappedRequest = candidateTs;
    }
  }
  return originalResolveFilename.call(this, mappedRequest, parent, isMain, options);
};

require.extensions[".ts"] = function loadTsModule(mod, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      moduleResolution: ts.ModuleResolutionKind.Node10,
    },
  });
  mod._compile(outputText, filename);
};

const { NextRequest } = require("next/server");
const {
  isValidCalendarDate,
  getIstTodayDateString,
  getIstDateFromTimestamp,
  formatIstTime,
  getStalenessInfo,
  getObservationFreshness,
  findCandidateIstDates,
} = require("@/lib/railradar/dates");
const { getJourneyPollingConfig } = require("@/lib/railradar/polling");
const {
  validateTrainSearchQuery,
  validateSearchLimit,
  validateTrainNumber,
  validateJourneyDate,
  parseRailRadarSearchResponse,
  parseRailRadarLiveResponse,
  parseRailRadarRouteResponse,
  QueryValidationError,
  UpstreamSchemaError,
} = require("@/lib/railradar/validation");
const {
  isValidLngLatTuple,
  validateUpstreamRouteGeometry,
  decodeGooglePolyline,
  computeJourneyMapData,
  buildStationFilterExpressions,
  STATION_VISIBILITY_ZOOM_THRESHOLDS,
} = require("@/lib/railradar/geospatial");
const {
  classifyTrainPositionProvenance,
  formatMapLegendTrainLabel,
  formatPositionProvenanceLabel,
  getTelemetrySourceLabel,
} = require("@/lib/railradar/provenance");
const {
  applyDarkNavyBasemapTheme,
  DARK_NAVY_BASEMAP_PALETTE,
} = require("@/lib/map/basemap-theme");
const {
  buildFullscreenMapHref,
  getCameraStorageKey,
  resolveCompatibleCameraState,
} = require("@/lib/map/camera");
const { createQuotaState } = require("@/lib/railradar/quota");
const {
  searchTrains,
  getTrainLiveStatus,
  getTrainRouteGeometry,
  parseRetryAfterHeaderMs,
  RailRadarServiceError,
} = require("@/lib/railradar/client");
const {
  buildDemoJourneyFixture,
  buildDemoSearchResults,
} = require("@/lib/railradar/demo-fixtures");
const { handleTrainSearchGet } = require("@/lib/railradar/handler");
const { handleTrainLiveGet } = require("@/lib/railradar/live-handler");
const { handleTrainRouteGet } = require("@/lib/railradar/route-handler");
const {
  buildSavedTrainJourneyHref,
  createSavedTrainsStore,
  isValidCanonicalSavedTrainNumber,
  MAX_FAVOURITE_TRAINS,
  MAX_RECENT_SEARCHES,
  normalizeSavedTrainMetadata,
  SAVED_TRAINS_STORAGE_KEYS,
} = require("@/lib/storage/saved-trains");
const {
  computeJourneyAnalytics,
  describeDelayWithProvenance,
  formatDurationCompact,
  formatSignedDelay,
} = require("@/lib/analytics/journey-analytics");
const { writeArrayBuffer: writeGeoTiffArrayBuffer } = require("geotiff");
const {
  computeGeometryFingerprint,
  sampleValidatedRouteGeometry,
} = require("@/lib/elevation/sampler");
const {
  partitionSamplesIntoBoundedCells,
  ElevationBudgetError,
} = require("@/lib/elevation/cells");
const {
  decodeAndValidateGeoTiff,
  geoCoordToFractionalPixel,
  sampleRasterElevation,
  ElevationRasterError,
} = require("@/lib/elevation/geotiff-decoder");
const {
  buildStaticElevationProfile,
  applyJourneyTelemetryToElevationProfile,
} = require("@/lib/elevation/profile");
const {
  fetchBoundedCop90Cell,
  getRouteElevationProfile,
  ElevationServiceError,
  resolveOpenTopographyTimeoutMs,
  resolveOpenTopographyProfileDeadlineMs,
} = require("@/lib/elevation/client");
const {
  createElevationQuotaState,
  buildElevationCacheKey,
} = require("@/lib/elevation/quota");
const { handleTrainElevationGet } = require("@/lib/elevation/handler");
const { buildDemoElevationProfile } = require("@/lib/elevation/demo-elevation");
const {
  buildLiveCacheKey,
  buildStaticRouteContextKey,
} = require("@/lib/railradar/quota");
const {
  resolveEnrichmentJourneyContext,
  computeStopSequenceFingerprint,
} = require("@/lib/railradar/context");
const { mapOpenWeatherConditionCode } = require("@/lib/weather/conditions");
const {
  convertWindMsToKmh,
  parseOpenWeatherCurrentResponse,
  parseOpenWeatherForecastResponse,
  WeatherValidationError,
} = require("@/lib/weather/validation");
const {
  createWeatherQuotaState,
  buildWeatherSpatialKey,
} = require("@/lib/weather/quota");
const { selectWeatherLocationsForJourney } = require("@/lib/weather/location-selection");
const { matchForecastSlotToArrival } = require("@/lib/weather/forecast-matcher");
const {
  getCurrentWeatherAtCoords,
  getForecastSeriesAtCoords,
  getJourneyWeather,
  redactOpenWeatherUrl,
  WeatherServiceError,
} = require("@/lib/weather/client");
const { handleTrainWeatherGet } = require("@/lib/weather/handler");

const TEST_FAKE_API_KEY = "rg_test_secret_key_do_not_leak";

function createJsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

function buildSampleLiveEnvelope(overrides = {}) {
  const baseData = {
    trainNumber: "12951",
    trainName: "Mumbai Central - New Delhi Tejas Rajdhani Express",
    startDate: "2026-11-24",
    lastUpdatedAt: "2026-11-25T01:40:00+05:30",
    status: "running",
    delayMinutes: 12,
    isLive: true,
    trackingMode: "real-time",
    train: {
      number: "12951",
      name: "Mumbai Central - New Delhi Tejas Rajdhani Express",
      type: "Rajdhani",
      category: "Premium",
      source: { code: "MMCT", name: "Mumbai Central" },
      destination: { code: "NDLS", name: "New Delhi" },
      runDays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
      distance: 1386,
    },
    currentLocation: {
      stationCode: "KOTA",
      stationName: "Kota Jn",
      sequence: 6,
      status: "at-station",
      isHalt: true,
      distanceFromOriginKm: 920.5,
      speedKmh: 0,
      delayMinutes: 12,
    },
    previousHalt: {
      stationCode: "RTM",
      stationName: "Ratlam Jn",
      sequence: 4,
      distance: 653.4,
    },
    nextHalt: {
      stationCode: "SWM",
      stationName: "Sawai Madhopur Jn",
      sequence: 7,
      distance: 1028.4,
    },
    exceptions: [],
    route: [
      {
        sequence: 1,
        stationCode: "MMCT",
        stationName: "Mumbai Central",
        isHalt: true,
        status: "departed",
        scheduledDeparture: "2026-11-24T17:00:00+05:30",
        departureDay: 1,
        actualDeparture: "2026-11-24T17:02:00+05:30",
        provenance: "observed",
        delayDeparture: 2,
        platform: "1",
        distance: 0,
      },
      {
        sequence: 6,
        stationCode: "KOTA",
        stationName: "Kota Jn",
        isHalt: true,
        status: "at-station",
        scheduledArrival: "2026-11-25T01:25:00+05:30",
        scheduledDeparture: "2026-11-25T01:35:00+05:30",
        arrivalDay: 2,
        departureDay: 2,
        actualArrival: "2026-11-25T01:37:00+05:30",
        provenance: "observed",
        delayArrival: 12,
        platform: "2",
        distance: 920.5,
      },
      {
        sequence: 7,
        stationCode: "SWM",
        stationName: "Sawai Madhopur Jn",
        isHalt: true,
        status: "upcoming",
        scheduledArrival: "2026-11-25T02:45:00+05:30",
        scheduledDeparture: "2026-11-25T02:47:00+05:30",
        arrivalDay: 2,
        departureDay: 2,
        actualArrival: "2026-11-25T02:57:00+05:30",
        provenance: "predicted",
        delayArrival: 12,
        distance: 1028.4,
      },
      {
        sequence: 10,
        stationCode: "NDLS",
        stationName: "New Delhi",
        isHalt: true,
        status: "upcoming",
        scheduledArrival: "2026-11-25T08:32:00+05:30",
        arrivalDay: 2,
        actualArrival: "2026-11-25T08:40:00+05:30",
        provenance: "predicted",
        delayArrival: 8,
        distance: 1386,
      },
    ],
  };

  return {
    success: true,
    data: { ...baseData, ...overrides },
    meta: {
      traceId: "trace-test-1",
      timestamp: "2026-11-25T01:45:00+05:30",
      executionTime: 18,
      source: "hybrid",
    },
  };
}

test("validateTrainSearchQuery normalizes whitespace and rejects invalid inputs", () => {
  assert.equal(validateTrainSearchQuery("  12951   "), "12951");
  assert.equal(validateTrainSearchQuery("Mumbai   Rajdhani"), "Mumbai Rajdhani");

  assert.throws(() => validateTrainSearchQuery(""), QueryValidationError);
  assert.throws(() => validateTrainSearchQuery("   "), QueryValidationError);
  assert.throws(() => validateTrainSearchQuery(null), QueryValidationError);
  assert.throws(() => validateTrainSearchQuery("a".repeat(101)), QueryValidationError);
  assert.throws(() => validateTrainSearchQuery("12951\u0007"), QueryValidationError);
});

test("validateSearchLimit enforces integer bounds", () => {
  assert.equal(validateSearchLimit(undefined), 10);
  assert.equal(validateSearchLimit(""), 10);
  assert.equal(validateSearchLimit("15"), 15);

  assert.throws(() => validateSearchLimit("0"), QueryValidationError);
  assert.throws(() => validateSearchLimit("26"), QueryValidationError);
  assert.throws(() => validateSearchLimit("abc"), QueryValidationError);
});

test("validateTrainNumber and validateJourneyDate reject invalid train numbers and calendar dates", () => {
  assert.equal(validateTrainNumber(" 02951 "), "02951");
  assert.equal(validateTrainNumber("7-SPL 1"), "7-SPL 1");

  assert.throws(() => validateTrainNumber(""), QueryValidationError);
  assert.throws(() => validateTrainNumber("12951!"), QueryValidationError);
  assert.throws(() => validateTrainNumber("1".repeat(21)), QueryValidationError);

  assert.equal(validateJourneyDate("2026-11-24"), "2026-11-24");
  assert.equal(isValidCalendarDate("2026-02-28"), true);
  assert.equal(isValidCalendarDate("2026-02-30"), false);
  assert.throws(() => validateJourneyDate("2026-02-30"), QueryValidationError);
  assert.throws(() => validateJourneyDate("2026-13-01"), QueryValidationError);
  assert.throws(() => validateJourneyDate("not-a-date"), QueryValidationError);
  assert.throws(() => validateJourneyDate(null), QueryValidationError);
});

test("IST date helpers preserve Asia/Kolkata calendar dates and detect overnight transitions", () => {
  // 2026-11-24T20:00:00Z is 2026-11-25 01:30 IST.
  const utcEvening = new Date("2026-11-24T20:00:00Z");
  assert.equal(getIstTodayDateString(utcEvening), "2026-11-25");
  assert.equal(getIstDateFromTimestamp("2026-11-25T01:25:00+05:30"), "2026-11-25");
  assert.equal(formatIstTime("2026-11-25T01:25:00+05:30"), "01:25");

  const candidates = findCandidateIstDates(["mon", "wed", "fri"], "2026-11-24", 3);
  assert.deepEqual(candidates, ["2026-11-23", "2026-11-25", "2026-11-27"]);
});

test("polling configuration remains disabled in Sandbox development", () => {
  const polling = getJourneyPollingConfig();
  assert.equal(polling.enabled, false);
  assert.equal(polling.intervalMs, null);
  assert.ok(polling.manualRefreshCooldownMs >= 30000);
});

test("parseRailRadarSearchResponse preserves string train numbers and handles optional endpoints", () => {
  const parsed = parseRailRadarSearchResponse({
    success: true,
    data: [
      {
        number: "02951",
        name: "Mumbai Central - New Delhi Special",
        source: "MMCT",
        sourceName: "Mumbai Central",
        dest: "NDLS",
        destName: "New Delhi",
        destination: "New Delhi",
        runDays: ["mon", "fri"],
      },
      {
        number: "12002",
        name: "Rani Kamalapati Shatabdi Express",
        source: "NDLS",
        sourceName: null,
        destination: "RKMP",
      },
      {
        number: "19999",
        name: "Minimal Metadata Train",
      },
    ],
  });

  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].number, "02951");
  assert.deepEqual(parsed[0].runDays, ["mon", "fri"]);
  assert.equal(parsed[1].destinationCode, "RKMP");
  assert.equal(parsed[2].originCode, null);
});

test("parseRailRadarSearchResponse rejects malformed or non-string number payloads", () => {
  assert.throws(() => parseRailRadarSearchResponse(null), UpstreamSchemaError);
  assert.throws(
    () => parseRailRadarSearchResponse({ success: false, data: [] }),
    UpstreamSchemaError
  );
  assert.throws(
    () =>
      parseRailRadarSearchResponse({
        success: true,
        data: [{ number: 12951, name: "Numeric Number" }],
      }),
    UpstreamSchemaError
  );
});

test("parseRailRadarLiveResponse parses overnight journey, provenance, distance progress, and rejects malformed payloads", () => {
  const nowMs = Date.parse("2026-11-25T01:41:00+05:30");
  const journey = parseRailRadarLiveResponse(buildSampleLiveEnvelope(), { nowMs });

  assert.equal(journey.trainNumber, "12951");
  assert.equal(journey.departureDate, "2026-11-24");
  assert.equal(journey.status, "running");
  assert.equal(journey.delayMinutes, 12);
  assert.equal(journey.lastUpdatedAt, "2026-11-25T01:40:00+05:30");
  assert.equal(journey.freshnessTier, "recent");
  assert.equal(journey.isStale, false);
  assert.equal(journey.staleAgeMinutes, 1);

  assert.equal(journey.progress.distanceCoveredKm, 920.5);
  assert.equal(journey.progress.distanceRemainingKm, 465.5);
  assert.equal(journey.progress.completionPercent, 66);
  assert.equal(journey.progress.currentPositionLabel, "At Kota Jn (KOTA)");

  // Stops preserve observed vs predicted provenance and overnight Day 2 indicators.
  assert.equal(journey.stops[0].isOrigin, true);
  assert.equal(journey.stops[0].state, "passed");
  assert.equal(journey.stops[0].provenance, "observed");
  assert.equal(journey.stops[1].state, "current");
  assert.equal(journey.stops[1].arrivalDay, 2);
  assert.equal(journey.stops[2].state, "upcoming");
  assert.equal(journey.stops[2].provenance, "predicted");
  assert.equal(journey.stops[3].isDestination, true);
  assert.equal(journey.nextHalt?.stationCode, "SWM");
  assert.equal(journey.nextHalt?.provenance, "predicted");

  // Malformed responses must throw UpstreamSchemaError.
  assert.throws(() => parseRailRadarLiveResponse(null), UpstreamSchemaError);
  assert.throws(
    () => parseRailRadarLiveResponse({ success: false, data: {} }),
    UpstreamSchemaError
  );
  assert.throws(
    () =>
      parseRailRadarLiveResponse(
        buildSampleLiveEnvelope({ status: "unknown-status" })
      ),
    UpstreamSchemaError
  );
  assert.throws(
    () => parseRailRadarLiveResponse(buildSampleLiveEnvelope({ route: "not-array" })),
    UpstreamSchemaError
  );
});

test("parseRailRadarLiveResponse handles missing location, unknown delay/distance, stale updates, scheduled, completed, and cancelled runs", () => {
  // 1. Missing train location + unknown delay + unknown distance (never fabricate 0)
  const missingLocation = parseRailRadarLiveResponse(
    buildSampleLiveEnvelope({
      delayMinutes: null,
      lastUpdatedAt: null,
      isLive: false,
      trackingMode: "none",
      currentLocation: null,
      previousHalt: null,
      nextHalt: null,
      train: {
        number: "12951",
        name: "Mumbai Central - New Delhi Tejas Rajdhani Express",
        source: { code: "MMCT", name: "Mumbai Central" },
        destination: { code: "NDLS", name: "New Delhi" },
        runDays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
        distance: null,
      },
      route: [
        {
          sequence: 1,
          stationCode: "MMCT",
          stationName: "Mumbai Central",
          isHalt: true,
          status: "upcoming",
          distance: null,
        },
      ],
    })
  );
  assert.equal(missingLocation.delayMinutes, null);
  assert.equal(missingLocation.lastUpdatedAt, null);
  assert.equal(missingLocation.progress.distanceCoveredKm, null);
  assert.equal(missingLocation.progress.distanceRemainingKm, null);
  assert.equal(missingLocation.progress.completionPercent, null);
  assert.equal(missingLocation.progress.currentPositionLabel, null);
  assert.equal(missingLocation.stops.some((s) => s.state === "current"), false);

  // 2. Stale observation detection (>30 min old while running)
  const staleNowMs = Date.parse("2026-11-25T02:25:00+05:30");
  const staleJourney = parseRailRadarLiveResponse(
    buildSampleLiveEnvelope({
      lastUpdatedAt: "2026-11-25T01:40:00+05:30",
    }),
    { nowMs: staleNowMs }
  );
  assert.equal(staleJourney.isStale, true);
  assert.equal(staleJourney.staleAgeMinutes, 45);
  const staleCheck = getStalenessInfo("2026-11-25T01:40:00+05:30", "completed", staleNowMs);
  assert.equal(staleCheck.isStale, false);

  // 3. Scheduled (not-started) journey
  const scheduled = parseRailRadarLiveResponse(
    buildSampleLiveEnvelope({
      status: "not-started",
      isLive: false,
      trackingMode: "none",
      delayMinutes: null,
      lastUpdatedAt: null,
      currentLocation: null,
      previousHalt: null,
      route: [
        {
          sequence: 1,
          stationCode: "MMCT",
          stationName: "Mumbai Central",
          isHalt: true,
          status: "upcoming",
          scheduledDeparture: "2026-11-26T17:00:00+05:30",
          departureDay: 1,
          distance: 0,
        },
      ],
    })
  );
  assert.equal(scheduled.status, "not-started");
  assert.equal(scheduled.progress.completionPercent, null);
  assert.equal(scheduled.lastUpdatedAt, null);

  // 4. Completed journey
  const completed = parseRailRadarLiveResponse(
    buildSampleLiveEnvelope({
      status: "completed",
      delayMinutes: 0,
      currentLocation: {
        stationCode: "NDLS",
        stationName: "New Delhi",
        sequence: 10,
        status: "at-station",
        isHalt: true,
        distanceFromOriginKm: 1386,
      },
    })
  );
  assert.equal(completed.status, "completed");
  assert.equal(completed.progress.completionPercent, 100);
  assert.equal(completed.progress.distanceRemainingKm, 0);
  assert.equal(completed.stops.some((s) => s.state === "current"), false);

  // 5. Cancelled train
  const cancelled = parseRailRadarLiveResponse(
    buildSampleLiveEnvelope({
      status: "cancelled",
      delayMinutes: 15,
      currentLocation: null,
      exceptions: [
        {
          type: "CANCELLED",
          message: "This train service has been cancelled.",
        },
      ],
      route: [
        {
          sequence: 1,
          stationCode: "MMCT",
          stationName: "Mumbai Central",
          isHalt: true,
          status: "cancelled",
        },
      ],
    })
  );
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.delayMinutes, null);
  assert.equal(cancelled.exceptions[0].type, "CANCELLED");
  assert.equal(cancelled.stops[0].state, "skipped");
  assert.equal(cancelled.stops[0].skipReason, "cancelled");
});

test("searchTrains uses Bearer header, caches results, and deduplicates concurrent requests", async () => {
  let fetchCalls = 0;
  let capturedUrl = "";
  let capturedAuthHeader = "";

  const mockFetch = async (url, init) => {
    fetchCalls += 1;
    capturedUrl = String(url);
    capturedAuthHeader = init?.headers?.Authorization ?? "";
    await new Promise((resolve) => setTimeout(resolve, 15));
    return createJsonResponse({
      success: true,
      data: [
        {
          number: "12951",
          name: "Mumbai Central - New Delhi Tejas Rajdhani Express",
          source: "MMCT",
          sourceName: "Mumbai Central",
          dest: "NDLS",
          destName: "New Delhi",
        },
      ],
    });
  };

  const quotaState = createQuotaState({ devBudgetLimit: 5 });

  const [first, second] = await Promise.all([
    searchTrains(
      { query: "12951", clientKey: "127.0.0.1" },
      { apiKey: TEST_FAKE_API_KEY, fetchFn: mockFetch, quotaState }
    ),
    searchTrains(
      { query: "12951", clientKey: "127.0.0.1" },
      { apiKey: TEST_FAKE_API_KEY, fetchFn: mockFetch, quotaState }
    ),
  ]);

  assert.equal(fetchCalls, 1);
  assert.equal(capturedAuthHeader, `Bearer ${TEST_FAKE_API_KEY}`);
  assert.match(capturedUrl, /\/v1\/lookup\/search\/trains\?q=12951&limit=10&lang=en$/);
  assert.equal(capturedUrl.includes(TEST_FAKE_API_KEY), false);
  assert.equal(first.cached, false);
  assert.equal(second.totalCount, 1);

  const third = await searchTrains(
    { query: "  12951  ", clientKey: "127.0.0.1" },
    { apiKey: TEST_FAKE_API_KEY, fetchFn: mockFetch, quotaState }
  );
  assert.equal(fetchCalls, 1);
  assert.equal(third.cached, true);
});

test("shared upstream request budget is enforced across search and journey endpoints, plus refresh cooldown", async () => {
  let fetchCalls = 0;
  let fakeClock = 1_700_000_000_000;
  const quotaState = createQuotaState({
    devBudgetLimit: 2,
    maxRateLimitRequests: 20,
  });

  const mockFetch = async (url) => {
    fetchCalls += 1;
    const strUrl = String(url);
    if (strUrl.includes("/v1/lookup/search/trains")) {
      return createJsonResponse({
        success: true,
        data: [
          {
            number: "12951",
            name: "Mumbai Central - New Delhi Tejas Rajdhani Express",
            source: "MMCT",
            sourceName: "Mumbai Central",
            dest: "NDLS",
            destName: "New Delhi",
          },
        ],
      });
    }
    return createJsonResponse(buildSampleLiveEnvelope());
  };

  // Call 1: searchTrains uses budget slot 1/2
  await searchTrains(
    { query: "12951", clientKey: "user-1" },
    { apiKey: TEST_FAKE_API_KEY, fetchFn: mockFetch, quotaState, now: () => fakeClock }
  );
  assert.equal(fetchCalls, 1);

  // Call 2: getTrainLiveStatus uses budget slot 2/2
  const live1 = await getTrainLiveStatus(
    { number: "12951", date: "2026-11-24", clientKey: "user-1" },
    { apiKey: TEST_FAKE_API_KEY, fetchFn: mockFetch, quotaState, now: () => fakeClock }
  );
  assert.equal(fetchCalls, 2);
  assert.equal(live1.cached, false);

  // Manual refresh within 30s cooldown serves cached response without hitting upstream.
  fakeClock += 5000;
  const refreshedEarly = await getTrainLiveStatus(
    { number: "12951", date: "2026-11-24", refresh: true, clientKey: "user-1" },
    { apiKey: TEST_FAKE_API_KEY, fetchFn: mockFetch, quotaState, now: () => fakeClock }
  );
  assert.equal(fetchCalls, 2);
  assert.equal(refreshedEarly.cached, true);

  // New uncached query hits shared dev budget limit locally before touching fetch.
  await assert.rejects(
    () =>
      getTrainLiveStatus(
        { number: "12002", date: "2026-11-24", clientKey: "user-1" },
        { apiKey: TEST_FAKE_API_KEY, fetchFn: mockFetch, quotaState, now: () => fakeClock }
      ),
    (err) => err instanceof RailRadarServiceError && err.code === "BUDGET_EXCEEDED"
  );
  assert.equal(fetchCalls, 2);
});

test("getTrainLiveStatus handles 422 TRAIN_NOT_RUNNING, 401 auth errors, and 429 quota exhaustion cleanly", async () => {
  const quotaState = createQuotaState({ devBudgetLimit: 10 });

  // 422 TRAIN_NOT_RUNNING preserves candidate runs without silent switching
  const notRunningFetch = async () =>
    createJsonResponse(
      {
        success: false,
        error: {
          code: "TRAIN_NOT_RUNNING",
          message: "Train 15065 does not run on 2026-11-14",
          details: {
            trainNumber: "15065",
            requestedDate: "2026-11-14",
            runDays: ["mon", "tue", "thu", "fri", "sun"],
            candidates: [
              {
                journeyDate: "2026-11-13",
                scheduledStart: "2026-11-13T05:30:00+05:30",
                scheduledEnd: "2026-11-14T14:50:00+05:30",
                phase: "running",
                source: "live",
                delayMinutes: 120,
              },
            ],
          },
        },
      },
      422
    );

  await assert.rejects(
    () =>
      getTrainLiveStatus(
        { number: "15065", date: "2026-11-14", clientKey: "c1" },
        { apiKey: TEST_FAKE_API_KEY, fetchFn: notRunningFetch, quotaState }
      ),
    (err) => {
      assert.ok(err instanceof RailRadarServiceError);
      assert.equal(err.code, "TRAIN_NOT_RUNNING");
      assert.equal(err.httpStatus, 422);
      assert.equal(err.details?.candidates[0]?.journeyDate, "2026-11-13");
      assert.deepEqual(err.details?.runDays, ["mon", "tue", "thu", "fri", "sun"]);
      return true;
    }
  );

  // 401 never exposes secret key
  const authFetch = async () =>
    createJsonResponse(
      {
        success: false,
        error: { code: "UNAUTHORIZED", message: `Bad key ${TEST_FAKE_API_KEY}` },
      },
      401
    );

  await assert.rejects(
    () =>
      getTrainLiveStatus(
        { number: "12951", date: "2026-11-24", clientKey: "c2" },
        { apiKey: TEST_FAKE_API_KEY, fetchFn: authFetch, quotaState }
      ),
    (err) =>
      err instanceof RailRadarServiceError &&
      err.code === "UPSTREAM_AUTH_ERROR" &&
      err.httpStatus === 502 &&
      !err.message.includes(TEST_FAKE_API_KEY)
  );

  // 429 monthly exhaustion short-circuits subsequent calls
  let quotaCalls = 0;
  const quotaFetch = async () => {
    quotaCalls += 1;
    return createJsonResponse(
      { success: false, error: { code: "TOO_MANY_REQUESTS", message: "Quota hit" } },
      429,
      { "X-RateLimit-Remaining-Month": "0" }
    );
  };

  await assert.rejects(
    () =>
      getTrainLiveStatus(
        { number: "12952", date: "2026-11-24", clientKey: "c3" },
        { apiKey: TEST_FAKE_API_KEY, fetchFn: quotaFetch, quotaState }
      ),
    (err) => err instanceof RailRadarServiceError && err.code === "QUOTA_EXCEEDED"
  );
  await assert.rejects(
    () =>
      searchTrains(
        { query: "12952", clientKey: "c3" },
        { apiKey: TEST_FAKE_API_KEY, fetchFn: quotaFetch, quotaState }
      ),
    (err) => err instanceof RailRadarServiceError && err.code === "QUOTA_EXCEEDED"
  );
  assert.equal(quotaCalls, 1);
});

test("handleTrainSearchGet and handleTrainLiveGet return clean HTTP statuses, headers, and zero secrets", async () => {
  const quotaState = createQuotaState({ devBudgetLimit: 5 });

  // Search 400 + 200
  const blankRequest = new NextRequest("http://localhost:3000/api/trains/search?q=%20");
  const blankResponse = await handleTrainSearchGet(blankRequest, {
    apiKey: TEST_FAKE_API_KEY,
    quotaState,
  });
  assert.equal(blankResponse.status, 400);

  // Live 400 on invalid train number and invalid date before hitting fetch
  const invalidNumRes = await handleTrainLiveGet(
    new NextRequest("http://localhost:3000/api/trains/bad!/live?date=2026-11-24"),
    "bad!",
    { apiKey: TEST_FAKE_API_KEY, quotaState }
  );
  assert.equal(invalidNumRes.status, 400);
  assert.equal((await invalidNumRes.json()).error.code, "INVALID_TRAIN_NUMBER");

  const invalidDateRes = await handleTrainLiveGet(
    new NextRequest("http://localhost:3000/api/trains/12951/live?date=2026-02-30"),
    "12951",
    { apiKey: TEST_FAKE_API_KEY, quotaState }
  );
  assert.equal(invalidDateRes.status, 400);
  assert.equal((await invalidDateRes.json()).error.code, "INVALID_DATE");

  // Live 200 preserving leading-zero string train number
  const okLiveRes = await handleTrainLiveGet(
    new NextRequest("http://localhost:3000/api/trains/02951/live?date=2026-11-24"),
    "02951",
    {
      apiKey: TEST_FAKE_API_KEY,
      quotaState,
      fetchFn: async () =>
        createJsonResponse(
          buildSampleLiveEnvelope({
            trainNumber: "02951",
            train: {
              number: "02951",
              name: "Mumbai Central - New Delhi Special",
              source: { code: "MMCT", name: "Mumbai Central" },
              destination: { code: "NDLS", name: "New Delhi" },
              runDays: ["mon", "wed"],
              distance: 1386,
            },
          })
        ),
    }
  );
  assert.equal(okLiveRes.status, 200);
  assert.equal(okLiveRes.headers.get("cache-control"), "private, no-store");
  const text = await okLiveRes.text();
  assert.equal(text.includes(TEST_FAKE_API_KEY), false);
  const body = JSON.parse(text);
  assert.equal(body.trainNumber, "02951");
  assert.equal(body.stops.length, 4);
});

test("buildDemoJourneyFixture builds explicitly labeled demo fixtures without network calls", () => {
  const fixedNowMs = Date.parse("2026-11-25T02:00:00+05:30");
  const running = buildDemoJourneyFixture("running", "12951", "2026-11-24", fixedNowMs);
  assert.ok(running);
  assert.equal(running.isDemo, true);
  assert.equal(running.freshnessTier, "recent");
  assert.equal(running.progress.currentPositionStatus, "departed");
  assert.equal(running.progress.segmentProgress, 0.5);
  assert.equal(running.routeGeometry?.hasValidTrackGeometry, true);

  const stale = buildDemoJourneyFixture("stale", "12951", "2026-11-24");
  assert.ok(stale);
  assert.equal(stale.isDemo, true);
  assert.equal(stale.isStale, true);
  assert.equal(stale.freshnessTier, "stale");

  const outdated = buildDemoJourneyFixture("outdated", "12951", "2026-11-24");
  assert.ok(outdated);
  assert.equal(outdated.freshnessTier, "outdated");
  assert.equal(outdated.isStale, true);

  const diverted = buildDemoJourneyFixture("diverted", "12951", "2026-11-24");
  assert.ok(diverted);
  assert.equal(diverted.routeGeometry?.isDivertedRoute, true);

  const schematic = buildDemoJourneyFixture("schematic", "12951", "2026-11-24");
  assert.ok(schematic);
  assert.equal(schematic.routeGeometry?.hasValidTrackGeometry, false);
  assert.equal(schematic.routeGeometry?.hasSchematicFallback, true);

  const missing = buildDemoJourneyFixture("missing-location", "12951", "2026-11-24");
  assert.ok(missing);
  assert.equal(missing.isDemo, true);
  assert.equal(missing.progress.completionPercent, null);
  assert.equal(missing.delayMinutes, null);

  const cancelled = buildDemoJourneyFixture("cancelled", "12951", "2026-11-24");
  assert.ok(cancelled);
  assert.equal(cancelled.isDemo, true);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(buildDemoJourneyFixture("unknown", "12951", "2026-11-24"), null);
});

test("provisional telemetry freshness thresholds enforce Recent (0-120s), Stale (>120s-600s), Outdated (>600s), and Unknown", () => {
  const baseMs = Date.parse("2026-11-25T02:00:00+05:30");

  // 45s old -> Recent
  const recent = getObservationFreshness(
    new Date(baseMs - 45_000).toISOString(),
    "running",
    baseMs
  );
  assert.equal(recent.freshnessTier, "recent");
  assert.equal(recent.observationAgeSeconds, 45);
  assert.equal(recent.isStale, false);

  // Exact boundary 120s -> Recent
  assert.equal(
    getObservationFreshness(new Date(baseMs - 120_000).toISOString(), "running", baseMs)
      .freshnessTier,
    "recent"
  );

  // 121s..600s -> Stale
  const stale = getObservationFreshness(
    new Date(baseMs - 180_000).toISOString(),
    "running",
    baseMs
  );
  assert.equal(stale.freshnessTier, "stale");
  assert.equal(stale.isStale, true);

  // >600s -> Outdated
  const outdated = getObservationFreshness(
    new Date(baseMs - 650_000).toISOString(),
    "running",
    baseMs
  );
  assert.equal(outdated.freshnessTier, "outdated");
  assert.equal(outdated.isStale, true);

  // Missing or invalid -> unknown
  assert.equal(getObservationFreshness(null, "running", baseMs).freshnessTier, "unknown");
  assert.equal(
    getObservationFreshness("not-a-timestamp", "running", baseMs).freshnessTier,
    "unknown"
  );

  // Non-running statuses stay unknown freshness and non-stale
  const completed = getObservationFreshness(
    new Date(baseMs - 900_000).toISOString(),
    "completed",
    baseMs
  );
  assert.equal(completed.freshnessTier, "unknown");
  assert.equal(completed.isStale, false);
});

test("geospatial validators reject invalid/swapped coordinates, preserve geometry gaps, and match train identity", () => {
  // WGS84 range and swapped India coordinate checks
  assert.equal(isValidLngLatTuple(77.2197, 28.6428), true);
  assert.equal(isValidLngLatTuple(190, 28.6), false);
  assert.equal(isValidLngLatTuple(77.2, 95), false);
  // Swapped India coordinates [lat, lng] in [lng, lat] GeoJSON slot must be rejected
  assert.equal(isValidLngLatTuple(19.07, 72.87), false);

  // Train number mismatch rejects geometry attachment cleanly
  const mismatch = validateUpstreamRouteGeometry({
    rawRouteContainer: {
      trainNumber: "99999",
      geojson: {
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: [
            [72.8195, 18.969],
            [77.2197, 28.6428],
          ],
        },
      },
    },
    expectedTrainNumber: "12951",
    source: "provider-live",
    scope: "scheduled",
    isDivertedRoute: false,
  });
  assert.equal(mismatch.trainNumberMatches, false);
  assert.equal(mismatch.geometry, null);

  // MultiLineString preserves gaps without stitching
  const multi = validateUpstreamRouteGeometry({
    rawRouteContainer: {
      trainNumber: "12951",
      geojson: {
        type: "Feature",
        geometry: {
          type: "MultiLineString",
          coordinates: [
            [
              [72.8195, 18.969],
              [72.8407, 21.2049],
            ],
            [
              [75.8573, 25.2232],
              [77.2197, 28.6428],
            ],
          ],
        },
      },
    },
    expectedTrainNumber: "12951",
    source: "provider-live",
    scope: "scheduled",
    isDivertedRoute: false,
  });
  assert.ok(multi.geometry);
  assert.equal(multi.geometry.type, "MultiLineString");
  assert.equal(multi.geometry.segmentCount, 2);
  assert.equal(multi.geometry.hasGeometryGaps, true);

  // Google polyline decoding sanity (2 points along Western corridor)
  const decoded = decodeGooglePolyline("_p~iF~ps|U_ulLnnqC");
  assert.equal(Array.isArray(decoded), true);
  assert.equal(decoded.length, 2);
});

test("computeJourneyMapData slices track via Turf segmentProgress and anchors honestly without full-route guessing", () => {
  // 1. Running with valid track + segmentProgress between KOTA -> SWM
  const running = buildDemoJourneyFixture("running", "12951", "2026-11-24");
  const runningMap = computeJourneyMapData(running);
  assert.equal(runningMap.hasValidTrackGeometry, true);
  assert.equal(runningMap.hasSchematicFallback, false);
  assert.ok(runningMap.trainPosition);
  assert.equal(runningMap.trainPosition.sourceMode, "segment-progress");
  assert.equal(runningMap.trainPosition.isStaleFrozen, false);
  assert.equal(runningMap.completedLines.features.length > 0, true);
  assert.equal(runningMap.remainingLines.features.length > 0, true);
  assert.ok(runningMap.bounds);

  // 2. Stale freezes train marker motion
  const stale = buildDemoJourneyFixture("stale", "12951", "2026-11-24");
  const staleMap = computeJourneyMapData(stale);
  assert.ok(staleMap.trainPosition);
  assert.equal(staleMap.trainPosition.isStaleFrozen, true);

  // 3. Missing coordinates/location omits train marker rather than guessing
  const missing = buildDemoJourneyFixture("missing-location", "12951", "2026-11-24");
  const missingMap = computeJourneyMapData(missing);
  assert.equal(missingMap.trainPosition, null);

  // 4. Missing geometry uses explicit schematic connector fallback
  const schematic = buildDemoJourneyFixture("schematic", "12951", "2026-11-24");
  const schematicMap = computeJourneyMapData(schematic);
  assert.equal(schematicMap.hasValidTrackGeometry, false);
  assert.equal(schematicMap.hasSchematicFallback, true);
  assert.equal(
    schematicMap.schematicCompletedLines.features.length +
      schematicMap.schematicRemainingLines.features.length >
      0,
    true
  );

  // 5. Off-route provider coordinate is not forced onto scheduled track
  const nowMs = Date.parse("2026-11-25T02:00:00+05:30");
  const divertedEnvelope = buildSampleLiveEnvelope({
    lastUpdatedAt: new Date(nowMs - 20_000).toISOString(),
    currentLocation: {
      stationCode: "KOTA",
      stationName: "Kota Jn",
      sequence: 6,
      status: "departed",
      isHalt: true,
      isDiverted: true,
      // Coordinates deliberately ~95 km east of scheduled KOTA-SWM corridor
      coordinates: { lat: 25.4, lng: 77.2 },
      distanceFromOriginKm: 950,
    },
    geometry: {
      trainNumber: "12951",
      format: "geojson",
      geojson: {
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: [
            [72.8195, 18.969],
            [75.8573, 25.2232],
            [76.3571, 26.0173],
            [77.2197, 28.6428],
          ],
        },
      },
    },
  });
  const parsedDiverted = parseRailRadarLiveResponse(divertedEnvelope, { nowMs });
  const divertedMap = computeJourneyMapData(parsedDiverted);
  assert.ok(divertedMap.trainPosition);
  assert.equal(divertedMap.trainPosition.offRouteWarning, true);
  assert.equal(divertedMap.trainPosition.lng, 77.2);
  assert.equal(divertedMap.trainPosition.lat, 25.4);
});

test("route geometry endpoint shares quota controls, caches responses, and handles diversion polyline parsing", async () => {
  const quotaState = createQuotaState({ devBudgetLimit: 2 });
  let fetchCalls = 0;

  const mockFetch = async () => {
    fetchCalls += 1;
    return createJsonResponse({
      success: true,
      data: {
        trainNumber: "12951",
        format: "geojson",
        geojson: {
          type: "Feature",
          properties: { trainNumber: "12951" },
          geometry: {
            type: "LineString",
            coordinates: [
              [72.8195, 18.969],
              [75.8573, 25.2232],
              [77.2197, 28.6428],
            ],
          },
        },
        stops: [
          { sequence: 1, code: "MMCT", name: "Mumbai Central", lat: 18.969, lng: 72.8195 },
          { sequence: 9, code: "NDLS", name: "New Delhi", lat: 28.6428, lng: 77.2197 },
        ],
      },
    });
  };

  const r1 = await getTrainRouteGeometry(
    { number: "12951", clientKey: "map-user" },
    { apiKey: TEST_FAKE_API_KEY, fetchFn: mockFetch, quotaState }
  );
  assert.equal(r1.trainNumber, "12951");
  assert.equal(r1.geometry?.type, "LineString");
  assert.equal(r1.stops.length, 2);
  assert.equal(r1.cached, false);

  const r2 = await handleTrainRouteGet(
    new NextRequest("http://localhost:3000/api/trains/12951/route"),
    "12951",
    { apiKey: TEST_FAKE_API_KEY, fetchFn: mockFetch, quotaState }
  );
  assert.equal(r2.status, 200);
  assert.equal(fetchCalls, 1);

  // Invalid train number blocked before fetch
  const badRouteRes = await handleTrainRouteGet(
    new NextRequest("http://localhost:3000/api/trains/bad!/route"),
    "bad!",
    { apiKey: TEST_FAKE_API_KEY, quotaState }
  );
  assert.equal(badRouteRes.status, 400);

  // Schema check on route parser rejects mismatched payload
  assert.throws(
    () =>
      parseRailRadarRouteResponse(
        {
          success: true,
          data: {
            trainNumber: "99999",
            format: "geojson",
            geojson: {
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: [
                  [72.8, 18.9],
                  [77.2, 28.6],
                ],
              },
            },
          },
        },
        "12951"
      ),
    UpstreamSchemaError
  );
});

test("dense (100-stop) and estimated demo fixtures enforce coherent timestamps and progressive station metadata", () => {
  // Date-relative coherent snapshot when nowMs is omitted
  const decRun = buildDemoJourneyFixture("running", "12951", "2026-12-01");
  assert.ok(decRun);
  assert.equal(decRun.departureDate, "2026-12-01");
  assert.ok(decRun.lastUpdatedAt?.startsWith("2026-12-02"));
  assert.ok(decRun.stops[0].scheduledDeparture?.startsWith("2026-12-01"));
  assert.equal(decRun.freshnessTier, "recent");

  // Dense fixture (~100 stops, 11 halts, terminal NZM close to NDLS)
  const dense = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  assert.ok(dense);
  assert.equal(dense.isDemo, true);
  assert.equal(dense.stops.length, 100);
  const halts = dense.stops.filter((s) => s.isHalt);
  assert.equal(halts.length, 11);
  assert.equal(halts.at(-2)?.stationCode, "NZM");
  assert.equal(halts.at(-1)?.stationCode, "NDLS");
  assert.equal(dense.stops.every((s) => s.coordinates !== null), true);

  const denseMap = computeJourneyMapData(dense);
  assert.equal(denseMap.hasValidTrackGeometry, true);
  assert.equal(denseMap.stationPoints.length, 100);
  assert.equal(denseMap.stationPoints.filter((p) => p.isNextHalt).length, 1);
  assert.ok(denseMap.trainPosition);
  assert.equal(denseMap.trainPosition.positionKind, "provider-reported");

  // Estimated fixture
  const estimated = buildDemoJourneyFixture("estimated", "12951", "2026-11-24");
  assert.ok(estimated);
  assert.equal(estimated.trackingMode, "simulated");
  const estimatedMap = computeJourneyMapData(estimated);
  assert.ok(estimatedMap.trainPosition);
  assert.equal(estimatedMap.trainPosition.positionKind, "estimated");

  // Progressive station visibility filters
  const progressive = buildStationFilterExpressions(false);
  const showAll = buildStationFilterExpressions(true);
  assert.notDeepEqual(progressive.dotFilter, showAll.dotFilter);
  assert.deepEqual(showAll.dotFilter, ["boolean", true]);
  assert.ok(STATION_VISIBILITY_ZOOM_THRESHOLDS.haltsMinZoom > 5);
  assert.ok(
    STATION_VISIBILITY_ZOOM_THRESHOLDS.allStationsMinZoom >
      STATION_VISIBILITY_ZOOM_THRESHOLDS.haltsMinZoom
  );
});

test("provenance labels, basemap theme updater, and isolated dashboard/fullscreen camera helpers behave safely", () => {
  const realTimeSource = getTelemetrySourceLabel({
    isDemo: false,
    isLive: true,
    trackingMode: "real-time",
  });
  assert.equal(realTimeSource.label, "Real-time provider feed");
  assert.equal(realTimeSource.label.includes("GPS"), false);

  const simSource = getTelemetrySourceLabel({
    isDemo: false,
    isLive: false,
    trackingMode: "simulated",
  });
  assert.equal(simSource.label, "Estimated schedule feed");

  assert.equal(
    formatPositionProvenanceLabel("provider-reported", 122),
    "Provider-reported · 122 km/h"
  );
  assert.equal(
    formatPositionProvenanceLabel("estimated", 110),
    "Estimated position · ~110 km/h"
  );
  assert.equal(
    formatPositionProvenanceLabel("last-reported", 0),
    "Last reported position"
  );
  assert.equal(formatMapLegendTrainLabel("estimated"), "Estimated position");
  assert.equal(classifyTrainPositionProvenance(buildDemoJourneyFixture("stale", "12951", "2026-11-24")), "last-reported");

  // Camera isolation between dashboard and fullscreen contexts
  const dashKey = getCameraStorageKey("12951", "2026-11-24", "dashboard");
  const fullKey = getCameraStorageKey("12951", "2026-11-24", "fullscreen");
  assert.notEqual(dashKey, fullKey);

  // Unadjusted camera resets to null when viewport proportions change materially
  const unadjustedDesktop = {
    lng: 77.5,
    lat: 25.5,
    zoom: 5.9,
    bearing: 0,
    pitch: 0,
    followTrain: false,
    userAdjusted: false,
    viewportWidth: 870,
    viewportHeight: 620,
  };
  assert.equal(resolveCompatibleCameraState(unadjustedDesktop, 343, 400), null);

  // Intentional zoomed camera scales down smoothly when container shrinks
  const zoomedDesktop = { ...unadjustedDesktop, zoom: 7.5, userAdjusted: true };
  const adapted = resolveCompatibleCameraState(zoomedDesktop, 343, 400);
  assert.ok(adapted);
  assert.ok(adapted.zoom < 7.5);
  assert.ok(adapted.zoom >= 2);

  // buildFullscreenMapHref only includes camera params if user adjusted camera or enabled follow
  const autoHref = buildFullscreenMapHref("12951", "2026-11-24", {
    demoScenario: "dense",
    camera: unadjustedDesktop,
  });
  assert.equal(autoHref, "/journey/12951/2026-11-24/map?demo=dense");

  const customHref = buildFullscreenMapHref("12951", "2026-11-24", {
    demoScenario: "dense",
    camera: zoomedDesktop,
  });
  assert.equal(customHref.includes("zoom=7.5"), true);

  // Basemap theme updater safely updates existing style layers
  const updatedProps = [];
  const fakeMap = {
    getLayer: (id) => id === "Background" || id === "Water" || id === "City labels",
    setPaintProperty: (id, prop, val) => updatedProps.push([id, prop, val]),
  };
  const count = applyDarkNavyBasemapTheme(fakeMap);
  assert.ok(count >= 4);
  assert.equal(
    updatedProps.some(([id, , val]) => id === "Water" && val === DARK_NAVY_BASEMAP_PALETTE.water),
    true
  );
});

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function createMockEventTarget() {
  const listeners = new Set();
  return {
    addEventListener(type, fn) {
      if (type === "storage") listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "storage") listeners.delete(fn);
    },
    emitStorage(event) {
      for (const fn of listeners) fn(event);
    },
  };
}

test("saved trains storage handles favourites, recents, limits, leading zeros, invalid JSON, fallback, reload, cross-tab sync, and demo isolation", () => {
  const backing = createMemoryStorage();
  const events = createMockEventTarget();
  let tick = Date.parse("2026-11-25T08:30:00Z");

  const storeA = createSavedTrainsStore({
    scope: "default",
    storage: backing,
    eventTarget: events,
    now: () => (tick += 1000),
  });

  // 1. Add, duplicate prevention, leading-zero preservation, and remove/restore
  const leadingZero = {
    number: "02951",
    name: "Special Tejas Express",
    originCode: "MMCT",
    originName: "Mumbai Central",
    destinationCode: "NDLS",
    destinationName: "New Delhi",
    runDays: ["mon", "wed", "fri"],
  };
  const added1 = storeA.addFavourite(leadingZero);
  assert.equal(added1.ok, true);
  assert.equal(added1.record.number, "02951");
  assert.equal(storeA.isFavourite("02951"), true);
  assert.equal(storeA.isFavourite("2951"), false);

  // Duplicate add updates rather than duplicating
  const dup = storeA.addFavourite({ ...leadingZero, name: "Special Tejas SF" });
  assert.equal(dup.ok, true);
  assert.equal(dup.action, "updated");
  assert.equal(storeA.getSnapshot().favourites.length, 1);
  assert.equal(storeA.getSnapshot().favourites[0].name, "Special Tejas SF");

  // Toggle remove & restore
  const removed = storeA.toggleFavourite(leadingZero);
  assert.equal(removed.ok, true);
  assert.equal(removed.action, "removed");
  assert.equal(storeA.getSnapshot().favourites.length, 0);

  const restored = storeA.addFavourite(removed.record, {
    savedAt: removed.record.savedAt,
  });
  assert.equal(restored.ok, true);
  assert.equal(storeA.getSnapshot().favourites.length, 1);

  // Verify zero telemetry / geometry / sensitive fields are stored
  const rawStoredFavs = JSON.parse(
    backing.getItem(SAVED_TRAINS_STORAGE_KEYS.default.favourites)
  );
  assert.equal(rawStoredFavs.version, 1);
  assert.deepEqual(Object.keys(rawStoredFavs.items[0]).sort(), [
    "destinationCode",
    "destinationName",
    "name",
    "number",
    "originCode",
    "originName",
    "runDays",
    "savedAt",
  ]);

  // 2. Maximum favourite limit (50)
  for (let i = 1; i < MAX_FAVOURITE_TRAINS; i++) {
    const res = storeA.addFavourite({
      number: String(10000 + i),
      name: `Express ${i}`,
    });
    assert.equal(res.ok, true);
  }
  assert.equal(storeA.getSnapshot().favourites.length, MAX_FAVOURITE_TRAINS);
  const overFavLimit = storeA.addFavourite({
    number: "99999",
    name: "Overflow Train",
  });
  assert.equal(overFavLimit.ok, false);
  assert.equal(overFavLimit.reason, "limit_exceeded");

  // 3. Recent search ordering, max limit (10), invalid date rejection, individual remove & clear
  const badDateRecent = storeA.recordRecent({
    ...leadingZero,
    departureDate: "2026-02-30",
  });
  assert.equal(badDateRecent.ok, false);

  for (let i = 0; i < 12; i++) {
    const rec = storeA.recordRecent({
      number: i === 0 ? "02951" : String(20000 + i),
      name: `Recent Train ${i}`,
      originCode: "MMCT",
      destinationCode: "NDLS",
      departureDate: "2026-11-24",
    });
    assert.equal(rec.ok, true);
  }
  assert.equal(storeA.getSnapshot().recents.length, MAX_RECENT_SEARCHES);
  // 02951 was pushed first, so it rotated out once 12 unique items arrived; re-recording puts it at top
  storeA.recordRecent({ ...leadingZero, departureDate: "2026-11-25" });
  assert.equal(storeA.getSnapshot().recents[0].number, "02951");
  assert.equal(storeA.getSnapshot().recents[0].lastDepartureDate, "2026-11-25");

  // Reload persistence: new store reading same backing storage retains all records
  const storeReloaded = createSavedTrainsStore({
    scope: "default",
    storage: backing,
    eventTarget: null,
  });
  assert.equal(storeReloaded.getSnapshot().favourites.length, MAX_FAVOURITE_TRAINS);
  assert.equal(storeReloaded.getSnapshot().recents.length, MAX_RECENT_SEARCHES);
  assert.equal(storeReloaded.getSnapshot().recents[0].number, "02951");

  // 4. Cross-tab synchronization via storage event
  let syncNotifications = 0;
  const unsubscribe = storeA.subscribe(() => {
    syncNotifications += 1;
  });
  backing.setItem(
    SAVED_TRAINS_STORAGE_KEYS.default.recents,
    JSON.stringify({ version: 1, items: [] })
  );
  events.emitStorage({
    key: SAVED_TRAINS_STORAGE_KEYS.default.recents,
    storageArea: backing,
  });
  assert.equal(syncNotifications, 1);
  assert.equal(storeA.getSnapshot().recents.length, 0);
  unsubscribe();

  // 5. Invalid stored JSON and schema version mismatch degrade safely
  backing.setItem(SAVED_TRAINS_STORAGE_KEYS.default.favourites, "{corrupted-json");
  backing.setItem(
    SAVED_TRAINS_STORAGE_KEYS.default.recents,
    JSON.stringify({ version: 99, items: [{ number: "12951", name: "Old" }] })
  );
  const recovered = createSavedTrainsStore({ scope: "default", storage: backing });
  assert.equal(recovered.getSnapshot().favourites.length, 0);
  assert.equal(recovered.getSnapshot().recents.length, 0);

  // 6. Unavailable localStorage + QuotaExceededError fallback works in-memory
  const memoryStore = createSavedTrainsStore({ scope: "default", storage: null });
  assert.equal(memoryStore.getSnapshot().storageAvailable, false);
  const memAdd = memoryStore.addFavourite({ number: "12002", name: "Shatabdi" });
  assert.equal(memAdd.ok, true);
  assert.equal(memAdd.persistedToLocalStorage, false);
  assert.equal(memoryStore.getSnapshot().favourites.length, 1);

  const throwingQuotaStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => {},
  };
  const quotaStore = createSavedTrainsStore({
    scope: "default",
    storage: throwingQuotaStorage,
  });
  const qRes = quotaStore.recordRecent({
    number: "12002",
    name: "Bhopal Shatabdi",
    departureDate: "2026-11-25",
  });
  assert.equal(qRes.ok, true);
  assert.equal(qRes.persistedToLocalStorage, false);
  assert.equal(quotaStore.getSnapshot().recents.length, 1);

  // 7. Demo isolation: demo writes never touch real storage keys
  const sharedBacking = createMemoryStorage();
  const realStore = createSavedTrainsStore({ scope: "default", storage: sharedBacking });
  const demoStore = createSavedTrainsStore({ scope: "demo", storage: sharedBacking });

  realStore.addFavourite({ number: "12951", name: "Rajdhani" });
  demoStore.addFavourite({ number: "09999", name: "Demo Special" });
  demoStore.recordRecent({
    number: "09999",
    name: "Demo Special",
    departureDate: "2026-11-24",
  });

  assert.deepEqual(
    realStore.getSnapshot().favourites.map((f) => f.number),
    ["12951"]
  );
  assert.equal(realStore.getSnapshot().recents.length, 0);
  assert.deepEqual(
    demoStore.getSnapshot().favourites.map((f) => f.number),
    ["09999"]
  );
  assert.equal(demoStore.getSnapshot().recents.length, 1);

  // 8. Demo search catalog includes leading-zero trains offline
  const demoSearch = buildDemoSearchResults("02951");
  assert.equal(demoSearch.length, 1);
  assert.equal(demoSearch[0].number, "02951");

  storeA.dispose();
  storeReloaded.dispose();
  recovered.dispose();
  memoryStore.dispose();
  quotaStore.dispose();
  realStore.dispose();
  demoStore.dispose();
});

test("journey analytics handles signed delays, peak, recovery, gaps, segmentation, halts, durations, invalid distance, repeated codes, and stale/cancelled/completed runs", async () => {
  // 1. Dense fixture: negative early arrival (-2m), buildup, peak (+18m at BRC), recovery (-7m BRC->RTM), observed vs estimated split, 89 pass-throughs excluded from halts
  const dense = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const denseAnalytics = computeJourneyAnalytics(dense);
  assert.equal(denseAnalytics.halts.totalScheduledHalts, 11);
  assert.equal(denseAnalytics.halts.passThroughCount, 89);
  assert.equal(denseAnalytics.highestObservedDelay?.stationCode, "BRC");
  assert.equal(denseAnalytics.highestObservedDelay?.delayMinutes, 18);
  assert.equal(denseAnalytics.bestObservedDelay?.stationCode, "BVI");
  assert.equal(denseAnalytics.bestObservedDelay?.delayMinutes, -2);
  assert.equal(denseAnalytics.largestObservedDelayRecovery?.fromCode, "BRC");
  assert.equal(denseAnalytics.largestObservedDelayRecovery?.toCode, "RTM");
  assert.equal(denseAnalytics.largestObservedDelayRecovery?.deltaMinutes, -7);
  assert.equal(denseAnalytics.largestObservedDelayIncrease?.fromCode, "VAPI");
  assert.equal(denseAnalytics.largestObservedDelayIncrease?.toCode, "ST");
  assert.equal(denseAnalytics.largestObservedDelayIncrease?.deltaMinutes, 8);
  assert.equal(denseAnalytics.chartPoints[0].eventType, "departure");
  assert.equal(denseAnalytics.chartPoints[1].eventType, "arrival");
  assert.ok(denseAnalytics.chartSegments.some((s) => s.kind === "observed"));
  assert.ok(denseAnalytics.chartSegments.some((s) => s.kind === "estimated"));
  // Overnight scheduled duration: 17:00 Day 1 -> 08:32 Day 2 = 15h 32m = 932m
  assert.equal(denseAnalytics.durations.scheduledDurationMinutes, 932);
  assert.ok(denseAnalytics.durations.elapsedDurationMinutes > 600);
  assert.ok(denseAnalytics.speed.averageJourneySpeedIncludingStopsKmh > 0);
  assert.ok(denseAnalytics.distance.railwayTotalKm === 1388.9);
  assert.ok(denseAnalytics.distance.geometryTrackKm > 0);
  assert.equal(formatDurationCompact(932), "15h 32m");
  assert.equal(formatSignedDelay(-2), "2m early");

  // 2. Partial fixture: invalid zero distance -> null, missing gap at ST/RTM never interpolated, stale note retained alongside observed history
  const partial = buildDemoJourneyFixture("partial", "12951", "2026-11-24");
  const partialAnalytics = computeJourneyAnalytics(partial);
  assert.equal(partialAnalytics.distance.railwayTotalKm, null);
  assert.equal(partialAnalytics.distance.railwayCoveredKm, null);
  assert.equal(partialAnalytics.speed.averageJourneySpeedIncludingStopsKmh, null);
  assert.equal(partialAnalytics.halts.observedHaltDelaysCount, 3);
  assert.equal(partialAnalytics.halts.missingHaltDelaysCount, 2);
  assert.ok(partialAnalytics.stalenessNote?.includes("stale"));
  // Segment breaks around missing ST (index 2) and RTM (index 4): only 0->1 and 5->6 connect
  assert.deepEqual(
    partialAnalytics.chartSegments.map((s) => `${s.fromIndex}->${s.toIndex}`),
    ["0->1", "5->6"]
  );

  // 3. Cancelled fixture
  const cancelled = buildDemoJourneyFixture("cancelled", "12951", "2026-11-24");
  const cancelledAnalytics = computeJourneyAnalytics(cancelled);
  assert.equal(cancelledAnalytics.halts.remainingHalts, 0);
  assert.equal(cancelledAnalytics.durations.elapsedDurationMinutes, null);
  assert.equal(cancelledAnalytics.hasAnyChartValues, false);

  // 4. Repeated station codes keyed distinctly by sequence + completed journey + arrival/departure distinction
  const baseTime = Date.parse("2026-11-24T22:00:00+05:30");
  const completedEnvelope = buildSampleLiveEnvelope({
    status: "completed",
    lastUpdatedAt: "2026-11-25T08:36:00+05:30",
    route: [
      {
        sequence: 1,
        stationCode: "LOOP",
        stationName: "Loop Terminal",
        isHalt: true,
        status: "departed",
        scheduledDeparture: "2026-11-24T17:00:00+05:30",
        actualDeparture: "2026-11-24T17:00:00+05:30",
        provenance: "observed",
        delayDeparture: 0,
        distance: 0,
      },
      {
        sequence: 2,
        stationCode: "KOTA",
        stationName: "Kota Jn",
        isHalt: true,
        status: "departed",
        scheduledArrival: "2026-11-25T01:00:00+05:30",
        actualArrival: "2026-11-25T01:10:00+05:30",
        provenance: "observed",
        delayArrival: 10,
        delayDeparture: 14,
        distance: 500,
      },
      {
        sequence: 3,
        stationCode: "LOOP",
        stationName: "Loop Terminal",
        isHalt: true,
        status: "departed",
        scheduledArrival: "2026-11-25T08:30:00+05:30",
        actualArrival: "2026-11-25T08:34:00+05:30",
        provenance: "observed",
        delayArrival: 4,
        distance: 1000,
      },
    ],
  });
  const parsedCompleted = parseRailRadarLiveResponse(completedEnvelope, { nowMs: baseTime });
  const completedAnalytics = computeJourneyAnalytics(parsedCompleted);
  assert.equal(completedAnalytics.chartPoints[0].key, "1::LOOP");
  assert.equal(completedAnalytics.chartPoints[2].key, "3::LOOP");
  assert.equal(completedAnalytics.chartPoints[1].delayMinutes, 10); // arrival preferred over departure 14
  assert.equal(completedAnalytics.largestObservedDelayRecovery?.deltaMinutes, -6); // +10m at KOTA -> +4m at 3::LOOP
  assert.equal(completedAnalytics.durations.remainingEstimatedMinutes, 0);
  assert.equal(completedAnalytics.halts.remainingHalts, 0);

  // 5. Upstream guard blocks real fetch when RAILRADAR_DISABLE_UPSTREAM=1 without custom fetchFn
  const prevDisable = process.env.RAILRADAR_DISABLE_UPSTREAM;
  process.env.RAILRADAR_DISABLE_UPSTREAM = "1";
  try {
    await assert.rejects(
      () =>
        getTrainLiveStatus(
          { number: "12951", date: "2026-11-24", clientKey: "guard-test" },
          { apiKey: TEST_FAKE_API_KEY, quotaState: createQuotaState({ devBudgetLimit: 1 }) }
        ),
      (err) => err instanceof RailRadarServiceError && err.code === "BUDGET_EXCEEDED"
    );
  } finally {
    if (prevDisable === undefined) {
      delete process.env.RAILRADAR_DISABLE_UPSTREAM;
    } else {
      process.env.RAILRADAR_DISABLE_UPSTREAM = prevDisable;
    }
  }
});

test("analytics distance zeros, 0%/100% progress, diverted exclusion, insufficient vs none transitions, speed correspondence, and missing vs zero-delay points", () => {
  const baseMs = Date.parse("2026-11-24T17:30:00+05:30");

  // 1. Valid 0 km covered -> 0% progress, full distance remaining
  const originDepartureEnvelope = buildSampleLiveEnvelope({
    lastUpdatedAt: "2026-11-24T17:05:00+05:30",
    currentLocation: {
      stationCode: "MMCT",
      stationName: "Mumbai Central",
      sequence: 1,
      status: "departed",
      distanceFromOriginKm: 0,
    },
    train: {
      number: "12951",
      name: "Rajdhani",
      source: { code: "MMCT", name: "Mumbai Central" },
      destination: { code: "NDLS", name: "New Delhi" },
      distance: 1000,
    },
  });
  const parsedZeroCov = parseRailRadarLiveResponse(originDepartureEnvelope, { nowMs: baseMs });
  const zeroCovAnalytics = computeJourneyAnalytics(parsedZeroCov);
  assert.equal(parsedZeroCov.progress.distanceCoveredKm, 0);
  assert.equal(parsedZeroCov.progress.distanceRemainingKm, 1000);
  assert.equal(parsedZeroCov.progress.completionPercent, 0);
  assert.equal(zeroCovAnalytics.distance.railwayCoveredKm, 0);
  assert.equal(zeroCovAnalytics.distance.railwayRemainingKm, 1000);
  assert.equal(zeroCovAnalytics.distance.completionPercent, 0);

  // 2. Valid 0 km remaining -> 100% progress when covered == total
  const arrivedEnvelope = buildSampleLiveEnvelope({
    status: "running",
    lastUpdatedAt: "2026-11-25T08:30:00+05:30",
    currentLocation: {
      stationCode: "NDLS",
      stationName: "New Delhi",
      sequence: 9,
      status: "at-station",
      distanceFromOriginKm: 1000,
    },
    train: {
      number: "12951",
      name: "Rajdhani",
      source: { code: "MMCT", name: "Mumbai Central" },
      destination: { code: "NDLS", name: "New Delhi" },
      distance: 1000,
    },
  });
  const parsedFullCov = parseRailRadarLiveResponse(arrivedEnvelope, { nowMs: Date.parse("2026-11-25T08:30:20+05:30") });
  const fullCovAnalytics = computeJourneyAnalytics(parsedFullCov);
  assert.equal(fullCovAnalytics.distance.railwayCoveredKm, 1000);
  assert.equal(fullCovAnalytics.distance.railwayRemainingKm, 0);
  assert.equal(fullCovAnalytics.distance.completionPercent, 100);

  // 3. Invalid zero / negative total distance AND diverted completed run not forced to 100%
  const zeroTotalEnvelope = buildSampleLiveEnvelope({
    train: {
      number: "12951",
      name: "Rajdhani",
      source: { code: "MMCT", name: "Mumbai Central" },
      destination: { code: "NDLS", name: "New Delhi" },
      distance: 0,
    },
    route: [
      { sequence: 1, stationCode: "MMCT", stationName: "Mumbai Central", isHalt: true, status: "departed", distance: 0 },
      { sequence: 2, stationCode: "NDLS", stationName: "New Delhi", isHalt: true, status: "upcoming", distance: 0 },
    ],
  });
  const parsedZeroTotal = parseRailRadarLiveResponse(zeroTotalEnvelope, { nowMs: baseMs });
  const zeroTotalAnalytics = computeJourneyAnalytics(parsedZeroTotal);
  assert.equal(zeroTotalAnalytics.distance.railwayTotalKm, null);
  assert.equal(zeroTotalAnalytics.distance.completionPercent, null);

  const divertedCompletedEnvelope = buildSampleLiveEnvelope({
    status: "completed",
    currentLocation: {
      stationCode: "NDLS",
      stationName: "New Delhi",
      sequence: 9,
      status: "at-station",
      isDiverted: true,
    },
  });
  const parsedDivertedCompleted = parseRailRadarLiveResponse(divertedCompletedEnvelope, { nowMs: baseMs });
  assert.equal(parsedDivertedCompleted.progress.completionPercent, null);

  // 4. Insufficient comparable pairs (partial gaps) vs comparable pairs with NO recovery
  const partial = buildDemoJourneyFixture("partial", "12951", "2026-11-24");
  const partialAnalytics = computeJourneyAnalytics(partial);
  assert.equal(partialAnalytics.comparableObservedArrivalPairsCount, 0);
  assert.equal(partialAnalytics.delayBuildupStatus, "insufficient");
  assert.equal(partialAnalytics.delayRecoveryStatus, "insufficient");
  assert.equal(partialAnalytics.averageJourneySpeedIncludingStopsKmh, undefined); // lives on .speed
  assert.equal(partialAnalytics.speed.averageJourneySpeedIncludingStopsKmh, null);

  // Also test missing chart point vs real observed 0-minute delay on partial/custom route
  const runningNoRecoveryEnvelope = buildSampleLiveEnvelope({
    status: "running",
    isLive: true,
    trackingMode: "real-time",
    lastUpdatedAt: "2026-11-24T22:00:00+05:30",
    currentLocation: {
      stationCode: "BRC",
      stationName: "Vadodara Jn",
      sequence: 3,
      status: "departed",
      distanceFromOriginKm: 392.4,
    },
    train: {
      number: "12951",
      name: "Rajdhani",
      source: { code: "MMCT", name: "Mumbai Central" },
      destination: { code: "NDLS", name: "New Delhi" },
      distance: 1388.9,
    },
    route: [
      {
        sequence: 1,
        stationCode: "MMCT",
        stationName: "Mumbai Central",
        isHalt: true,
        status: "departed",
        scheduledDeparture: "2026-11-24T17:00:00+05:30",
        actualDeparture: "2026-11-24T17:00:00+05:30",
        provenance: "observed",
        delayDeparture: 0,
        distance: 0,
      },
      {
        sequence: 2,
        stationCode: "BVI",
        stationName: "Borivali",
        isHalt: true,
        status: "departed",
        scheduledArrival: "2026-11-24T17:22:00+05:30",
        actualArrival: "2026-11-24T17:22:00+05:30",
        provenance: "observed",
        delayArrival: 0,
        distance: 30.1,
      },
      {
        sequence: 3,
        stationCode: "BRC",
        stationName: "Vadodara Jn",
        isHalt: true,
        status: "departed",
        scheduledArrival: "2026-11-24T21:14:00+05:30",
        actualArrival: "2026-11-24T21:19:00+05:30",
        provenance: "observed",
        delayArrival: 5,
        distance: 392.4,
      },
      {
        sequence: 4,
        stationCode: "KOTA",
        stationName: "Kota Jn",
        isHalt: true,
        status: "upcoming",
        scheduledArrival: "2026-11-25T03:15:00+05:30",
        distance: 920.5,
      },
    ],
  });
  const parsedNoRec = parseRailRadarLiveResponse(runningNoRecoveryEnvelope, {
    nowMs: Date.parse("2026-11-24T22:00:30+05:30"),
  });
  const noRecAnalytics = computeJourneyAnalytics(parsedNoRec);
  assert.equal(noRecAnalytics.comparableObservedArrivalPairsCount, 1);
  assert.equal(noRecAnalytics.delayBuildupStatus, "detected");
  assert.equal(noRecAnalytics.delayRecoveryStatus, "none");
  assert.equal(noRecAnalytics.chartPoints[1].delayMinutes, 0);
  assert.equal(noRecAnalytics.chartPoints[1].dataKind, "observed");
  assert.equal(noRecAnalytics.chartPoints[3].delayMinutes, null);
  assert.equal(noRecAnalytics.chartPoints[3].dataKind, "missing");
  assert.ok(noRecAnalytics.speed.averageJourneySpeedIncludingStopsKmh !== null);

  // 5. Average speed omitted when anchor observation timestamp is newer than lastUpdatedAt (mismatched correspondence)
  const mismatchedSpeedEnvelope = buildSampleLiveEnvelope({
    ...runningNoRecoveryEnvelope.data,
    lastUpdatedAt: "2026-11-24T21:00:00+05:30", // older than BRC actualArrival 21:19 IST
  });
  const parsedMismatched = parseRailRadarLiveResponse(mismatchedSpeedEnvelope, {
    nowMs: Date.parse("2026-11-24T22:00:00+05:30"),
  });
  assert.equal(
    computeJourneyAnalytics(parsedMismatched).speed.averageJourneySpeedIncludingStopsKmh,
    null
  );

  // Also omitted on simulated/estimated runs
  const estimated = buildDemoJourneyFixture("estimated", "12951", "2026-11-24");
  assert.equal(
    computeJourneyAnalytics(estimated).speed.averageJourneySpeedIncludingStopsKmh,
    null
  );
});

function createSyntheticElevationGeoTiff({
  width = 8,
  height = 8,
  originX = 72.8,
  originY = 19.2,
  resX = 0.01,
  resY = -0.01,
  pixelIsArea = false,
  geographicCode = 4326,
  projectedCode,
  noData = -9999,
  values,
  samplesPerPixel = 1,
}) {
  const pixelCount = width * height * samplesPerPixel;
  const flat = new Float32Array(pixelCount);
  if (typeof values === "function") {
    for (let r = 0; r < height; r += 1) {
      for (let c = 0; c < width; c += 1) {
        flat[r * width + c] = values(r, c);
      }
    }
  } else if (Array.isArray(values) || values instanceof Float32Array) {
    for (let i = 0; i < pixelCount; i += 1) {
      flat[i] = values[i] ?? 0;
    }
  } else {
    flat.fill(120);
  }

  return writeGeoTiffArrayBuffer(flat, {
    width,
    height,
    BitsPerSample: new Array(samplesPerPixel).fill(32),
    SampleFormat: new Array(samplesPerPixel).fill(3),
    SamplesPerPixel: samplesPerPixel,
    ModelPixelScale: [resX, -resY, 0],
    ModelTiepoint: [0, 0, 0, originX, originY, 0],
    GTModelTypeGeoKey: projectedCode ? 1 : 2,
    GTRasterTypeGeoKey: pixelIsArea ? 1 : 2,
    ...(projectedCode
      ? { ProjectedCSTypeGeoKey: projectedCode }
      : { GeographicTypeGeoKey: geographicCode }),
    GDAL_NODATA: String(noData),
  });
}

function buildCompactElevationGeometry() {
  return {
    type: "LineString",
    coordinates: [
      [72.82, 19.12],
      [72.84, 19.14],
      [72.86, 19.16],
    ],
    bounds: [72.82, 19.12, 72.86, 19.16],
    totalDistanceKm: 6.1,
    pointCount: 3,
    isDivertedRoute: false,
    hasGeometryGaps: false,
  };
}

test("elevation corridor sampling preserves interval, order, MultiLineString gaps, adaptive cap, and fingerprint invariance", () => {
  const denseJourney = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const corridor = sampleValidatedRouteGeometry(
    denseJourney.routeGeometry.scheduledRoute,
    denseJourney.stops,
    denseJourney
  );

  assert.ok(corridor);
  assert.ok(corridor.points.length > 500 && corridor.points.length <= 2500);
  assert.equal(corridor.points[0].isOrigin, true);
  assert.equal(corridor.points[0].chainageKm, 0);
  assert.equal(corridor.points[corridor.points.length - 1].isDestination, true);

  for (let i = 1; i < corridor.points.length; i += 1) {
    assert.ok(
      corridor.points[i].chainageKm >= corridor.points[i - 1].chainageKm,
      "Sample chainage must remain strictly non-decreasing along corridor order"
    );
  }

  // Adaptive interval scaling caps huge multi-thousand-km routes at <= 2500 samples
  const megaGeometry = {
    type: "LineString",
    coordinates: [
      [68.0, 8.0],
      [92.0, 28.0],
    ],
    bounds: [68.0, 8.0, 92.0, 28.0],
    totalDistanceKm: 3400,
    pointCount: 2,
    isDivertedRoute: false,
    hasGeometryGaps: false,
  };
  const megaCorridor = sampleValidatedRouteGeometry(megaGeometry, []);
  assert.ok(megaCorridor);
  assert.ok(megaCorridor.points.length <= 2500);
  assert.ok(megaCorridor.samplingIntervalKm > 1.0);

  // MultiLineString preserves segment indices and marks disconnected jumps
  const multiGeom = {
    type: "MultiLineString",
    coordinates: [
      [
        [72.82, 19.12],
        [72.84, 19.14],
      ],
      [
        [75.8, 22.7],
        [75.82, 22.72],
      ],
    ],
    bounds: [72.82, 19.12, 75.82, 22.72],
    totalDistanceKm: 6.2,
    pointCount: 4,
    isDivertedRoute: false,
    hasGeometryGaps: true,
  };
  const multiCorridor = sampleValidatedRouteGeometry(multiGeom, []);
  assert.ok(multiCorridor);
  assert.ok(multiCorridor.points.some((p) => p.segmentIndex === 0));
  assert.ok(multiCorridor.points.some((p) => p.segmentIndex === 1));

  // Fingerprint stays identical when moving train telemetry updates, and changes when geometry shifts
  const fpA = computeGeometryFingerprint(denseJourney.routeGeometry.scheduledRoute);
  const movedJourney = {
    ...denseJourney,
    progress: {
      ...denseJourney.progress,
      distanceCoveredKm: (denseJourney.progress.distanceCoveredKm ?? 0) + 80,
    },
  };
  const fpB = computeGeometryFingerprint(movedJourney.routeGeometry.scheduledRoute);
  assert.equal(fpA, fpB);

  const alteredGeom = {
    ...denseJourney.routeGeometry.scheduledRoute,
    coordinates: [
      [
        denseJourney.routeGeometry.scheduledRoute.coordinates[0][0] + 0.05,
        denseJourney.routeGeometry.scheduledRoute.coordinates[0][1],
      ],
      ...denseJourney.routeGeometry.scheduledRoute.coordinates.slice(1),
    ],
  };
  assert.notEqual(computeGeometryFingerprint(alteredGeom), fpA);
});

test("geotiff pixel conversion, bilinear vs nearest sampling, NoData/zero/negative preservation, and invalid rasters", async () => {
  // 1. PixelIsPoint vs PixelIsArea fractional coordinates & negative lat sign
  const ptPx = geoCoordToFractionalPixel(
    { originX: 72.8, originY: 19.2, resX: 0.01, resY: -0.01, pixelIsArea: false },
    72.82,
    19.18
  );
  assert.ok(Math.abs(ptPx.col - 2) < 1e-6);
  assert.ok(Math.abs(ptPx.row - 2) < 1e-6);

  const areaPx = geoCoordToFractionalPixel(
    { originX: 72.8, originY: 19.2, resX: 0.01, resY: -0.01, pixelIsArea: true },
    72.825,
    19.175
  );
  assert.ok(Math.abs(areaPx.col - 2) < 1e-6);
  assert.ok(Math.abs(areaPx.row - 2) < 1e-6);

  // 2. Bilinear interpolation + 0m sea-level + negative depression (-42m) + NoData (-9999 -> null)
  const gridBuf = createSyntheticElevationGeoTiff({
    width: 4,
    height: 4,
    originX: 72.8,
    originY: 19.2,
    resX: 0.01,
    resY: -0.01,
    pixelIsArea: false,
    noData: -9999,
    values: [
      10, 20, 30, 40,
      0, 100, -42, -9999,
      50, 60, 70, 80,
      90, 100, 110, 120,
    ],
  });
  const decoded = await decodeAndValidateGeoTiff(gridBuf);
  assert.equal(decoded.crsCode, 4326);
  assert.equal(decoded.noDataValue, -9999);

  // Bilinear midway between 10,20,0,100 => (15 + 50)/2 = 32.5 -> 33m
  const mid = sampleRasterElevation(decoded, 72.805, 19.195, "bilinear");
  assert.equal(mid.inBounds, true);
  assert.equal(mid.elevationMeters, 33);

  // Valid 0m preserved exactly (not confused with null/NoData)
  const zeroSample = sampleRasterElevation(decoded, 72.8, 19.19, "nearest");
  assert.equal(zeroSample.elevationMeters, 0);

  // Valid negative land depression preserved (-42m)
  const negSample = sampleRasterElevation(decoded, 72.82, 19.19, "nearest");
  assert.equal(negSample.elevationMeters, -42);

  // True NoData becomes null (never coerced to 0m)
  const noDataSample = sampleRasterElevation(decoded, 72.83, 19.19, "nearest");
  assert.equal(noDataSample.inBounds, true);
  assert.equal(noDataSample.elevationMeters, null);

  // Out-of-bounds coordinate (>180 deg lng / outside tile extent) cleanly rejected
  const invalidLng = sampleRasterElevation(decoded, 190, 20, "bilinear");
  assert.equal(invalidLng.inBounds, false);
  assert.equal(invalidLng.elevationMeters, null);

  const outsideTile = sampleRasterElevation(decoded, 72.99, 19.19, "bilinear");
  assert.equal(outsideTile.inBounds, false);

  // 3. Corrupt TIFF header rejected
  await assert.rejects(
    decodeAndValidateGeoTiff(new TextEncoder().encode("<html>bad gateway</html>").buffer),
    (err) => err instanceof ElevationRasterError && err.code === "UNSUPPORTED_RASTER_FORMAT"
  );

  // 4. Projected CRS (e.g. EPSG:32643 UTM) rejected
  const utmBuf = createSyntheticElevationGeoTiff({ projectedCode: 32643 });
  await assert.rejects(
    decodeAndValidateGeoTiff(utmBuf),
    (err) => err instanceof ElevationRasterError && err.code === "UNSUPPORTED_RASTER_FORMAT"
  );

  // 5. Multi-band GeoTIFF rejected
  const multiBandBuf = createSyntheticElevationGeoTiff({ samplesPerPixel: 3 });
  await assert.rejects(
    decodeAndValidateGeoTiff(multiBandBuf),
    (err) => err instanceof ElevationRasterError && err.code === "UNSUPPORTED_RASTER_FORMAT"
  );
});

test("elevation cell partitioning enforces deduplication, request budget, and memory budget before HTTP fetches", () => {
  const clusteredPoints = Array.from({ length: 12 }, (_, idx) => ({
    index: idx,
    segmentIndex: 0,
    lng: 72.82 + idx * 0.002,
    lat: 19.12 + idx * 0.002,
    chainageKm: idx * 0.3,
    isOrigin: idx === 0,
    isDestination: idx === 11,
    disconnectedBefore: false,
  }));
  const plan = partitionSamplesIntoBoundedCells(clusteredPoints);
  assert.equal(plan.cells.length, 1, "Nearby points deduplicate into a single bounded cell");

  const dispersedPoints = Array.from({ length: 30 }, (_, idx) => ({
    index: idx,
    segmentIndex: 0,
    lng: 68 + idx * 1.6,
    lat: 10 + (idx % 2) * 3,
    chainageKm: idx * 180,
    isOrigin: idx === 0,
    isDestination: idx === 29,
    disconnectedBefore: false,
  }));
  assert.throws(
    () => partitionSamplesIntoBoundedCells(dispersedPoints, { maxRequests: 4 }),
    (err) => err instanceof ElevationBudgetError && err.code === "BUDGET_EXCEEDED"
  );

  assert.throws(
    () => partitionSamplesIntoBoundedCells(clusteredPoints, { maxCellMemoryBytes: 512 }),
    (err) => err instanceof ElevationBudgetError && err.code === "MEMORY_BUDGET_EXCEEDED"
  );
});

test("elevation service enforces auth/key safety, no retry on 429, NoData-only error, dedupe, and static cache reuse", async () => {
  const denseJourney = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const compactGeometry = buildCompactElevationGeometry();
  const sampleBuf = createSyntheticElevationGeoTiff({
    width: 12,
    height: 12,
    originX: 72.81,
    originY: 19.17,
    resX: 0.006,
    resY: -0.006,
    values: (r, c) => 40 + r * 12 + c * 8,
  });

  // 1. Missing credentials
  await assert.rejects(
    fetchBoundedCop90Cell(
      { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
      { apiKey: "   ", fetchFn: async () => new Response() }
    ),
    (err) => err instanceof ElevationServiceError && err.code === "MISSING_CREDENTIALS"
  );

  // 2. API key redacted on auth/upstream errors and no retries on 429
  let quotaCalls = 0;
  await assert.rejects(
    fetchBoundedCop90Cell(
      { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
      {
        apiKey: TEST_FAKE_API_KEY,
        fetchFn: async (input) => {
          quotaCalls += 1;
          assert.ok(String(input).includes(`API_Key=${encodeURIComponent(TEST_FAKE_API_KEY)}`));
          return new Response("Rate limited", { status: 429, headers: { "Retry-After": "45" } });
        },
      }
    ),
    (err) =>
      err instanceof ElevationServiceError &&
      err.code === "PROVIDER_QUOTA_EXCEEDED" &&
      err.retryAfterSeconds === 45 &&
      !err.message.includes(TEST_FAKE_API_KEY)
  );
  assert.equal(quotaCalls, 1, "Must fail fast on 429 without retrying");

  // 3. Timeout maps cleanly (both connection/header timeout and full-body download stall)
  await assert.rejects(
    fetchBoundedCop90Cell(
      { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
      {
        apiKey: TEST_FAKE_API_KEY,
        timeoutMs: 25,
        fetchFn: (_url, init) =>
          new Promise((_, reject) => {
            init.signal.addEventListener("abort", () => {
              const e = new Error("aborted");
              e.name = "AbortError";
              reject(e);
            });
          }),
      }
    ),
    (err) => err instanceof ElevationServiceError && err.code === "PROVIDER_TIMEOUT"
  );
  await assert.rejects(
    fetchBoundedCop90Cell(
      { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
      {
        apiKey: TEST_FAKE_API_KEY,
        timeoutMs: 25,
        fetchFn: async () => ({
          ok: true,
          status: 200,
          headers: new Headers(),
          arrayBuffer: () => new Promise(() => {}),
        }),
      }
    ),
    (err) => err instanceof ElevationServiceError && err.code === "PROVIDER_TIMEOUT"
  );

  // 4. NoData-only tiles produce explicit NODATA_ONLY error
  const noDataBuf = createSyntheticElevationGeoTiff({
    width: 12,
    height: 12,
    originX: 72.81,
    originY: 19.17,
    resX: 0.006,
    resY: -0.006,
    noData: -9999,
    values: () => -9999,
  });
  await assert.rejects(
    getRouteElevationProfile(
      { journey: denseJourney, geometryOverride: compactGeometry },
      {
        apiKey: TEST_FAKE_API_KEY,
        quotaState: createElevationQuotaState(),
        fetchFn: async () => new Response(noDataBuf, { status: 200 }),
      }
    ),
    (err) => err instanceof ElevationServiceError && err.code === "NODATA_ONLY"
  );

  // 5. Concurrent request deduplication + static cache hit when train telemetry moves
  const quotaState = createElevationQuotaState();
  let networkFetchCount = 0;
  const mockSuccessFetch = async () => {
    networkFetchCount += 1;
    await new Promise((r) => setTimeout(r, 10));
    return new Response(sampleBuf, { status: 200 });
  };

  const [first, second] = await Promise.all([
    getRouteElevationProfile(
      { journey: denseJourney, geometryOverride: compactGeometry },
      { apiKey: TEST_FAKE_API_KEY, quotaState, fetchFn: mockSuccessFetch }
    ),
    getRouteElevationProfile(
      { journey: denseJourney, geometryOverride: compactGeometry },
      { apiKey: TEST_FAKE_API_KEY, quotaState, fetchFn: mockSuccessFetch }
    ),
  ]);
  assert.equal(networkFetchCount, 1, "Concurrent duplicate profile requests must deduplicate");
  assert.equal(first.isSimulated, false);
  assert.ok(first.stats.highestSample && first.stats.lowestSample);
  assert.equal(
    second.stats.highestSample?.elevationMeters,
    first.stats.highestSample?.elevationMeters
  );
  assert.ok(
    first.stats.highestSample.elevationMeters >= first.stats.lowestSample.elevationMeters
  );

  // Cache key builder produces deterministic key independent of telemetry
  const keyA = buildElevationCacheKey({
    geometryRevision: "rev_1",
    dataset: "COP90",
    samplingIntervalKm: 1,
    algorithmVersion: "1",
    samplingMethod: "bilinear",
  });
  const keyB = buildElevationCacheKey({
    geometryRevision: "rev_1",
    dataset: "COP90",
    samplingIntervalKm: 1,
    algorithmVersion: "1",
    samplingMethod: "bilinear",
  });
  assert.equal(keyA, keyB);
  const keyC = buildElevationCacheKey({
    geometryRevision: "rev_1",
    dataset: "COP90",
    datasetVersion: "glo90-2021",
    samplingIntervalKm: 1,
    algorithmVersion: "1",
    samplingMethod: "nearest",
  });
  assert.notEqual(keyA, keyC, "Cache key must distinguish interpolation method and dataset version");

  const demoDenseElev = buildDemoElevationProfile(denseJourney, "dense");
  assert.equal(demoDenseElev.isSimulated, true);
  assert.ok(
    demoDenseElev.stats.highestSample &&
      demoDenseElev.stats.highestSample.elevationMeters >= 500
  );

  // Cache key does not depend on moving telemetry
  const telemetryUpdatedJourney = {
    ...denseJourney,
    progress: {
      ...denseJourney.progress,
      distanceCoveredKm: 4.5,
      coordinates: { lng: 72.85, lat: 19.15 },
    },
  };
  const third = await getRouteElevationProfile(
    { journey: telemetryUpdatedJourney, geometryOverride: compactGeometry },
    { apiKey: TEST_FAKE_API_KEY, quotaState, fetchFn: mockSuccessFetch }
  );
  assert.equal(networkFetchCount, 1, "Moving train telemetry must reuse static DEM cache");
  assert.equal(third.cached, true);
  assert.ok(third.stats.highestCoveredElevationMeters !== null);

  // 6. Substantially incomplete coverage (<50%) omits definitive corridor high/low
  const corridor = sampleValidatedRouteGeometry(compactGeometry, []);
  const mostlyMissingElevations = corridor.points.map((_, idx) => (idx === 0 ? 55 : null));
  const mostlyMissingKinds = corridor.points.map((_, idx) => (idx === 0 ? "sampled" : "nodata"));
  const incompleteProfile = buildStaticElevationProfile({
    trainNumber: "12951",
    departureDate: "2026-11-24",
    corridor,
    elevations: mostlyMissingElevations,
    dataKinds: mostlyMissingKinds,
    samplingMethod: "bilinear",
    verticalDatum: "EGM2008 geoid (COP90 specification, metres)",
    isSimulated: false,
    requestCountUsed: 1,
    estimatedRasterMemoryBytes: 1024,
  });
  assert.equal(incompleteProfile.stats.isSubstantiallyIncomplete, true);
  assert.equal(incompleteProfile.stats.highestSample?.elevationMeters, 55);
  assert.equal(incompleteProfile.stats.lowestSample?.elevationMeters, 55);
  assert.equal(incompleteProfile.stats.highestCoveredElevationMeters, null);
  assert.equal(incompleteProfile.stats.highestRemainingElevationMeters, null);

  // Stale journey telemetry surfaces 'last-reported' rather than live
  const staleJourney = buildDemoJourneyFixture("stale", "12951", "2026-11-24");
  const staleCorridor = sampleValidatedRouteGeometry(
    staleJourney.routeGeometry.scheduledRoute,
    staleJourney.stops,
    staleJourney
  );
  assert.ok(staleCorridor && staleCorridor.trainChainageKm !== null);
  const staleStatic = buildStaticElevationProfile({
    trainNumber: "12951",
    departureDate: "2026-11-24",
    corridor: staleCorridor,
    elevations: staleCorridor.points.map(() => 240),
    dataKinds: staleCorridor.points.map(() => "sampled"),
    samplingMethod: "bilinear",
    verticalDatum: "EGM2008 geoid (COP90 specification, metres)",
    isSimulated: false,
    requestCountUsed: 1,
    estimatedRasterMemoryBytes: 1024,
  });
  const overlaidStale = applyJourneyTelemetryToElevationProfile(
    staleStatic,
    staleCorridor,
    staleJourney,
    true
  );
  assert.equal(overlaidStale.stats.trainPositionKind, "last-reported");

  // 7. Schematic fallback rejects MISSING_GEOMETRY
  const schematicJourney = buildDemoJourneyFixture("schematic", "12951", "2026-11-24");
  await assert.rejects(
    getRouteElevationProfile(
      { journey: schematicJourney },
      { apiKey: TEST_FAKE_API_KEY, quotaState: createElevationQuotaState(), fetchFn: mockSuccessFetch }
    ),
    (err) => err instanceof ElevationServiceError && err.code === "MISSING_GEOMETRY"
  );
});

test("elevation API handler never calls RailRadar upstream, returns 409 on cache miss, and handles demo modes", async () => {
  const emptyRailQuota = createQuotaState();
  const reqMiss = new NextRequest("http://localhost/api/trains/12951/elevation?date=2026-11-24");
  const resMiss = await handleTrainElevationGet(reqMiss, "12951", {
    railRadarQuotaState: emptyRailQuota,
  });
  assert.equal(resMiss.status, 409);
  const missBody = await resMiss.json();
  assert.equal(missBody.error.code, "JOURNEY_GEOMETRY_EXPIRED");

  // Cached journey allows elevation without triggering any RailRadar fetch
  const populatedRailQuota = createQuotaState();
  const denseJourney = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const cachedJourneyCompact = {
    ...denseJourney,
    stops: [],
    routeGeometry: {
      ...denseJourney.routeGeometry,
      scheduledRoute: buildCompactElevationGeometry(),
    },
  };
  populatedRailQuota.liveCache.set(
    buildLiveCacheKey("12951", "2026-11-24"),
    cachedJourneyCompact
  );

  const validBuf = createSyntheticElevationGeoTiff({
    width: 10,
    height: 10,
    originX: 72.81,
    originY: 19.17,
    resX: 0.006,
    resY: -0.006,
    values: () => 25,
  });
  const resCached = await handleTrainElevationGet(reqMiss, "12951", {
    railRadarQuotaState: populatedRailQuota,
    quotaState: createElevationQuotaState(),
    apiKey: TEST_FAKE_API_KEY,
    fetchFn: async () => new Response(validBuf, { status: 200 }),
  });
  assert.equal(resCached.status, 200);
  const cachedJson = await resCached.json();
  assert.equal(cachedJson.trainNumber, "12951");
  assert.equal(cachedJson.stats.highestSample?.elevationMeters, 25);

  // Demo partial & schematic endpoints behave deterministically when explicitly authorized
  const prevDemoFlag = process.env.DEMO_MODE_ENABLED;
  process.env.DEMO_MODE_ENABLED = "1";
  try {
    const partialReq = new NextRequest(
      "http://localhost/api/trains/12951/elevation?date=2026-11-24&demo=partial"
    );
    const partialRes = await handleTrainElevationGet(partialReq, "12951");
    assert.equal(partialRes.status, 200);
    const partialBody = await partialRes.json();
    assert.equal(partialBody.isSimulated, true);
    assert.equal(partialBody.isPartial, true);
    assert.ok(partialBody.samples.some((s) => s.elevationMeters === null));

    const schematicReq = new NextRequest(
      "http://localhost/api/trains/12951/elevation?date=2026-11-24&demo=schematic"
    );
    const schematicRes = await handleTrainElevationGet(schematicReq, "12951");
    assert.equal(schematicRes.status, 422);
    const schematicBody = await schematicRes.json();
    assert.equal(schematicBody.error.code, "MISSING_GEOMETRY");
  } finally {
    if (prevDemoFlag === undefined) delete process.env.DEMO_MODE_ENABLED;
    else process.env.DEMO_MODE_ENABLED = prevDemoFlag;
  }
});

test("OpenWeather parsing preserves metric temps, wind km/h conversion, valid 0% vs null PoP, and condition codes", () => {
  assert.equal(convertWindMsToKmh(5), 18);
  assert.equal(convertWindMsToKmh(0), 0);
  assert.equal(convertWindMsToKmh(-1), null);

  // Condition mapping including day/night classification & missing conditions != Clear
  const storm = mapOpenWeatherConditionCode(211, "Thunderstorm", "heavy thunderstorm", "11n");
  assert.equal(storm.category, "thunderstorm");
  assert.equal(storm.dayOrNight, "night");

  const fog = mapOpenWeatherConditionCode(741, "Fog", "fog", "50d");
  assert.equal(fog.category, "mist-fog");
  assert.equal(fog.dayOrNight, "day");

  const missingCond = mapOpenWeatherConditionCode(null, null, null, null);
  assert.equal(missingCond.category, "unknown");

  // Current weather parsing preserves 0°C, rain period, missing pop stays null
  const current = parseOpenWeatherCurrentResponse(
    {
      coord: { lon: 72.836, lat: 18.941 },
      weather: [{ id: 500, main: "Rain", description: "light rain", icon: "10d" }],
      main: { temp: 0, feels_like: -1.5, humidity: 84, pressure: 1011 },
      wind: { speed: 4.5, deg: 225 },
      visibility: 6500,
      clouds: { all: 75 },
      rain: { "1h": 1.8 },
      dt: 1795600800,
      name: "Mumbai",
    },
    { lng: 72.836, lat: 18.941 },
    1795600900 * 1000
  );
  assert.equal(current.temperatureC, 0);
  assert.equal(current.feelsLikeC, -1.5);
  assert.equal(current.windSpeedKmh, 16.2);
  assert.equal(current.visibilityKm, 6.5);
  assert.equal(current.rainAccumulationMm, 1.8);
  assert.equal(current.rainAccumulationPeriodHours, 1);
  assert.equal(current.precipitationProbabilityPercent, null);

  // Forecast parsing separates valid pop: 0 (0%) from missing pop (null)
  const forecast = parseOpenWeatherForecastResponse(
    {
      city: { name: "Vadodara", coord: { lat: 22.31, lon: 73.18 } },
      list: [
        {
          dt: 1795611600,
          main: { temp: 27.2, feels_like: 28.0, humidity: 60, pressure: 1012 },
          weather: [{ id: 800, main: "Clear", description: "clear sky", icon: "01d" }],
          clouds: { all: 0 },
          wind: { speed: 3.0, deg: 180 },
          pop: 0,
        },
        {
          dt: 1795622400,
          main: { temp: 25.0, feels_like: 25.4, humidity: 72, pressure: 1011 },
          weather: [],
          clouds: { all: 40 },
          wind: { speed: 2.0, deg: 190 },
          rain: { "3h": 3.2 },
        },
      ],
    },
    buildWeatherSpatialKey({ lng: 73.18, lat: 22.31 }),
    { lng: 73.18, lat: 22.31 }
  );
  assert.equal(forecast.slots.length, 2);
  assert.equal(forecast.slots[0].precipitationProbabilityPercent, 0);
  assert.equal(forecast.slots[1].precipitationProbabilityPercent, null);
  assert.equal(forecast.slots[1].rainAccumulationMm, 3.2);
  assert.equal(forecast.slots[1].rainAccumulationPeriodHours, 3);
  assert.equal(forecast.slots[1].condition.category, "unknown");

  assert.throws(
    () => parseOpenWeatherCurrentResponse({ main: {} }, { lng: 72.8, lat: 18.9 }),
    WeatherValidationError
  );
});

test("Arrival-time forecast matcher handles UTC/IST conversions, 90m horizon, past arrivals, and overnight runs", () => {
  const evalIso = "2026-11-28T10:00:00Z"; // 15:30 IST
  const evalMs = Date.parse(evalIso);
  const slot1Iso = "2026-11-28T15:00:00Z"; // 20:30 IST
  const slot2Iso = "2026-11-28T18:00:00Z"; // 23:30 IST
  const slot3Iso = "2026-11-29T03:00:00Z"; // 08:30 IST next morning (overnight)

  const series = {
    spatialKey: "wx_test",
    requestedCoords: { lng: 77.21, lat: 28.64 },
    providerCoords: { lng: 77.21, lat: 28.64 },
    providerLocationName: "New Delhi",
    fetchedAtIso: evalIso,
    slots: [slot1Iso, slot2Iso, slot3Iso].map((iso, i) => ({
      requestedCoords: { lng: 77.21, lat: 28.64 },
      providerCoords: { lng: 77.21, lat: 28.64 },
      providerLocationName: "New Delhi",
      observedAtIso: evalIso,
      fetchedAtIso: evalIso,
      forecastForIso: iso,
      temperatureC: 20 - i * 2,
      feelsLikeC: 19 - i * 2,
      humidityPercent: 60,
      windSpeedKmh: 10,
      windDirectionDeg: 90,
      pressureHpa: 1014,
      visibilityKm: 8,
      cloudCoverPercent: 20,
      condition: mapOpenWeatherConditionCode(801, "Clouds", "few clouds", "02n"),
      precipitationProbabilityPercent: 10,
      rainAccumulationMm: null,
      rainAccumulationPeriodHours: null,
      snowAccumulationMm: null,
      snowAccumulationPeriodHours: null,
      source: "openweather-forecast",
      cached: false,
      freshnessTier: "recent",
      isStale: false,
    })),
  };

  // Overnight arrival at 08:42 IST (+12m past 08:30 IST slot -> -12m delta) matches slot3
  const overnightMatch = matchForecastSlotToArrival({
    arrivalTimestampIso: "2026-11-29T08:42:00+05:30",
    series,
    evaluatedAtMs: evalMs,
  });
  assert.equal(overnightMatch.status, "matched");
  assert.equal(overnightMatch.matchedSlot?.forecastForIso, slot3Iso);
  assert.equal(overnightMatch.deltaMinutes, -12);

  // Outside horizon (>90 mins after last slot)
  const outOfHorizon = matchForecastSlotToArrival({
    arrivalTimestampIso: "2026-11-29T12:30:00+05:30",
    series,
    evaluatedAtMs: evalMs,
  });
  assert.equal(outOfHorizon.status, "outside-horizon");

  // Past observed arrival must never match future forecasts (even < 90 min ago)
  const pastObserved = matchForecastSlotToArrival({
    arrivalTimestampIso: new Date(evalMs - 20 * 60_000).toISOString(),
    arrivalProvenance: "observed",
    series,
    evaluatedAtMs: evalMs,
  });
  assert.equal(pastObserved.status, "past-arrival");
  assert.equal(pastObserved.matchedSlot, null);

  // Past estimated/scheduled arrival (even < 90 min ago) is ETA outdated, never future
  const recentPastEta = matchForecastSlotToArrival({
    arrivalTimestampIso: new Date(evalMs - 30 * 60_000).toISOString(),
    arrivalProvenance: "estimated",
    series,
    evaluatedAtMs: evalMs,
  });
  assert.equal(recentPastEta.status, "eta-outdated");

  // Historical arrival hours earlier returns eta-outdated / past-arrival cleanly
  const pastMatch = matchForecastSlotToArrival({
    arrivalTimestampIso: "2026-11-28T06:00:00+05:30",
    arrivalProvenance: "scheduled",
    series,
    evaluatedAtMs: evalMs,
  });
  assert.equal(pastMatch.status, "eta-outdated");

  // Exact +90 min horizon boundary matches last slot; +91 min falls outside horizon
  const edgeInsideHorizon = matchForecastSlotToArrival({
    arrivalTimestampIso: new Date(Date.parse(slot3Iso) + 90 * 60_000).toISOString(),
    arrivalProvenance: "scheduled",
    series,
    evaluatedAtMs: evalMs,
  });
  assert.equal(edgeInsideHorizon.status, "matched");
  assert.equal(edgeInsideHorizon.matchedSlot?.forecastForIso, slot3Iso);

  const edgeOutsideHorizon = matchForecastSlotToArrival({
    arrivalTimestampIso: new Date(Date.parse(slot3Iso) + 91 * 60_000).toISOString(),
    arrivalProvenance: "scheduled",
    series,
    evaluatedAtMs: evalMs,
  });
  assert.equal(edgeOutsideHorizon.status, "outside-horizon");
});

test("Weather selection, spatial cache reuse across ETA changes, lifecycle rules, budgets, and guards", async () => {
  const denseJourney = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const denseWithManyUpcomingHalts = {
    ...denseJourney,
    stops: denseJourney.stops.map((s, idx) =>
      idx >= 10 && s.isHalt ? { ...s, state: "upcoming" } : s
    ),
  };
  const densePlan = selectWeatherLocationsForJourney(denseWithManyUpcomingHalts);
  assert.equal(densePlan.upcomingTargets.length, 6, "Initial selection capped at max 6 stations");
  assert.ok(densePlan.upcomingTargets.some((t) => t.kind === "destination"));
  assert.ok(densePlan.extraEligibleStations.length > 0, "Overflow stations deferred to extra list");

  // Cancelled & completed lifecycle rules
  const cancelledJourney = buildDemoJourneyFixture("cancelled", "12951", "2026-11-24");
  const cancelledPlan = selectWeatherLocationsForJourney(cancelledJourney);
  assert.equal(cancelledPlan.upcomingTargets.length, 0);

  const staleJourney = buildDemoJourneyFixture("stale", "12951", "2026-11-24");
  const stalePlan = selectWeatherLocationsForJourney(staleJourney);
  assert.equal(stalePlan.positionKind, "last-reported");

  // Missing coordinates stop handling
  const missingCoordJourney = {
    ...denseJourney,
    stops: denseJourney.stops.map((s, idx) =>
      idx === denseJourney.stops.length - 1 ? { ...s, coordinates: null } : s
    ),
  };
  const missingPlan = selectWeatherLocationsForJourney(missingCoordJourney);
  const destTarget = missingPlan.upcomingTargets.find((t) => t.kind === "destination");
  assert.equal(destTarget?.coordinates, null);

  // API key redaction check
  const redacted = redactOpenWeatherUrl(
    `https://api.openweathermap.org/data/2.5/weather?lat=18.9&lon=72.8&units=metric&appid=${TEST_FAKE_API_KEY}`
  );
  assert.ok(!redacted.includes(TEST_FAKE_API_KEY));
  assert.ok(redacted.includes("appid=REDACTED"));

  // Upstream disable guard blocks unmocked network calls
  const prevDisable = process.env.OPENWEATHER_DISABLE_UPSTREAM;
  process.env.OPENWEATHER_DISABLE_UPSTREAM = "1";
  try {
    await assert.rejects(
      getCurrentWeatherAtCoords(
        { lat: 18.94, lng: 72.83 },
        { apiKey: TEST_FAKE_API_KEY, quotaState: createWeatherQuotaState() }
      ),
      (err) => err instanceof WeatherServiceError && err.code === "BUDGET_EXCEEDED"
    );
  } finally {
    if (prevDisable === undefined) delete process.env.OPENWEATHER_DISABLE_UPSTREAM;
    else process.env.OPENWEATHER_DISABLE_UPSTREAM = prevDisable;
  }

  // Budget enforcement & cache reuse across ETA changes + partial provider failure
  const runningJourney = buildDemoJourneyFixture("running", "12951", "2026-11-24");
  const baseEvalMs = Date.parse(runningJourney.evaluatedAt);
  const slotTs = Math.floor(baseEvalMs / 1000);
  const quota = createWeatherQuotaState({ devBudgetLimit: 20 });
  let mockCalls = 0;

  const mockFetch = async (urlStr) => {
    mockCalls += 1;
    const u = new URL(urlStr);
    if (u.pathname.endsWith("/weather")) {
      return createJsonResponse({
        coord: { lon: 73.18, lat: 22.31 },
        weather: [{ id: 801, main: "Clouds", description: "few clouds", icon: "02n" }],
        main: { temp: 24.5, feels_like: 25.0, humidity: 65, pressure: 1012 },
        wind: { speed: 4.0, deg: 210 },
        visibility: 9000,
        clouds: { all: 20 },
        dt: slotTs,
        name: "Vadodara",
      });
    }
    // Fail one station on purpose (NDLS 28.64 lat) to exercise partial failure preservation
    if (Number(u.searchParams.get("lat")) > 28) {
      return createJsonResponse({ message: "temporary upstream issue" }, 502);
    }
    const slots = Array.from({ length: 12 }, (_, k) => ({
      dt: slotTs + k * 3 * 3600,
      main: { temp: 22 + k * 0.2, feels_like: 22.5, humidity: 58, pressure: 1013 },
      weather: [{ id: 500, main: "Rain", description: "light rain", icon: "10n" }],
      clouds: { all: 60 },
      wind: { speed: 3.5, deg: 180 },
      pop: 0.65,
      rain: { "3h": 2.1 },
    }));
    return createJsonResponse({
      city: { name: "Station", coord: { lat: 23.0, lon: 75.0 } },
      list: slots,
    });
  };

  const firstWeather = await getJourneyWeather(runningJourney, {
    apiKey: TEST_FAKE_API_KEY,
    quotaState: quota,
    fetchFn: mockFetch,
    now: () => baseEvalMs,
  });
  assert.ok(firstWeather.coverageSummary.partialFailureCount >= 1);
  assert.ok(firstWeather.coverageSummary.matchedForecastsCount >= 1);
  assert.equal(firstWeather.attribution.url, "https://openweathermap.org/");
  const callsAfterFirst = mockCalls;

  // Mutate an upcoming stop ETA by +15 minutes -> cached forecast series must reuse cleanly (0 new calls for cached stations!)
  const etaShiftedJourney = {
    ...runningJourney,
    stops: runningJourney.stops.map((s) =>
      s.stationCode === "RTM" && s.actualOrEstimatedArrival
        ? {
            ...s,
            actualOrEstimatedArrival: new Date(
              Date.parse(s.actualOrEstimatedArrival) + 15 * 60_000
            ).toISOString(),
          }
        : s
    ),
  };
  await getJourneyWeather(etaShiftedJourney, {
    apiKey: TEST_FAKE_API_KEY,
    quotaState: quota,
    fetchFn: mockFetch,
    now: () => baseEvalMs,
  });
  // Only the previously failed NDLS station tries again; all cached spatial stations reuse 0 calls
  assert.equal(mockCalls, callsAfterFirst + 1);

  // Strict budget limit block
  const cappedQuota = createWeatherQuotaState({ devBudgetLimit: 1 });
  await getCurrentWeatherAtCoords(
    { lat: 18.9, lng: 72.8 },
    { apiKey: TEST_FAKE_API_KEY, quotaState: cappedQuota, fetchFn: mockFetch }
  );
  await assert.rejects(
    getForecastSeriesAtCoords(
      { lat: 28.6, lng: 77.2 },
      { apiKey: TEST_FAKE_API_KEY, quotaState: cappedQuota, fetchFn: mockFetch }
    ),
    (err) => err instanceof WeatherServiceError && err.code === "BUDGET_EXCEEDED"
  );

  // Auth error classification handles 401/403 neutrally without assuming activation delay only
  for (const status of [401, 403]) {
    await assert.rejects(
      getCurrentWeatherAtCoords(
        { lat: 18.94, lng: 72.83 },
        {
          apiKey: TEST_FAKE_API_KEY,
          quotaState: createWeatherQuotaState(),
          fetchFn: async () => createJsonResponse({ cod: status, message: "Invalid API key" }, status),
        }
      ),
      (err) =>
        err instanceof WeatherServiceError &&
        err.code === "PROVIDER_AUTH_ERROR" &&
        !err.message.includes(TEST_FAKE_API_KEY) &&
        err.message.includes("incorrect or invalid API key")
    );
  }

  // Stop sequence disambiguates repeated station codes cleanly & rejects unknown stations
  const baseStops = denseWithManyUpcomingHalts.stops;
  const templateStop = baseStops[baseStops.length - 2];
  const repeatedStops = baseStops.map((s, idx) =>
    s.isHalt && idx >= 10
      ? idx === 12 || idx === 22
        ? {
            ...templateStop,
            sequence: s.sequence,
            stationCode: "LOOP",
            stationName: "Loop Junction",
            state: "upcoming",
            coordinates: { lng: 75.8 + (idx === 22 ? 0.5 : 0), lat: 25.1 },
            scheduledArrival: new Date(baseEvalMs + (idx === 12 ? 3 : 6) * 3600_000).toISOString(),
            actualOrEstimatedArrival: new Date(baseEvalMs + (idx === 12 ? 3 : 6) * 3600_000).toISOString(),
          }
        : { ...s, state: "upcoming" }
      : s
  );
  const loopJourney = { ...denseWithManyUpcomingHalts, stops: repeatedStops };
  const loopPlan = selectWeatherLocationsForJourney(loopJourney);
  const secondLoopInExtra = loopPlan.extraEligibleStations.find(
    (e) => e.stationCode === "LOOP"
  );
  if (secondLoopInExtra) {
    const seqQuota = createWeatherQuotaState({ devBudgetLimit: 20 });
    const inspected = await getJourneyWeather(loopJourney, {
      apiKey: TEST_FAKE_API_KEY,
      quotaState: seqQuota,
      fetchFn: mockFetch,
      now: () => baseEvalMs,
      singleStationCode: "LOOP",
      singleStationSequence: secondLoopInExtra.sequence,
    });
    assert.ok(
      inspected.upcomingStations.some(
        (u) => u.stationCode === "LOOP" && u.sequence === secondLoopInExtra.sequence
      )
    );
  }

  await assert.rejects(
    getJourneyWeather(runningJourney, {
      apiKey: TEST_FAKE_API_KEY,
      quotaState: createWeatherQuotaState({ devBudgetLimit: 20 }),
      fetchFn: mockFetch,
      now: () => baseEvalMs,
      singleStationCode: "ZZZZ",
      singleStationSequence: 999,
    }),
    (err) => err instanceof WeatherServiceError && err.code === "INVALID_QUERY"
  );
});

test("Weather API handler uses cached railway data without calling RailRadar, handles 409 and demo variants", async () => {
  const emptyRailQuota = createQuotaState();
  const reqMiss = new NextRequest("http://localhost/api/trains/12951/weather?date=2026-11-24");
  const resMiss = await handleTrainWeatherGet(reqMiss, "12951", {
    railRadarQuotaState: emptyRailQuota,
  });
  assert.equal(resMiss.status, 409);
  const missJson = await resMiss.json();
  assert.equal(missJson.error.code, "JOURNEY_EXPIRED");

  const prevDemoFlag = process.env.DEMO_MODE_ENABLED;
  process.env.DEMO_MODE_ENABLED = "1";
  try {
    for (const variant of ["clear", "cloudy", "rainy", "thunderstorm", "missing-data", "stale", "out-of-horizon"]) {
      const req = new NextRequest(
        `http://localhost/api/trains/12951/weather?date=2026-11-24&demo=running&weather=${variant}`
      );
      const res = await handleTrainWeatherGet(req, "12951");
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.isSimulated, true);
      assert.equal(body.requestsUsedThisCall, 0);
    }
  } finally {
    if (prevDemoFlag === undefined) delete process.env.DEMO_MODE_ENABLED;
    else process.env.DEMO_MODE_ENABLED = prevDemoFlag;
  }
});

// ---------------------------------------------------------------------------
// Geographical Discovery & Overpass API Test Suite
// ---------------------------------------------------------------------------

const {
  classifyOsmTags,
  sanitizeSafeWikipediaUrl,
  sanitizeSafeWikidataUrl,
} = require("@/lib/discovery/categories");
const {
  associateFeatureWithCorridor,
  buildCorridorQuerySections,
  classifyRouteRelation,
  convertGeoJsonPolylineToOverpassLatLng,
  extractOrderedTrackSegments,
  prioritizeAndSelectDefaultSection,
  reapplyDiscoveryTelemetryToResponse,
  resolveValidatedTrackGeometryForDiscovery,
  simplifyPolylineDouglasPeucker,
} = require("@/lib/discovery/geometry");
const {
  buildOverpassDiscoveryQuery,
  runDiscoveryPreflight,
} = require("@/lib/discovery/query-builder");
const {
  DiscoveryValidationError,
  parseOverpassJsonResponse,
} = require("@/lib/discovery/validation");
const {
  createDiscoveryQuotaState,
} = require("@/lib/discovery/quota");
const {
  DiscoveryServiceError,
  getJourneyGeographicalDiscovery,
  normalizeOverpassElementsForCorridor,
} = require("@/lib/discovery/client");
const { handleTrainDiscoveryGet } = require("@/lib/discovery/handler");

test("Discovery geometry flips GeoJSON [lng,lat] to Overpass [lat,lng], preserves MultiLineString gaps, and rejects schematic fallback", () => {
  const schematicJourney = buildDemoJourneyFixture("schematic", "12951", "2026-11-24");
  assert.equal(resolveValidatedTrackGeometryForDiscovery(schematicJourney), null);

  const shortMultiGeom = {
    type: "MultiLineString",
    coordinates: [
      [
        [73.32, 18.91],
        [73.36, 18.88],
        [73.41, 18.75],
      ],
      [
        [73.51, 18.68],
        [73.6, 18.62],
      ],
    ],
    segmentCount: 2,
    pointCount: 5,
    hasGeometryGaps: true,
    source: "provider-route",
    scope: "scheduled",
    isDivertedRoute: false,
    trainNumberMatches: true,
  };

  const ordered = extractOrderedTrackSegments(shortMultiGeom);
  assert.equal(ordered.length, 2);
  // Cumulative km sums track segment lengths without creating a bridge across the gap
  assert.ok(ordered[1].startKm < 25);

  const sections = buildCorridorQuerySections(ordered, [], {
    baseRadiusMeters: 2500,
  });
  assert.equal(sections.length, 3);
  assert.equal(sections[0].segmentIndex, 0);
  assert.equal(sections[2].segmentIndex, 1);
  assert.equal(sections[0].overpassPolyline[0][0], sections[0].sampledPolyline[0][1]);
  assert.equal(sections[0].overpassPolyline[0][1], sections[0].sampledPolyline[0][0]);

  const qlBbox = buildOverpassDiscoveryQuery(sections[0]);
  assert.ok(qlBbox.includes("[out:json][timeout:25][maxsize:67108864][bbox:"));
  assert.ok(qlBbox.includes("out geom qt;"));

  const qlAround = buildOverpassDiscoveryQuery(sections[0], undefined, {
    strategy: "polyline-around",
  });
  assert.ok(qlAround.includes("[out:json][timeout:25][maxsize:67108864];"));
  assert.ok(qlAround.includes(`(around:${sections[0].effectiveSearchRadiusMeters},`));

  // Simplification tolerance increases effective radius without losing points
  const zigzag = [
    [73.3, 18.9],
    [73.33, 18.902],
    [73.36, 18.899],
    [73.39, 18.903],
    [73.42, 18.9],
  ];
  const sim = simplifyPolylineDouglasPeucker(zigzag, 0.5, 4);
  assert.ok(sim.points.length <= 4);
  assert.equal(sim.effectiveToleranceKm, 0.5);
});

test("Discovery preflight enforces bounded vertex, span, section length, and radius limits", () => {
  const oversizedSection = {
    index: 0,
    label: "Oversized span",
    startKm: 0,
    endKm: 120,
    lengthKm: 120,
    segmentIndex: 0,
    rawPointCount: 2,
    simplifiedPointCount: 2,
    simplificationToleranceKm: 0.2,
    baseSearchRadiusMeters: 3000,
    effectiveSearchRadiusMeters: 3200,
    sectionCoords: [
      [72.8, 19.0],
      [77.2, 28.6],
    ],
    sampledPolyline: [
      [72.8, 19.0],
      [77.2, 28.6],
    ],
    overpassPolyline: convertGeoJsonPolylineToOverpassLatLng([
      [72.8, 19.0],
      [77.2, 28.6],
    ]),
    bbox: [72.8, 19.0, 77.2, 28.6],
    overpassPaddedBbox: [18.97, 72.77, 28.63, 77.23],
  };

  const preflight = runDiscoveryPreflight(oversizedSection);
  assert.equal(preflight.approved, false);
  assert.equal(preflight.strategy, "compact-bbox");
  assert.ok(preflight.bboxAreaKm2 > 1000);
  assert.ok(preflight.reason);
});

test("OSM tag classification, safe generic unnamed labels, alignment checks, URL sanitization, and district containment rules", () => {
  assert.equal(sanitizeSafeWikipediaUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeSafeWikipediaUrl("data:text/html,hi"), null);
  assert.equal(
    sanitizeSafeWikipediaUrl("en:Ulhas River"),
    "https://en.wikipedia.org/wiki/Ulhas_River"
  );
  assert.equal(
    sanitizeSafeWikidataUrl("Q191527"),
    "https://www.wikidata.org/wiki/Q191527"
  );
  assert.equal(sanitizeSafeWikidataUrl("bad-id"), null);

  const unnamedTunnel = classifyOsmTags({ railway: "rail", tunnel: "yes" });
  assert.ok(unnamedTunnel);
  assert.equal(unnamedTunnel.isUnnamed, true);
  assert.equal(unnamedTunnel.displayName, "Unnamed railway tunnel");
  assert.equal(unnamedTunnel.requiresTrackAlignment, true);

  // Build synthetic corridor from [73.3, 18.9] -> [73.45, 18.75] (~22 km SE)
  const corridorJourney = buildDemoJourneyFixture("running", "12951", "2026-11-24");
  const testGeometry = {
    type: "LineString",
    coordinates: [
      [73.3, 18.9],
      [73.38, 18.82],
      [73.45, 18.75],
    ],
    segmentCount: 1,
    pointCount: 3,
    hasGeometryGaps: false,
    source: "provider-route",
    scope: "scheduled",
    isDivertedRoute: false,
    trainNumberMatches: true,
  };
  const segs = extractOrderedTrackSegments(testGeometry);

  const elements = [
    // River genuinely crossing track alignment
    {
      type: "way",
      id: 1001,
      center: { lat: 18.82, lon: 73.38 },
      geometry: [
        { lat: 18.8, lon: 73.36 },
        { lat: 18.84, lon: 73.4 },
      ],
      tags: { waterway: "river", name: "Ulhas River" },
    },
    // Duplicate same-entity river node sharing Wikidata Q-id (deduped cleanly into 1 Ulhas River)
    {
      type: "node",
      id: 1002,
      lat: 18.8201,
      lon: 73.3801,
      tags: { waterway: "river", name: "Ulhas River", wikidata: "Q7879147" },
    },
    // Update way 1001's wikidata below OR overlap < 30m: set within 15m of way center (18.82, 73.38)
    // On-track bridge (alignment verified along SE track heading)
    {
      type: "way",
      id: 1003,
      center: { lat: 18.82, lon: 73.38 },
      geometry: [
        { lat: 18.82, lon: 73.38 },
        { lat: 18.818, lon: 73.382 },
      ],
      tags: { railway: "rail", bridge: "viaduct", name: "Bhor Viaduct" },
    },
    // Distant unrelated bridge (~15 km away) MUST be excluded
    {
      type: "way",
      id: 1004,
      center: { lat: 18.95, lon: 73.5 },
      geometry: [
        { lat: 18.95, lon: 73.5 },
        { lat: 18.955, lon: 73.505 },
      ],
      tags: { railway: "rail", bridge: "yes", name: "Distant Branch Bridge" },
    },
    // Town without admin polygon -> district MUST remain null (never invented!)
    {
      type: "node",
      id: 1005,
      lat: 18.75,
      lon: 73.45,
      tags: { place: "town", name: "Lonavala" },
    },
  ];

  const normalized = normalizeOverpassElementsForCorridor({
    elements,
    segments: segs,
    journey: { ...corridorJourney, routeGeometry: { ...corridorJourney.routeGeometry, scheduledRoute: testGeometry } },
    source: "overpass-live",
  });

  // Distant branch bridge rejected, duplicate river collapsed
  assert.equal(normalized.filter((f) => f.name === "Ulhas River").length, 1);
  assert.equal(normalized.find((f) => f.name === "Distant Branch Bridge"), undefined);
  const ulhas = normalized.find((f) => f.name === "Ulhas River");
  assert.equal(ulhas.routeAssociation.relation, "crosses-route");
  const lonavala = normalized.find((f) => f.name === "Lonavala");
  assert.equal(lonavala.routeAssociation.districtName, null);

  // Now include verified admin boundary polygon enclosing Lonavala -> district resolved truthfully
  const withAdmin = normalizeOverpassElementsForCorridor({
    elements: [
      ...elements,
      {
        type: "relation",
        id: 5001,
        geometry: [
          { lat: 18.6, lon: 73.25 },
          { lat: 18.95, lon: 73.25 },
          { lat: 18.95, lon: 73.65 },
          { lat: 18.6, lon: 73.65 },
          { lat: 18.6, lon: 73.25 },
        ],
        tags: {
          boundary: "administrative",
          admin_level: "5",
          name: "Pune District",
        },
      },
    ],
    segments: segs,
    journey: { ...corridorJourney, routeGeometry: { ...corridorJourney.routeGeometry, scheduledRoute: testGeometry } },
    source: "overpass-live",
  });
  const lonavalaWithAdmin = withAdmin.find((f) => f.name === "Lonavala");
  assert.equal(lonavalaWithAdmin.routeAssociation.districtName, "Pune District");
});

test("Overpass JSON validator detects HTTP 200 timeout/incomplete remarks and malformed envelopes", () => {
  assert.throws(
    () =>
      parseOverpassJsonResponse({
        elements: [],
        remark: "runtime error: Query timed out in \"around\" at line 4.",
      }),
    (err) => err instanceof DiscoveryValidationError && err.code === "QUERY_REMARK_INCOMPLETE"
  );

  const partial = parseOverpassJsonResponse({
    osm3s: {
      copyright: "The data included in this document is from www.openstreetmap.org.",
    },
    remark: "incomplete result due to maxsize cap",
    elements: [{ type: "node", id: 42, lat: 18.8, lon: 73.4, tags: { place: "town", name: "Khopoli" } }],
  });
  assert.equal(partial.remarkIndicatesIncomplete, true);
  assert.equal(partial.elements.length, 1);

  assert.throws(
    () => parseOverpassJsonResponse({ bad: true }),
    (err) => err instanceof DiscoveryValidationError && err.code === "PROVIDER_ERROR"
  );
});

test("Overpass client guards production public policy, upstream disable, static cache reuse across moving telemetry, cooldown, budget, and 0 retries", async () => {
  const demoBase = buildDemoJourneyFixture("running", "12951", "2026-11-24");
  const shortCorridorJourney = {
    ...demoBase,
    isDemo: false,
    routeGeometry: {
      scheduledRoute: {
        type: "LineString",
        coordinates: [
          [73.32, 18.91],
          [73.38, 18.85],
          [73.42, 18.76],
        ],
        segmentCount: 1,
        pointCount: 3,
        hasGeometryGaps: false,
        source: "provider-route",
        scope: "scheduled",
        isDivertedRoute: false,
        trainNumberMatches: true,
      },
      diversionSegments: [],
      stationCoordinatesCount: 2,
      hasValidTrackGeometry: true,
      hasSchematicFallback: false,
      hasGeometryGaps: false,
      isDivertedRoute: false,
      warnings: [],
    },
  };

  // Production public overpass-api.de policy enforcement (no env bypass allowed!)
  const prevNodeEnv = process.env.NODE_ENV;
  const prevPublicAllow = process.env.OVERPASS_ALLOW_PUBLIC_PRODUCTION;
  process.env.NODE_ENV = "production";
  process.env.OVERPASS_ALLOW_PUBLIC_PRODUCTION = "1";
  try {
    await assert.rejects(
      getJourneyGeographicalDiscovery(shortCorridorJourney, {
        quotaState: createDiscoveryQuotaState(),
      }),
      (err) =>
        err instanceof DiscoveryServiceError &&
        err.code === "PRODUCTION_PROVIDER_NOT_CONFIGURED"
    );
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevPublicAllow === undefined) {
      delete process.env.OVERPASS_ALLOW_PUBLIC_PRODUCTION;
    } else {
      process.env.OVERPASS_ALLOW_PUBLIC_PRODUCTION = prevPublicAllow;
    }
  }

  // Upstream disable guard
  const prevDisable = process.env.OVERPASS_DISABLE_UPSTREAM;
  process.env.OVERPASS_DISABLE_UPSTREAM = "1";
  try {
    await assert.rejects(
      getJourneyGeographicalDiscovery(shortCorridorJourney, {
        quotaState: createDiscoveryQuotaState(),
      }),
      (err) => err instanceof DiscoveryServiceError && err.code === "OVERPASS_DISABLED"
    );
  } finally {
    if (prevDisable === undefined) delete process.env.OVERPASS_DISABLE_UPSTREAM;
    else process.env.OVERPASS_DISABLE_UPSTREAM = prevDisable;
  }

  // Cache reuse when train telemetry moves, zero retries on failure, budget cap & cooldown
  let calls = 0;
  const quota = createDiscoveryQuotaState({ devBudgetLimit: 2 });
  const mockFetch = async () => {
    calls += 1;
    return createJsonResponse({
      osm3s: { copyright: "© OpenStreetMap contributors" },
      elements: [
        { type: "node", id: 7001, lat: 18.88, lon: 73.35, tags: { mountain_pass: "yes", name: "Bhor Ghat", ele: "548" } },
      ],
    });
  };

  const first = await getJourneyGeographicalDiscovery(shortCorridorJourney, {
    quotaState: quota,
    fetchFn: mockFetch,
    sectionIndex: 0,
    now: () => 1_700_000_000_000,
  });
  assert.equal(first.cached, false);
  assert.equal(first.features.length, 1);
  assert.equal(first.attribution.requiredText, "© OpenStreetMap contributors");

  // Telemetry moves livePosition slightly -> cache key uses geometry fingerprint, so 0 additional calls!
  const movedJourney = {
    ...shortCorridorJourney,
    evaluatedAt: new Date(Date.parse(shortCorridorJourney.evaluatedAt) + 60_000).toISOString(),
    progress: {
      ...shortCorridorJourney.progress,
      coordinates: { lng: 73.39, lat: 18.84 },
    },
  };
  const second = await getJourneyGeographicalDiscovery(movedJourney, {
    quotaState: quota,
    fetchFn: mockFetch,
    sectionIndex: 0,
    now: () => 1_700_000_030_000,
  });
  assert.equal(second.cached, true);
  assert.equal(calls, 1);

  // Zero automatic retries on provider 502 error
  let failCalls = 0;
  await assert.rejects(
    getJourneyGeographicalDiscovery(shortCorridorJourney, {
      quotaState: createDiscoveryQuotaState({ devBudgetLimit: 3 }),
      fetchFn: async () => {
        failCalls += 1;
        return createJsonResponse({ error: "busy" }, 502);
      },
    }),
    (err) => err instanceof DiscoveryServiceError && err.code === "PROVIDER_ERROR"
  );
  assert.equal(failCalls, 1);

  // Stale telemetry downgrades ahead/passed labels strictly to "unknown"
  const staleDemo = buildDemoJourneyFixture("stale", "12951", "2026-11-24");
  const prevDemoDiscoveryStale = process.env.DEMO_MODE_ENABLED;
  process.env.DEMO_MODE_ENABLED = "1";
  try {
    const reqStale = new NextRequest(
      "http://localhost/api/trains/12951/discovery?date=2026-11-24&demo=stale"
    );
    const resStale = await handleTrainDiscoveryGet(reqStale, "12951");
    assert.equal(resStale.status, 200);
    const bodyStale = await resStale.json();
    assert.equal(bodyStale.coverage.telemetryBasis, "stale-or-uncertain");
    assert.ok(bodyStale.features.every((f) => f.journeyStatus === "unknown"));
    assert.ok(staleDemo.freshnessTier === "stale");
  } finally {
    if (prevDemoDiscoveryStale === undefined) delete process.env.DEMO_MODE_ENABLED;
    else process.env.DEMO_MODE_ENABLED = prevDemoDiscoveryStale;
  }
});

test("Discovery API handler enforces RailRadar cache-only boundary (409 on cache miss), schematic rejection, and demo variants", async () => {
  const emptyRailQuota = createQuotaState();
  const missReq = new NextRequest("http://localhost/api/trains/12951/discovery?date=2026-11-24");
  const missRes = await handleTrainDiscoveryGet(missReq, "12951", {
    railRadarQuotaState: emptyRailQuota,
  });
  assert.equal(missRes.status, 409);

  const prevDemoDiscovery = process.env.DEMO_MODE_ENABLED;
  process.env.DEMO_MODE_ENABLED = "1";
  try {
    const schematicReq = new NextRequest(
      "http://localhost/api/trains/12951/discovery?date=2026-11-24&demo=schematic"
    );
    const schematicRes = await handleTrainDiscoveryGet(schematicReq, "12951");
    assert.equal(schematicRes.status, 422);

    for (const qs of ["demo=running", "demo=partial", "demo=running&discover=empty"]) {
      const req = new NextRequest(
        `http://localhost/api/trains/12951/discovery?date=2026-11-24&${qs}`
      );
      const res = await handleTrainDiscoveryGet(req, "12951");
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.isSimulated, true);
      assert.equal(body.attribution.requiredText, "© OpenStreetMap contributors");
      // Coverage bounds MUST match inspected section bounds cleanly
      const activeSec = body.coverage.sections[body.coverage.activeSectionIndex];
      assert.equal(body.coverage.coveredStartKm, activeSec.startKm);
      assert.equal(body.coverage.coveredEndKm, activeSec.endKm);
      assert.equal(body.coverage.queriedLengthKm, activeSec.lengthKm);
    }
  } finally {
    if (prevDemoDiscovery === undefined) delete process.env.DEMO_MODE_ENABLED;
    else process.env.DEMO_MODE_ENABLED = prevDemoDiscovery;
  }
});

test("Discovery corridor section consistency, out-of-section filtering, category radii, Indian districts, holes, parallel rail structures, and bridge dedupe", () => {
  const demoRunning = buildDemoJourneyFixture("running", "12951", "2026-11-24");

  // 1. Default section on demo=running must select the Kota section near active train (NOT 0–15 km MMCT!)
  const resRunning = require("@/lib/discovery/demo-discovery").buildDemoJourneyDiscovery(
    demoRunning,
    "running"
  );
  assert.ok(resRunning.coverage.activeSectionIndex > 0);
  assert.ok(resRunning.coverage.coveredStartKm > 800);
  assert.ok(resRunning.features.every((f) => f.isSimulated === true && f.osmUrl === null));
  assert.ok(
    resRunning.features.every(
      (f) =>
        f.routeAssociation.nearestChainageKm >= resRunning.coverage.coveredStartKm - 0.1 &&
        f.routeAssociation.nearestChainageKm <= resRunning.coverage.coveredEndKm + 0.1
    )
  );
  // Narmada River (~312 km) & India Gate (~1385 km) MUST NOT appear in Kota section
  assert.equal(resRunning.features.find((f) => f.name === "Narmada River"), undefined);
  assert.equal(resRunning.features.find((f) => f.name === "India Gate Memorial"), undefined);

  // Explicit sectionIndex: 0 (MMCT -> BVI 0-15 km) returns ONLY Mumbai section items & excludes Kota
  const resOriginSec = require("@/lib/discovery/demo-discovery").buildDemoJourneyDiscovery(
    demoRunning,
    "running",
    { sectionIndex: 0 }
  );
  assert.equal(resOriginSec.coverage.activeSectionIndex, 0);
  assert.equal(resOriginSec.coverage.coveredStartKm, 0);
  assert.ok(resOriginSec.coverage.coveredEndKm <= 20);
  assert.ok(resOriginSec.features.some((f) => f.name === "Mithi River"));
  assert.equal(resOriginSec.features.find((f) => f.name === "Chambal River"), undefined);

  // Partial scenario drops out-of-section distant Narmada River cleanly
  const demoPartial = buildDemoJourneyFixture("partial", "12951", "2026-11-24");
  const resPartial = require("@/lib/discovery/demo-discovery").buildDemoJourneyDiscovery(
    demoPartial,
    "partial"
  );
  assert.equal(resPartial.coverage.isPartialOrTruncated, true);
  assert.equal(resPartial.features.find((f) => f.name === "Narmada River"), undefined);
  assert.ok(resPartial.diagnostics.rejectionBreakdown.outOfSection >= 1);

  // 2. Priority selection: missing telemetry falls back from train -> next halt -> destination
  const noLocJourney = buildDemoJourneyFixture("missing-location", "12951", "2026-11-24");
  const segsDemo = extractOrderedTrackSegments(noLocJourney.routeGeometry.scheduledRoute);
  const rawSecsDemo = buildCorridorQuerySections(segsDemo, noLocJourney.stops);
  const { defaultIndex, annotatedSections } = prioritizeAndSelectDefaultSection(
    noLocJourney,
    segsDemo,
    rawSecsDemo
  );
  assert.ok(annotatedSections.some((s) => s.priorityTag === "destination" || s.priorityTag === "next-halt"));
  assert.ok(defaultIndex >= 0 && defaultIndex < rawSecsDemo.length);

  // 3. Repeated segment + category thresholds + parallel/perpendicular bridges + same-name bridges + India district hierarchy & hole
  // Straight 10km Northbound track at lng=73.35, lat 18.80 -> 18.89
  const trackGeom = {
    type: "LineString",
    coordinates: [
      [73.35, 18.8],
      [73.35, 18.89],
    ],
    segmentCount: 1,
    pointCount: 2,
    hasGeometryGaps: false,
    source: "provider-route",
    scope: "scheduled",
    isDivertedRoute: false,
    trainNumberMatches: true,
  };
  const segs = extractOrderedTrackSegments(trackGeom);
  const secs = buildCorridorQuerySections(segs, [], { baseRadiusMeters: 5000 });
  const sec0 = secs[0];

  const spatialElements = [
    // Valid stream at ~1.2 km east (within 1.8 km limit -> accepted)
    {
      type: "way",
      id: 2001,
      geometry: [
        { lat: 18.84, lon: 73.361 },
        { lat: 18.85, lon: 73.361 },
      ],
      tags: { waterway: "stream", name: "Ulhas Stream" },
    },
    // Distant stream at ~2.5 km east (exceeds 1.8 km stream limit -> rejected, even though within 3 km river radius!)
    {
      type: "way",
      id: 2002,
      geometry: [
        { lat: 18.84, lon: 73.374 },
        { lat: 18.85, lon: 73.374 },
      ],
      tags: { waterway: "stream", name: "Far Creek Stream" },
    },
    // Two distinct bridges BOTH named "Khandala Viaduct" spaced 220 m apart -> BOTH retained, alignment verified!
    {
      type: "way",
      id: 2003,
      geometry: [
        { lat: 18.82, lon: 73.35 },
        { lat: 18.821, lon: 73.35 },
      ],
      tags: { railway: "rail", bridge: "viaduct", name: "Khandala Viaduct" },
    },
    {
      type: "way",
      id: 2004,
      geometry: [
        { lat: 18.823, lon: 73.35 },
        { lat: 18.824, lon: 73.35 },
      ],
      tags: { railway: "rail", bridge: "viaduct", name: "Khandala Viaduct" },
    },
    // Perpendicular grade-separated crossing flyover (West->East across track at 18.86) -> nearby-uncertain, NOT verified alignment!
    {
      type: "way",
      id: 2005,
      geometry: [
        { lat: 18.86, lon: 73.349 },
        { lat: 18.86, lon: 73.351 },
      ],
      tags: { railway: "rail", bridge: "yes", name: "Metro Cross Flyover" },
    },
    // Parallel adjacent siding bridge ~95m east (within 140m candidate band, > 65m offset) -> nearby-uncertain!
    {
      type: "way",
      id: 2006,
      geometry: [
        { lat: 18.87, lon: 73.3509 },
        { lat: 18.872, lon: 73.3509 },
      ],
      tags: { railway: "rail", bridge: "yes", name: "Parallel Freight Spur" },
    },
    // Subdistrict admin_level=6 MUST NEVER be treated as Indian district
    {
      type: "relation",
      id: 9006,
      geometry: [
        { lat: 18.75, lon: 73.3 },
        { lat: 18.95, lon: 73.3 },
        { lat: 18.95, lon: 73.45 },
        { lat: 18.75, lon: 73.45 },
        { lat: 18.75, lon: 73.3 },
      ],
      tags: { boundary: "administrative", admin_level: "6", name: "Mawal Taluka" },
    },
    // District admin_level=5 multipolygon with an INNER enclave hole covering lat 18.86..18.88
    {
      type: "relation",
      id: 9005,
      members: [
        {
          type: "way",
          ref: 1,
          role: "outer",
          geometry: [
            { lat: 18.78, lon: 73.32 },
            { lat: 18.9, lon: 73.32 },
            { lat: 18.9, lon: 73.4 },
            { lat: 18.78, lon: 73.4 },
            { lat: 18.78, lon: 73.32 },
          ],
        },
        {
          type: "way",
          ref: 2,
          role: "inner",
          geometry: [
            { lat: 18.865, lon: 73.345 },
            { lat: 18.878, lon: 73.345 },
            { lat: 18.878, lon: 73.358 },
            { lat: 18.865, lon: 73.358 },
            { lat: 18.865, lon: 73.345 },
          ],
        },
      ],
      tags: { boundary: "administrative", admin_level: "5", name: "Raigad District" },
    },
  ];

  const spatialNorm = normalizeOverpassElementsForCorridor({
    elements: spatialElements,
    segments: segs,
    journey: { ...demoRunning, routeGeometry: { ...demoRunning.routeGeometry, scheduledRoute: trackGeom } },
    activeSection: sec0,
    source: "overpass-live",
  });

  // Stream thresholds
  assert.ok(spatialNorm.find((f) => f.id === "way/2001"));
  assert.equal(spatialNorm.find((f) => f.id === "way/2002"), undefined);

  // Distinct same-name viaducts preserved separately
  assert.equal(spatialNorm.filter((f) => f.name === "Khandala Viaduct").length, 2);
  assert.equal(spatialNorm.find((f) => f.id === "way/2003").routeAssociation.isAlignmentVerified, true);
  assert.equal(spatialNorm.find((f) => f.id === "way/2003").routeAssociation.districtName, "Raigad District");

  // Crossing flyover & parallel spur downgrade to nearby-uncertain cleanly
  const crossFlyover = spatialNorm.find((f) => f.id === "way/2005");
  assert.equal(crossFlyover.routeAssociation.isAlignmentVerified, false);
  assert.equal(crossFlyover.routeAssociation.alignmentConfidence, "nearby-uncertain");

  // Point inside inner hole of admin_level=5 polygon MUST NOT claim Raigad District (or Mawal Taluka admin_level=6)!
  const parallelInsideHole = spatialNorm.find((f) => f.id === "way/2006");
  assert.equal(parallelInsideHole.routeAssociation.isAlignmentVerified, false);
  assert.equal(parallelInsideHole.routeAssociation.districtName, null);
});


// ---------------------------------------------------------------------------
// Step 19.2: Production Security, Feature Gating, Identity, SSRF & Header Suite
// ---------------------------------------------------------------------------

const {
  getServerDeploymentPolicy,
  getPublicFeatureCapabilities,
} = require("@/lib/policy");
const { RESTRICTED_DEFAULT_CAPABILITIES } = require("@/lib/capabilities");
const {
  getQuotaStoreBackendInfo,
  BoundedCooldownMap,
} = require("@/lib/quota-store");
const {
  extractClientKey,
  extractClientKeyFromHeaders,
} = require("@/lib/railradar/http");
const {
  validateProviderEndpointUrl,
  ProviderEndpointConfigError,
} = require("@/lib/security/provider-url");
const { buildSecurityHeaders } = require("@/lib/security/headers");
const { resolveOverpassEndpointUrl } = require("@/lib/discovery/client");
const { resolveJourneyPageInitialData } = require("@/lib/security/journey-page-loader");
const { getServerEnv, requireServerEnv } = require("@/lib/env");

function withTempEnv(vars, fn) {
  const backup = new Map();
  for (const key of Object.keys(vars)) {
    backup.set(key, process.env[key]);
    if (vars[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = vars[key];
    }
  }
  const restore = () => {
    for (const [key, prev] of backup.entries()) {
      if (prev === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev;
      }
    }
  };
  try {
    const res = fn();
    if (res && typeof res.then === "function") {
      return res.finally(restore);
    }
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

test("Production deployment policy fails closed by default and blocks demo, invalid flags, and non-durable quotas", () => {
  // 1. Ordinary production mode with dev credentials still present MUST deny all features by default
  withTempEnv(
    {
      NODE_ENV: "production",
      APP_DEPLOYMENT_MODE: undefined,
      DEMO_MODE_ENABLED: "1",
      MIXED_VERIFICATION_ENABLED: "1",
      RAILRADAR_API_KEY: TEST_FAKE_API_KEY,
      RAILRADAR_DEV_BUDGET: "1",
      OPENTOPOGRAPHY_API_KEY: TEST_FAKE_API_KEY,
      OPENTOPOGRAPHY_NONCOMMERCIAL_LOCAL: "1",
      OPENWEATHER_API_KEY: TEST_FAKE_API_KEY,
      NEXT_PUBLIC_MAPTILER_KEY: "public_dev_key",
      OVERPASS_API_URL: undefined,
      RAILRADAR_LIVE_ENABLED: undefined,
      ELEVATION_ENABLED: undefined,
      WEATHER_ENABLED: undefined,
      DISCOVERY_ENABLED: undefined,
      MAPTILER_ENABLED: undefined,
      TRUSTED_PROXY_MODE: undefined,
    },
    () => {
      const policy = getServerDeploymentPolicy();
      assert.equal(policy.mode, "restricted-production");
      assert.equal(policy.durableQuotaAvailable, false);
      assert.equal(policy.trustedProxyMode, "none");
      assert.equal(policy.demo.enabled, false);
      assert.equal(policy.mixedVerification.enabled, false);
      assert.equal(policy.liveTracking.enabled, false);
      assert.equal(policy.mapTiles.enabled, false);
      assert.equal(policy.elevation.enabled, false);
      assert.equal(policy.weather.enabled, false);
      assert.equal(policy.discovery.enabled, false);
    }
  );

  // 2. Attempting to downgrade NODE_ENV=production via APP_DEPLOYMENT_MODE fails closed
  withTempEnv(
    {
      NODE_ENV: "production",
      APP_DEPLOYMENT_MODE: "local-development",
      DEMO_MODE_ENABLED: "1",
    },
    () => {
      const policy = getServerDeploymentPolicy();
      assert.equal(policy.mode, "restricted-production");
      assert.equal(policy.demo.enabled, false);
    }
  );

  // 3. Even if RailRadar usage rights & flag are enabled in production, missing durable quota store blocks activation
  withTempEnv(
    {
      NODE_ENV: "production",
      RAILRADAR_LIVE_ENABLED: "1",
      RAILRADAR_USAGE_RIGHTS_APPROVED: "1",
      RAILRADAR_API_KEY: TEST_FAKE_API_KEY,
    },
    () => {
      assert.equal(getQuotaStoreBackendInfo().isDurable, false);
      const policy = getServerDeploymentPolicy();
      assert.equal(policy.liveTracking.enabled, false);
      assert.equal(policy.liveTracking.reason, "missing-durable-quota");
    }
  );

  // 4. Missing or unknown NODE_ENV fails closed to restricted-production
  withTempEnv({ NODE_ENV: undefined, APP_DEPLOYMENT_MODE: undefined }, () => {
    const policy = getServerDeploymentPolicy();
    assert.equal(policy.mode, "restricted-production");
    assert.equal(policy.hasInvalidConfig, true);
    assert.equal(policy.demo.enabled, false);
    assert.equal(policy.liveTracking.enabled, false);
  });

  // 5. Malformed boolean env flags fail closed rather than enabling features
  withTempEnv(
    {
      NODE_ENV: "development",
      DEMO_MODE_ENABLED: "yes-please",
      MIXED_VERIFICATION_ENABLED: "maybe",
      RAILRADAR_LIVE_ENABLED: "on",
      MAPTILER_ENABLED: "truthy",
      ELEVATION_ENABLED: "2",
      WEATHER_ENABLED: "enabled",
      DISCOVERY_ENABLED: "y",
      TRUSTED_PROXY_MODE: "arbitrary-proxy",
    },
    () => {
      const policy = getServerDeploymentPolicy();
      assert.equal(policy.hasInvalidConfig, true);
      assert.equal(policy.trustedProxyMode, "none");
      assert.equal(policy.demo.enabled, false);
      assert.equal(policy.mixedVerification.enabled, false);
      assert.equal(policy.liveTracking.enabled, false);
      assert.equal(policy.mapTiles.enabled, false);
      assert.equal(policy.elevation.enabled, false);
      assert.equal(policy.weather.enabled, false);
      assert.equal(policy.discovery.enabled, false);
    }
  );

  // 6. Sanitized public capabilities contain zero secrets or private fields & restricted default fails closed
  const publicCaps = getPublicFeatureCapabilities(
    withTempEnv({ NODE_ENV: "production" }, () => getServerDeploymentPolicy())
  );
  const serialized = JSON.stringify(publicCaps);
  assert.equal(serialized.includes(TEST_FAKE_API_KEY), false);
  assert.equal("durableQuotaAvailable" in publicCaps, false);
  assert.equal(RESTRICTED_DEFAULT_CAPABILITIES.liveTracking.enabled, false);
  assert.equal(RESTRICTED_DEFAULT_CAPABILITIES.demo.enabled, false);
  assert.equal(RESTRICTED_DEFAULT_CAPABILITIES.mapTiles.enabled, false);
});

test("Demo, mixed-data, and disabled features reject direct requests and SSR loaders with zero upstream fetches", async () => {
  // 1. When DEMO_MODE_ENABLED is unset in test/dev, ?demo= is rejected everywhere BEFORE upstream/cache
  await withTempEnv({ NODE_ENV: "test", DEMO_MODE_ENABLED: undefined }, async () => {
    let upstreamCalls = 0;
    const countingFetch = async () => {
      upstreamCalls += 1;
      return createJsonResponse({});
    };

    const elevRes = await handleTrainElevationGet(
      new NextRequest("http://localhost/api/trains/12951/elevation?date=2026-11-24&demo=running"),
      "12951",
      { fetchFn: countingFetch, apiKey: TEST_FAKE_API_KEY }
    );
    assert.equal(elevRes.status, 403);
    assert.equal((await elevRes.json()).error.code, "DEMO_DISABLED");

    const weatherRes = await handleTrainWeatherGet(
      new NextRequest("http://localhost/api/trains/12951/weather?date=2026-11-24&demo=running"),
      "12951",
      { fetchFn: countingFetch, apiKey: TEST_FAKE_API_KEY }
    );
    assert.equal(weatherRes.status, 403);
    assert.equal((await weatherRes.json()).error.code, "DEMO_DISABLED");

    const discRes = await handleTrainDiscoveryGet(
      new NextRequest("http://localhost/api/trains/12951/discovery?date=2026-11-24&demo=running"),
      "12951",
      { fetchFn: countingFetch }
    );
    assert.equal(discRes.status, 403);
    assert.equal((await discRes.json()).error.code, "DEMO_DISABLED");

    const liveWithDemoRes = await handleTrainLiveGet(
      new NextRequest("http://localhost/api/trains/12951/live?date=2026-11-24&demo=running"),
      "12951",
      { fetchFn: countingFetch, apiKey: TEST_FAKE_API_KEY }
    );
    assert.equal(liveWithDemoRes.status, 403);

    // SSR dashboard & map loader must NEVER fall back to real RailRadar fetch when demo is rejected
    const ssrDash = await resolveJourneyPageInitialData({
      trainNumber: "99999",
      departureDate: "2026-11-24",
      searchParams: { demo: "running" },
      headers: new Headers(),
      allowMixedSubParams: true,
    });
    assert.equal(ssrDash.initialJourney, null);
    assert.equal(ssrDash.initialError?.code, "DEMO_DISABLED");
    assert.equal(ssrDash.demoScenario, null);

    assert.equal(upstreamCalls, 0);
  });

  // 2. Arbitrary train numbers & conflicting verification params rejected even when DEMO_MODE_ENABLED=1
  await withTempEnv({ NODE_ENV: "development", DEMO_MODE_ENABLED: "1" }, async () => {
    assert.equal(buildDemoJourneyFixture("running", "99999", "2026-11-24"), null);
    assert.equal(buildDemoJourneyFixture("running", "12952", "2026-11-24"), null);
    assert.ok(buildDemoJourneyFixture("running", "12951", "2026-11-24"));

    const arbitraryTrainElev = await handleTrainElevationGet(
      new NextRequest("http://localhost/api/trains/99999/elevation?date=2026-11-24&demo=running"),
      "99999"
    );
    assert.equal(arbitraryTrainElev.status, 400);

    // ?weather= without ?demo= must NEVER fall through to live OpenWeather
    const conflictingWeather = await handleTrainWeatherGet(
      new NextRequest("http://localhost/api/trains/12951/weather?date=2026-11-24&weather=thunderstorm"),
      "12951"
    );
    assert.equal(conflictingWeather.status, 400);

    // Unknown weather/discover variant rejected
    const invalidWeatherVar = await handleTrainWeatherGet(
      new NextRequest("http://localhost/api/trains/12951/weather?date=2026-11-24&demo=running&weather=live"),
      "12951"
    );
    assert.equal(invalidWeatherVar.status, 400);

    const invalidDiscoverVar = await handleTrainDiscoveryGet(
      new NextRequest("http://localhost/api/trains/12951/discovery?date=2026-11-24&demo=running&discover=bogus"),
      "12951"
    );
    assert.equal(invalidDiscoverVar.status, 400);

    const ssrArbitraryTrain = await resolveJourneyPageInitialData({
      trainNumber: "99999",
      departureDate: "2026-11-24",
      searchParams: { demo: "running" },
      headers: new Headers(),
      allowMixedSubParams: true,
    });
    assert.equal(ssrArbitraryTrain.initialJourney, null);
    assert.equal(ssrArbitraryTrain.initialError?.code, "INVALID_QUERY");
  });

  // 3. In restricted production: ALL disabled API routes & SSR reject cleanly with zero upstream calls
  await withTempEnv(
    {
      NODE_ENV: "production",
      DEMO_MODE_ENABLED: "1",
      MIXED_VERIFICATION_ENABLED: "1",
      RAILRADAR_API_KEY: TEST_FAKE_API_KEY,
      OPENTOPOGRAPHY_API_KEY: TEST_FAKE_API_KEY,
      OPENWEATHER_API_KEY: TEST_FAKE_API_KEY,
    },
    async () => {
      let calls = 0;
      const mockFetch = async () => {
        calls += 1;
        return createJsonResponse({});
      };

      const searchRes = await handleTrainSearchGet(
        new NextRequest("http://localhost/api/trains/search?q=12951"),
        { fetchFn: mockFetch, apiKey: TEST_FAKE_API_KEY }
      );
      assert.equal(searchRes.status, 503);
      assert.equal((await searchRes.json()).error.code, "FEATURE_DISABLED");

      const liveRes = await handleTrainLiveGet(
        new NextRequest("http://localhost/api/trains/12951/live?date=2026-11-24"),
        "12951",
        { fetchFn: mockFetch, apiKey: TEST_FAKE_API_KEY }
      );
      assert.equal(liveRes.status, 503);
      assert.equal((await liveRes.json()).error.code, "FEATURE_DISABLED");

      const routeRes = await handleTrainRouteGet(
        new NextRequest("http://localhost/api/trains/12951/route"),
        "12951",
        { fetchFn: mockFetch, apiKey: TEST_FAKE_API_KEY }
      );
      assert.equal(routeRes.status, 503);
      assert.equal((await routeRes.json()).error.code, "FEATURE_DISABLED");

      const elevDisabledRes = await handleTrainElevationGet(
        new NextRequest("http://localhost/api/trains/12951/elevation?date=2026-11-24"),
        "12951",
        { fetchFn: mockFetch, apiKey: TEST_FAKE_API_KEY }
      );
      assert.equal(elevDisabledRes.status, 503);

      const weatherDisabledRes = await handleTrainWeatherGet(
        new NextRequest("http://localhost/api/trains/12951/weather?date=2026-11-24"),
        "12951",
        { fetchFn: mockFetch, apiKey: TEST_FAKE_API_KEY }
      );
      assert.equal(weatherDisabledRes.status, 503);

      const discoveryDisabledRes = await handleTrainDiscoveryGet(
        new NextRequest("http://localhost/api/trains/12951/discovery?date=2026-11-24"),
        "12951",
        { fetchFn: mockFetch }
      );
      assert.equal(discoveryDisabledRes.status, 503);

      // Mixed verification on simulated journey rejected in production
      const demoJourney = buildDemoJourneyFixture("running", "12951", "2026-11-24");
      await assert.rejects(
        getJourneyWeather(demoJourney, { apiKey: TEST_FAKE_API_KEY }),
        (err) => err instanceof WeatherServiceError && err.code === "FEATURE_DISABLED"
      );

      // SSR pages return disabled error without hitting RailRadar
      const ssrLiveBlocked = await resolveJourneyPageInitialData({
        trainNumber: "12951",
        departureDate: "2026-11-24",
        searchParams: {},
        headers: new Headers(),
      });
      assert.equal(ssrLiveBlocked.initialJourney, null);
      assert.equal(ssrLiveBlocked.initialError?.code, "FEATURE_DISABLED");

      assert.equal(calls, 0);
    }
  );
});

test("Client identity hardening rejects spoofed/conflicting/malformed headers and enforces SSR + global limits", async () => {
  // 1. Default TRUSTED_PROXY_MODE=none ignores spoofed forwarding headers completely
  withTempEnv({ TRUSTED_PROXY_MODE: undefined }, () => {
    const spoofedReq = new NextRequest("http://localhost/api/trains/search?q=12951", {
      headers: {
        "x-forwarded-for": "203.0.113.10",
        "x-real-ip": "198.51.100.2",
        forwarded: "for=192.0.2.5",
      },
    });
    assert.equal(extractClientKey(spoofedReq), "untrusted:direct");
  });

  // 2. Unknown proxy configuration fails closed to untrusted fallback
  withTempEnv({ TRUSTED_PROXY_MODE: "unknown-cdn" }, () => {
    const req = new NextRequest("http://localhost/api/trains/search?q=12951", {
      headers: { "x-forwarded-for": "203.0.113.10" },
    });
    assert.equal(extractClientKey(req), "untrusted:direct");
  });

  // 3. Trusted proxy validates IPs, rejects conflicting headers, and rejects malformed IPs
  assert.equal(
    extractClientKeyFromHeaders(
      new Headers({ "x-forwarded-for": "203.0.113.5", "x-real-ip": "198.51.100.7" }),
      { trustedProxyMode: "reverse-proxy" }
    ),
    "untrusted:conflicting-headers"
  );
  assert.equal(
    extractClientKeyFromHeaders(
      new Headers({ "x-forwarded-for": "203.0.113.5, 198.51.100.7" }),
      { trustedProxyMode: "reverse-proxy" }
    ),
    "untrusted:conflicting-headers"
  );
  assert.equal(
    extractClientKeyFromHeaders(
      new Headers({ "x-forwarded-for": "999.999.1.1" }),
      { trustedProxyMode: "reverse-proxy" }
    ),
    "untrusted:malformed-ip"
  );
  assert.equal(
    extractClientKeyFromHeaders(
      new Headers({ forwarded: "for=\"[2001:db8::1]:443\"" }),
      { trustedProxyMode: "reverse-proxy" }
    ),
    "trusted:2001:db8::1"
  );

  // 4. Spoofed x-forwarded-for rotations under untrusted direct mode share bounded bucket -> hit 429
  const rateQuota = createQuotaState({
    maxRateLimitRequests: 2,
    maxGlobalRateLimitRequests: 10,
    devBudgetLimit: 20,
  });
  let upstreamCount = 0;
  const okSearch = async () => {
    upstreamCount += 1;
    return createJsonResponse({ success: true, data: [] });
  };
  await handleTrainSearchGet(
    new NextRequest("http://localhost/api/trains/search?q=alpha", {
      headers: { "x-forwarded-for": "198.51.100.1" },
    }),
    { apiKey: TEST_FAKE_API_KEY, quotaState: rateQuota, fetchFn: okSearch }
  );
  await handleTrainSearchGet(
    new NextRequest("http://localhost/api/trains/search?q=beta", {
      headers: { "x-forwarded-for": "198.51.100.2" },
    }),
    { apiKey: TEST_FAKE_API_KEY, quotaState: rateQuota, fetchFn: okSearch }
  );
  const blockedSpoof = await handleTrainSearchGet(
    new NextRequest("http://localhost/api/trains/search?q=gamma", {
      headers: { "x-forwarded-for": "198.51.100.3" },
    }),
    { apiKey: TEST_FAKE_API_KEY, quotaState: rateQuota, fetchFn: okSearch }
  );
  assert.equal(blockedSpoof.status, 429);
  assert.equal(upstreamCount, 2);

  // 5. SSR requests share global & bounded limits (never exempt) + cardinality attack hits globalRateLimiter
  const globalCappedQuota = createQuotaState({
    maxRateLimitRequests: 5,
    maxGlobalRateLimitRequests: 2,
    devBudgetLimit: 20,
  });
  const ssrKeyA = extractClientKeyFromHeaders(new Headers(), { isSsr: true });
  const ssrKeyB = extractClientKeyFromHeaders(new Headers(), { isSsr: true });
  assert.equal(ssrKeyA, "untrusted:ssr-direct");
  assert.equal(ssrKeyA, ssrKeyB);

  await searchTrains(
    { query: "k1", clientKey: "trusted:198.51.100.11" },
    { apiKey: TEST_FAKE_API_KEY, quotaState: globalCappedQuota, fetchFn: okSearch }
  );
  await searchTrains(
    { query: "k2", clientKey: "trusted:198.51.100.12" },
    { apiKey: TEST_FAKE_API_KEY, quotaState: globalCappedQuota, fetchFn: okSearch }
  );
  await assert.rejects(
    getTrainLiveStatus(
      { number: "12951", date: "2026-11-24", clientKey: ssrKeyA },
      { apiKey: TEST_FAKE_API_KEY, quotaState: globalCappedQuota, fetchFn: okSearch }
    ),
    (err) => err instanceof RailRadarServiceError && err.code === "RATE_LIMITED"
  );

  // 6. BoundedCooldownMap caps entries to prevent unbounded memory growth
  const cooldownMap = new BoundedCooldownMap(2);
  cooldownMap.set("a", 1);
  cooldownMap.set("b", 2);
  cooldownMap.set("c", 3);
  assert.equal(cooldownMap.size, 2);
  assert.equal(cooldownMap.get("a"), undefined);
});

test("Provider endpoint validation enforces HTTPS allowlists, rejects SSRF destinations and redirects", async () => {
  // Reject non-HTTPS, credentials, unexpected ports, queries, private/loopback/link-local IPs, foreign hosts
  const badUrls = [
    "http://api.railradar.in",
    "https://user:pass@api.railradar.in",
    "https://api.railradar.in:8443",
    "https://api.railradar.in/?redirect=1",
    "https://127.0.0.1",
    "https://169.254.169.254",
    "https://10.0.0.1",
    "https://[::1]",
    "https://localhost",
    "https://evil.example.com",
    "not a url",
  ];
  for (const url of badUrls) {
    assert.throws(
      () =>
        validateProviderEndpointUrl(url, {
          provider: "RailRadar",
          allowedHosts: ["api.railradar.in"],
          expectedExactPath: "/",
        }),
      (err) => err instanceof ProviderEndpointConfigError
    );
  }

  // Valid allowlisted endpoint normalizes cleanly
  const okUrl = validateProviderEndpointUrl("https://api.openweathermap.org/data/2.5/", {
    provider: "OpenWeather",
    allowedHosts: ["api.openweathermap.org"],
    expectedExactPath: "/data/2.5",
  });
  assert.equal(okUrl.url, "https://api.openweathermap.org/data/2.5");

  // Client-level invalid endpoint env & redirect rejections across RailRadar & OpenWeather
  await assert.rejects(
    searchTrains(
      { query: "12951", clientKey: "trusted:203.0.113.1" },
      {
        apiKey: TEST_FAKE_API_KEY,
        baseUrl: "http://169.254.169.254",
        quotaState: createQuotaState(),
        fetchFn: async () => createJsonResponse({}),
      }
    ),
    (err) => err instanceof RailRadarServiceError && err.code === "CONFIG_ERROR"
  );

  // Redirect responses are rejected explicitly
  let sawRedirectErrorMode = false;
  await assert.rejects(
    searchTrains(
      { query: "12951", clientKey: "trusted:203.0.113.1" },
      {
        apiKey: TEST_FAKE_API_KEY,
        quotaState: createQuotaState(),
        fetchFn: async (_url, init) => {
          sawRedirectErrorMode = init?.redirect === "error";
          return new Response(null, {
            status: 302,
            headers: { Location: "https://127.0.0.1/secret" },
          });
        },
      }
    ),
    (err) => err instanceof RailRadarServiceError && err.code === "UPSTREAM_ERROR"
  );
  assert.equal(sawRedirectErrorMode, true);

  await assert.rejects(
    getCurrentWeatherAtCoords(
      { lat: 19.0, lng: 72.8 },
      {
        apiKey: TEST_FAKE_API_KEY,
        quotaState: createWeatherQuotaState(),
        fetchFn: async () =>
          new Response(null, {
            status: 302,
            headers: { Location: "http://169.254.169.254/latest/meta-data" },
          }),
      }
    ),
    (err) => err instanceof WeatherServiceError && err.code === "PROVIDER_ERROR"
  );

  // Overpass custom URL requires explicit OVERPASS_ALLOWED_HOSTS
  await withTempEnv(
    { OVERPASS_API_URL: "https://internal.corp.local/api/interpreter", OVERPASS_ALLOWED_HOSTS: undefined },
    () => {
      assert.throws(
        () => resolveOverpassEndpointUrl(),
        (err) => err instanceof DiscoveryServiceError && err.code === "PROVIDER_ERROR"
      );
    }
  );
});

test("Server-only credential boundaries and security headers enforce safe defaults", () => {
  // 1. Server-only env & policy functions throw when called inside a simulated browser global window
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const prevWindow = globalThis.window;
  globalThis.window = {};
  try {
    assert.throws(() => getServerEnv());
    assert.throws(() => requireServerEnv("RAILRADAR_API_KEY"));
    assert.throws(() => getServerDeploymentPolicy());
    assert.throws(() => getQuotaStoreBackendInfo());
  } finally {
    if (hadWindow) {
      globalThis.window = prevWindow;
    } else {
      delete globalThis.window;
    }
  }

  // 2. Security headers on local HTTP production start (no HSTS / no upgrade-insecure-requests / no unsafe-eval / no *)
  const localProdHeaders = Object.fromEntries(
    buildSecurityHeaders({
      nodeEnv: "production",
      appUrl: "http://localhost:3000",
      maptilerConnectEnabled: false,
    }).map((h) => [h.key.toLowerCase(), h.value])
  );
  assert.equal(localProdHeaders["x-content-type-options"], "nosniff");
  assert.equal(localProdHeaders["referrer-policy"], "strict-origin-when-cross-origin");
  assert.equal(localProdHeaders["x-frame-options"], "DENY");
  assert.equal(
    localProdHeaders["permissions-policy"],
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()"
  );
  assert.equal(localProdHeaders["strict-transport-security"], undefined);
  assert.equal(localProdHeaders["content-security-policy"].includes("frame-ancestors 'none'"), true);
  assert.equal(localProdHeaders["content-security-policy"].includes("upgrade-insecure-requests"), false);
  const reportOnly = localProdHeaders["content-security-policy-report-only"];
  assert.equal(reportOnly.includes("unsafe-eval"), false);
  assert.equal(reportOnly.includes("api.maptiler.com"), false);
  assert.equal(/\s\*\s/.test(reportOnly), false);

  // 3. HTTPS production deployment enables HSTS (without includeSubDomains/preload) + upgrade-insecure-requests
  const httpsProdHeaders = Object.fromEntries(
    buildSecurityHeaders({
      nodeEnv: "production",
      appUrl: "https://railgaadi.example",
      maptilerConnectEnabled: true,
    }).map((h) => [h.key.toLowerCase(), h.value])
  );
  assert.equal(httpsProdHeaders["strict-transport-security"], "max-age=31536000");
  assert.equal(httpsProdHeaders["strict-transport-security"].includes("includeSubDomains"), false);
  assert.equal(httpsProdHeaders["strict-transport-security"].includes("preload"), false);
  assert.equal(httpsProdHeaders["content-security-policy"].includes("upgrade-insecure-requests"), true);
  assert.equal(
    httpsProdHeaders["content-security-policy-report-only"].includes("https://api.maptiler.com"),
    true
  );
});


test("NODE_ENV=test blocks real external provider calls by default and curated 02951 demo remains supported", async () => {
  await withTempEnv(
    {
      NODE_ENV: "test",
      RAILRADAR_DISABLE_UPSTREAM: undefined,
      OPENTOPOGRAPHY_DISABLE_UPSTREAM: undefined,
      OPENWEATHER_DISABLE_UPSTREAM: undefined,
      OVERPASS_DISABLE_UPSTREAM: undefined,
      DEMO_MODE_ENABLED: "1",
    },
    async () => {
      // Zero network calls allowed when fetchFn is omitted under NODE_ENV=test even without *_DISABLE_UPSTREAM
      await assert.rejects(
        () =>
          getTrainLiveStatus(
            { number: "12951", date: "2026-11-24", clientKey: "test-guard" },
            { apiKey: TEST_FAKE_API_KEY, quotaState: createQuotaState({ devBudgetLimit: 5 }) }
          ),
        (err) => err instanceof RailRadarServiceError && err.code === "BUDGET_EXCEEDED"
      );

      await assert.rejects(
        () =>
          fetchBoundedCop90Cell(
            { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
            { apiKey: TEST_FAKE_API_KEY, quotaState: createElevationQuotaState({ devBudgetLimit: 5 }) }
          ),
        (err) => err instanceof ElevationServiceError && err.code === "BUDGET_EXCEEDED"
      );

      await assert.rejects(
        () =>
          getCurrentWeatherAtCoords(
            { lat: 18.94, lng: 72.83 },
            { apiKey: TEST_FAKE_API_KEY, quotaState: createWeatherQuotaState({ devBudgetLimit: 5 }) }
          ),
        (err) => err instanceof WeatherServiceError && err.code === "BUDGET_EXCEEDED"
      );

      const discQuota = createDiscoveryQuotaState({ devBudgetLimit: 5 });
      const liveSeed = buildSampleLiveEnvelope().data;
      const parsedSeed = parseRailRadarLiveResponse({ success: true, data: liveSeed });
      await assert.rejects(
        () =>
          getJourneyGeographicalDiscovery(
            {
              ...parsedSeed,
              routeGeometry: buildDemoJourneyFixture("running", "12951", "2026-11-24").routeGeometry,
            },
            { quotaState: discQuota }
          ),
        (err) => err instanceof DiscoveryServiceError && err.code === "OVERPASS_DISABLED"
      );

      // Curated leading-zero demo train "02951" works across SSR & handlers while arbitrary numbers reject
      const demo02951Ssr = await resolveJourneyPageInitialData({
        trainNumber: "02951",
        departureDate: "2026-11-24",
        searchParams: { demo: "running" },
        headers: new Headers(),
      });
      assert.equal(demo02951Ssr.initialError, null);
      assert.equal(demo02951Ssr.initialJourney?.trainNumber, "02951");
      assert.equal(demo02951Ssr.initialJourney?.trainName, "Mumbai Central - New Delhi AC Special");
      assert.deepEqual(demo02951Ssr.initialJourney?.runDays, ["mon", "wed", "fri"]);

      const demoArbitrary = await resolveJourneyPageInitialData({
        trainNumber: "99999",
        departureDate: "2026-11-24",
        searchParams: { demo: "running" },
        headers: new Headers(),
      });
      assert.equal(demoArbitrary.initialJourney, null);
      assert.equal(demoArbitrary.initialError?.code, "INVALID_QUERY");
    }
  );
});

test("Static route context cache outlives 2-minute live telemetry expiration safely across Elevation, Discovery, and Weather (BUG-1)", async () => {
  await withTempEnv(
    {
      NODE_ENV: "development",
      LIVE_TRACKING_ENABLED: "1",
      ELEVATION_ENABLED: "1",
      OPENTOPOGRAPHY_COMMERCIAL_APPROVED: "1",
      WEATHER_ENABLED: "1",
      OPENWEATHER_BRAND_COMPLIANCE_APPROVED: "1",
      DISCOVERY_ENABLED: "1",
      OVERPASS_PROVIDER_VERIFIED: "1",
      RAILRADAR_API_KEY: TEST_FAKE_API_KEY,
      OPENTOPOGRAPHY_API_KEY: TEST_FAKE_API_KEY,
      OPENWEATHER_API_KEY: TEST_FAKE_API_KEY,
    },
    async () => {
      // Start at t0: live journey fetched & cached; future stops are scheduled after t0 + 1h
      let fakeClock = Date.parse("2026-11-24T20:00:00+05:30");
      const railQuota = createQuotaState({
        devBudgetLimit: 10,
        liveCacheTtlMs: 2 * 60_000,
        staticContextTtlMs: 60 * 60_000,
      });

      const baseEnvelope = buildSampleLiveEnvelope();
      const denseGeom = buildCompactElevationGeometry();
      const firstHalfPastIso = "2026-11-24T19:00:00+05:30";
      const futureScheduledIso = "2026-11-25T03:00:00+05:30";
      const secondFutureIso = "2026-11-25T07:30:00+05:30";
      const liveStops = [
        {
          sequence: 1,
          stationCode: "MMCT",
          stationName: "Mumbai Central",
          isHalt: true,
          status: "departed",
          scheduledDeparture: firstHalfPastIso,
          actualDeparture: firstHalfPastIso,
          provenance: "observed",
          lat: 19.12,
          lng: 72.82,
          distance: 0,
        },
        {
          sequence: 2,
          stationCode: "BVI",
          stationName: "Borivali",
          isHalt: true,
          status: "upcoming",
          scheduledArrival: futureScheduledIso,
          actualArrival: "2026-11-25T03:20:00+05:30",
          provenance: "predicted",
          delayArrival: 20,
          lat: 19.14,
          lng: 72.84,
          distance: 3.1,
        },
        {
          sequence: 3,
          stationCode: "NDLS",
          stationName: "New Delhi",
          isHalt: true,
          status: "upcoming",
          scheduledArrival: secondFutureIso,
          actualArrival: "2026-11-25T07:50:00+05:30",
          provenance: "predicted",
          delayArrival: 20,
          lat: 19.16,
          lng: 72.86,
          distance: 6.1,
        },
      ];

      let railRadarFetches = 0;
      const railFetch = async () => {
        railRadarFetches += 1;
        return createJsonResponse({
          success: true,
          data: {
            ...baseEnvelope.data,
            lastUpdatedAt: new Date(fakeClock - 30_000).toISOString(),
            geometry: {
              trainNumber: "12951",
              format: "geojson",
              geojson: {
                type: "Feature",
                properties: { trainNumber: "12951" },
                geometry: {
                  type: "LineString",
                  coordinates: denseGeom.coordinates,
                },
              },
            },
            route: liveStops,
          },
        });
      };

      const initialLive = await getTrainLiveStatus(
        { number: "12951", date: "2026-11-24", clientKey: "127.0.0.1" },
        {
          apiKey: TEST_FAKE_API_KEY,
          fetchFn: railFetch,
          quotaState: railQuota,
          now: () => fakeClock,
        }
      );
      assert.equal(railRadarFetches, 1);
      assert.equal(initialLive.status, "running");

      // Advance clock 3 minutes -> 2m liveCache expired, 60m staticRouteContextCache valid!
      fakeClock += 3 * 60_000;
      assert.equal(
        railQuota.liveCache.get(buildLiveCacheKey("12951", "2026-11-24"), fakeClock),
        undefined
      );
      const staticOnly = resolveEnrichmentJourneyContext({
        quotaState: railQuota,
        trainNumber: "12951",
        departureDate: "2026-11-24",
        nowMs: fakeClock,
      });
      assert.ok(staticOnly);
      assert.equal(staticOnly.source, "static-route-context");
      assert.equal(staticOnly.journey.isStaticContextOnly, true);
      assert.equal(staticOnly.journey.progress.coordinates, null);
      assert.equal(staticOnly.journey.nextHalt, null);

      // Scenario 1: Elevation succeeds with unavailable live marker & 0 RailRadar calls
      const validTiff = createSyntheticElevationGeoTiff({
        width: 10,
        height: 10,
        originX: 72.81,
        originY: 19.17,
        resX: 0.006,
        resY: -0.006,
        values: () => 42,
      });
      const elevRes = await handleTrainElevationGet(
        new NextRequest("http://localhost/api/trains/12951/elevation?date=2026-11-24"),
        "12951",
        {
          railRadarQuotaState: railQuota,
          quotaState: createElevationQuotaState(),
          apiKey: TEST_FAKE_API_KEY,
          now: () => fakeClock,
          fetchFn: async () => new Response(validTiff, { status: 200 }),
        }
      );
      assert.equal(elevRes.status, 200);
      const elevBody = await elevRes.json();
      assert.equal(elevBody.stats.trainPositionKind, "unavailable");
      assert.equal(elevBody.stats.coveredGeometryKm, null);
      assert.equal(railRadarFetches, 1);

      // Scenario 2: Discovery succeeds on static section with unknown statuses (no ahead/passed/near-train)
      const discRes = await handleTrainDiscoveryGet(
        new NextRequest("http://localhost/api/trains/12951/discovery?date=2026-11-24&section=0"),
        "12951",
        {
          railRadarQuotaState: railQuota,
          quotaState: createDiscoveryQuotaState({ devBudgetLimit: 5 }),
          now: () => fakeClock,
          fetchFn: async () =>
            createJsonResponse({
              elements: [
                {
                  type: "node",
                  id: 901,
                  lat: 19.14,
                  lon: 72.84,
                  tags: { natural: "peak", name: "Hill Crest" },
                },
              ],
            }),
        }
      );
      assert.equal(discRes.status, 200);
      const discBody = await discRes.json();
      assert.equal(discBody.coverage.telemetryBasis, "unavailable");
      assert.ok(discBody.features.length >= 1);
      assert.ok(discBody.features.every((f) => f.journeyStatus === "unknown"));
      assert.equal(railRadarFetches, 1);

      // Scenario 3: Weather withholds live currentWeather and matches ONLY future scheduled stops
      const slotSec = Math.floor(Date.parse(futureScheduledIso) / 1000);
      const weatherRes = await handleTrainWeatherGet(
        new NextRequest("http://localhost/api/trains/12951/weather?date=2026-11-24"),
        "12951",
        {
          railRadarQuotaState: railQuota,
          quotaState: createWeatherQuotaState({ devBudgetLimit: 10 }),
          apiKey: TEST_FAKE_API_KEY,
          now: () => fakeClock,
          fetchFn: async () =>
            createJsonResponse({
              city: { name: "Station" },
              list: [
                {
                  dt: slotSec,
                  main: { temp: 24, feels_like: 24, humidity: 60, pressure: 1012 },
                  weather: [{ id: 800, main: "Clear", description: "clear sky", icon: "01d" }],
                  wind: { speed: 2.0, deg: 90 },
                  clouds: { all: 5 },
                  pop: 0.1,
                },
                {
                  dt: Math.floor(Date.parse(secondFutureIso) / 1000),
                  main: { temp: 21, feels_like: 21, humidity: 55, pressure: 1013 },
                  weather: [{ id: 801, main: "Clouds", description: "few clouds", icon: "02d" }],
                  wind: { speed: 3.0, deg: 120 },
                  clouds: { all: 20 },
                  pop: 0.2,
                },
              ],
            }),
        }
      );
      assert.equal(weatherRes.status, 200);
      const weatherBody = await weatherRes.json();
      assert.equal(weatherBody.currentWeather, null);
      assert.equal(weatherBody.positionContext.kind, "unavailable");
      assert.ok(!weatherBody.upcomingStations.some((u) => u.stationCode === "MMCT"));
      assert.ok(weatherBody.upcomingStations.some((u) => u.stationCode === "BVI" && u.arrivalProvenance === "scheduled"));
      assert.equal(railRadarFetches, 1);

      // Scenario 4 & 5: Train number & departure date isolation
      assert.equal(
        resolveEnrichmentJourneyContext({
          quotaState: railQuota,
          trainNumber: "12951",
          departureDate: "2026-11-25",
          nowMs: fakeClock,
        }),
        null
      );
      assert.equal(
        resolveEnrichmentJourneyContext({
          quotaState: railQuota,
          trainNumber: "12952",
          departureDate: "2026-11-24",
          nowMs: fakeClock,
        }),
        null
      );

      // Scenario 6: Feature-disabled policy blocks enrichment even when static context exists
      await withTempEnv(
        { ELEVATION_ENABLED: "0", OPENTOPOGRAPHY_COMMERCIAL_APPROVED: "0" },
        async () => {
          const blockedElev = await handleTrainElevationGet(
            new NextRequest("http://localhost/api/trains/12951/elevation?date=2026-11-24"),
            "12951",
            { railRadarQuotaState: railQuota, now: () => fakeClock }
          );
          assert.notEqual(blockedElev.status, 200);
        }
      );

      // Scenario 7: Tampered stopSequenceFingerprint fails closed cleanly
      const staticKey = buildStaticRouteContextKey("12951", "2026-11-24");
      const savedCtx = railQuota.staticRouteContextCache.get(staticKey, fakeClock);
      assert.ok(savedCtx);
      assert.equal(
        savedCtx.stopSequenceFingerprint,
        computeStopSequenceFingerprint(savedCtx.stops)
      );
      railQuota.staticRouteContextCache.set(
        staticKey,
        { ...savedCtx, stopSequenceFingerprint: "stops-tampered" },
        fakeClock
      );
      assert.equal(
        resolveEnrichmentJourneyContext({
          quotaState: railQuota,
          trainNumber: "12951",
          departureDate: "2026-11-24",
          nowMs: fakeClock,
        }),
        null
      );

      // Scenario 8: Manual refresh updates both liveCache & staticRouteContextCache
      const refreshedLive = await getTrainLiveStatus(
        { number: "12951", date: "2026-11-24", refresh: true, clientKey: "127.0.0.1" },
        {
          apiKey: TEST_FAKE_API_KEY,
          fetchFn: railFetch,
          quotaState: railQuota,
          now: () => fakeClock,
        }
      );
      assert.equal(refreshedLive.cached, false);
      assert.equal(railRadarFetches, 2);
      assert.ok(railQuota.staticRouteContextCache.get(staticKey, fakeClock));

      // Scenario 9: Both 2m liveCache and 60m staticRouteContextCache expired -> 409 reload prompt & 0 RailRadar calls
      fakeClock += 65 * 60_000;
      const expiredElev = await handleTrainElevationGet(
        new NextRequest("http://localhost/api/trains/12951/elevation?date=2026-11-24"),
        "12951",
        { railRadarQuotaState: railQuota, now: () => fakeClock }
      );
      const expiredDisc = await handleTrainDiscoveryGet(
        new NextRequest("http://localhost/api/trains/12951/discovery?date=2026-11-24"),
        "12951",
        { railRadarQuotaState: railQuota, now: () => fakeClock }
      );
      const expiredWeather = await handleTrainWeatherGet(
        new NextRequest("http://localhost/api/trains/12951/weather?date=2026-11-24"),
        "12951",
        { railRadarQuotaState: railQuota, now: () => fakeClock }
      );
      assert.equal(expiredElev.status, 409);
      assert.equal(expiredDisc.status, 409);
      assert.equal(expiredWeather.status, 409);
      assert.equal(railRadarFetches, 2);
    }
  );
});

test("OpenTopography timeout bounds, malformed values, and multi-cell profile deadline enforcement (BUG-2)", async () => {
  await withTempEnv({ OPENTOPOGRAPHY_TIMEOUT_MS: undefined }, () => {
    assert.equal(resolveOpenTopographyTimeoutMs(), 60_000);
    assert.equal(resolveOpenTopographyTimeoutMs(45_000), 45_000);
    // Rejects NaN, Infinity, negative, zero, and fractional values to default 60,000
    assert.equal(resolveOpenTopographyTimeoutMs(Number.NaN), 60_000);
    assert.equal(resolveOpenTopographyTimeoutMs(Number.POSITIVE_INFINITY), 60_000);
    assert.equal(resolveOpenTopographyTimeoutMs(0), 60_000);
    assert.equal(resolveOpenTopographyTimeoutMs(-500), 60_000);
    assert.equal(resolveOpenTopographyTimeoutMs(1500.75), 60_000);
    // Prevents sub-minimum override bypass & clamps upper bound cleanly
    assert.equal(resolveOpenTopographyTimeoutMs(1), 1_000);
    assert.equal(resolveOpenTopographyTimeoutMs(25), 1_000);
    assert.equal(resolveOpenTopographyTimeoutMs(999_999), 120_000);
  });

  await withTempEnv({ OPENTOPOGRAPHY_TIMEOUT_MS: "60000.5" }, () => {
    assert.equal(resolveOpenTopographyTimeoutMs(), 60_000);
  });
  await withTempEnv({ OPENTOPOGRAPHY_TIMEOUT_MS: "12000abc" }, () => {
    assert.equal(resolveOpenTopographyTimeoutMs(), 60_000);
  });
  await withTempEnv({ OPENTOPOGRAPHY_TIMEOUT_MS: "500" }, () => {
    assert.equal(resolveOpenTopographyTimeoutMs(), 1_000);
  });
  await withTempEnv({ OPENTOPOGRAPHY_TIMEOUT_MS: "75000" }, () => {
    assert.equal(resolveOpenTopographyTimeoutMs(), 75_000);
  });
  assert.equal(resolveOpenTopographyProfileDeadlineMs(), 150_000);
  assert.equal(resolveOpenTopographyProfileDeadlineMs(250), 1_000);

  // Profile-wide deadline halts multi-cell loop cleanly with PROVIDER_TIMEOUT before 2nd cell runs
  const longGeometry = {
    type: "LineString",
    coordinates: [
      [72.82, 19.0],
      [73.9, 20.1],
      [75.1, 21.3],
    ],
    bounds: [72.82, 19.0, 75.1, 21.3],
    totalDistanceKm: 340,
    pointCount: 3,
    isDivertedRoute: false,
    hasGeometryGaps: false,
    source: "provider-live",
    scope: "scheduled",
    trainNumberMatches: true,
  };
  const dummyJourney = {
    ...buildDemoJourneyFixture("running", "12951", "2026-11-24"),
    isDemo: false,
    routeGeometry: {
      scheduledRoute: longGeometry,
      diversionSegments: [],
      stationCoordinatesCount: 2,
      hasValidTrackGeometry: true,
      hasSchematicFallback: false,
      hasGeometryGaps: false,
      isDivertedRoute: false,
      warnings: [],
    },
  };

  let clock = 1_000_000;
  let cellCalls = 0;
  const smallTiff = createSyntheticElevationGeoTiff({
    width: 6,
    height: 6,
    originX: 72.7,
    originY: 20.5,
    resX: 0.4,
    resY: -0.4,
    values: () => 100,
  });
  await assert.rejects(
    getRouteElevationProfile(
      { journey: dummyJourney },
      {
        apiKey: TEST_FAKE_API_KEY,
        quotaState: createElevationQuotaState({ devBudgetLimit: 20 }),
        profileDeadlineMs: 1_500,
        now: () => clock,
        fetchFn: async () => {
          cellCalls += 1;
          clock += 2_000;
          return new Response(smallTiff, { status: 200 });
        },
      }
    ),
    (err) => err instanceof ElevationServiceError && err.code === "PROVIDER_TIMEOUT"
  );
  assert.equal(cellCalls, 1);
});

test("Streamed GeoTIFF response bounds abort oversized, lying, chunked, malformed, and invalid-magic payloads (INFRA-2)", async () => {
  const validBuf = new Uint8Array(
    createSyntheticElevationGeoTiff({
      width: 6,
      height: 6,
      originX: 72.81,
      originY: 19.17,
      resX: 0.006,
      resY: -0.006,
      values: () => 88,
    })
  );

  // 1. Multi-chunk valid TIFF stream succeeds cleanly
  const splitIdx = Math.floor(validBuf.byteLength / 2);
  const multiChunkStream = new ReadableStream({
    start(controller) {
      controller.enqueue(validBuf.subarray(0, splitIdx));
      controller.enqueue(validBuf.subarray(splitIdx));
      controller.close();
    },
  });
  const decodedOk = await fetchBoundedCop90Cell(
    { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
    {
      apiKey: TEST_FAKE_API_KEY,
      maxResponseBytes: validBuf.byteLength + 128,
      fetchFn: async () => new Response(multiChunkStream, { status: 200 }),
    }
  );
  assert.equal(decodedOk.width, 6);

  // 2. Oversized Content-Length rejects early & aborts signal without reading body
  let headerOverflowAborted = false;
  let bodyReadAttempted = false;
  await assert.rejects(
    fetchBoundedCop90Cell(
      { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
      {
        apiKey: TEST_FAKE_API_KEY,
        maxResponseBytes: 100,
        fetchFn: async (_u, init) => {
          init.signal.addEventListener("abort", () => {
            headerOverflowAborted = true;
          });
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "Content-Length": "500" }),
            body: {
              getReader() {
                bodyReadAttempted = true;
                return { read: async () => ({ done: true }), releaseLock() {} };
              },
            },
          };
        },
      }
    ),
    (err) => err instanceof ElevationServiceError && err.code === "UNSUPPORTED_RASTER_FORMAT"
  );
  assert.equal(headerOverflowAborted, true);
  assert.equal(bodyReadAttempted, false);

  // 3. Lying Content-Length (says 50 bytes, streams >100 bytes) cancels stream and aborts
  let lyingCancelled = false;
  let lyingAborted = false;
  const lyingStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([0x49, 0x49, 0x2a, 0x00, 1, 2, 3, 4]));
      controller.enqueue(new Uint8Array(120));
    },
    cancel() {
      lyingCancelled = true;
    },
  });
  await assert.rejects(
    fetchBoundedCop90Cell(
      { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
      {
        apiKey: TEST_FAKE_API_KEY,
        maxResponseBytes: 64,
        fetchFn: async (_u, init) => {
          init.signal.addEventListener("abort", () => {
            lyingAborted = true;
          });
          return new Response(lyingStream, {
            status: 200,
            headers: { "Content-Length": "50" },
          });
        },
      }
    ),
    (err) => err instanceof ElevationServiceError && err.code === "UNSUPPORTED_RASTER_FORMAT"
  );
  assert.equal(lyingCancelled, true);
  assert.equal(lyingAborted, true);

  // 4. Absent Content-Length chunked overflow cancels mid-stream without exhausting memory
  let pulls = 0;
  let chunkedCancelled = false;
  const chunkedStream = new ReadableStream({
    pull(controller) {
      pulls += 1;
      if (pulls === 1) {
        controller.enqueue(new Uint8Array([0x49, 0x49, 0x2a, 0x00, ...new Array(36).fill(1)]));
      } else {
        controller.enqueue(new Uint8Array(40));
      }
    },
    cancel() {
      chunkedCancelled = true;
    },
  },
  new CountQueuingStrategy({ highWaterMark: 0 })
  );
  await assert.rejects(
    fetchBoundedCop90Cell(
      { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
      {
        apiKey: TEST_FAKE_API_KEY,
        maxResponseBytes: 64,
        fetchFn: async () => new Response(chunkedStream, { status: 200 }),
      }
    ),
    (err) => err instanceof ElevationServiceError && err.code === "UNSUPPORTED_RASTER_FORMAT"
  );
  assert.equal(pulls, 2);
  assert.equal(chunkedCancelled, true);

  // 5. Malformed non-numeric Content-Length still allows bounded valid TIFF stream
  const badLenStream = new ReadableStream({
    start(controller) {
      controller.enqueue(validBuf);
      controller.close();
    },
  });
  const decodedMalformedLen = await fetchBoundedCop90Cell(
    { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
    {
      apiKey: TEST_FAKE_API_KEY,
      maxResponseBytes: validBuf.byteLength + 64,
      fetchFn: async () =>
        new Response(badLenStream, {
          status: 200,
          headers: { "Content-Length": "-99invalid" },
        }),
    }
  );
  assert.equal(decodedMalformedLen.width, 6);

  // 6. Invalid TIFF magic header rejected fast in stream
  let htmlCancelled = false;
  const htmlStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("<html>Rate limited</html>"));
    },
    cancel() {
      htmlCancelled = true;
    },
  });
  await assert.rejects(
    fetchBoundedCop90Cell(
      { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
      {
        apiKey: TEST_FAKE_API_KEY,
        maxResponseBytes: 10_000,
        fetchFn: async () => new Response(htmlStream, { status: 200 }),
      }
    ),
    (err) => err instanceof ElevationServiceError && err.code === "UNSUPPORTED_RASTER_FORMAT"
  );
  assert.equal(htmlCancelled, true);

  // 7. Mid-stream network error maps to sanitized PROVIDER_ERROR without key leakage
  const brokenStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([0x49, 0x49, 0x2a, 0x00]));
    },
    pull(controller) {
      controller.error(new Error(`Socket reset for ${TEST_FAKE_API_KEY}`));
    },
  });
  await assert.rejects(
    fetchBoundedCop90Cell(
      { south: 19.1, north: 19.2, west: 72.8, east: 72.9 },
      {
        apiKey: TEST_FAKE_API_KEY,
        fetchFn: async () => new Response(brokenStream, { status: 200 }),
      }
    ),
    (err) =>
      err instanceof ElevationServiceError &&
      err.code === "PROVIDER_ERROR" &&
      !err.message.includes(TEST_FAKE_API_KEY)
  );
});

test("RailRadar manual refresh cooldown vs bounded failure backoff semantics (BUG-5)", async () => {
  let fakeClock = 1_700_000_000_000;
  const quotaState = createQuotaState({ devBudgetLimit: 5 });

  // 1. Timeout must NOT impose 30s success cooldown; uses 5s bounded backoff & counts budget
  let calls = 0;
  const timeoutFetch = async () => {
    calls += 1;
    const err = new Error("aborted");
    err.name = "AbortError";
    throw err;
  };

  await assert.rejects(
    getTrainLiveStatus(
      { number: "12951", date: "2026-11-24", refresh: true, clientKey: "u1" },
      { apiKey: TEST_FAKE_API_KEY, fetchFn: timeoutFetch, quotaState, now: () => fakeClock }
    ),
    (err) => err instanceof RailRadarServiceError && err.code === "UPSTREAM_TIMEOUT"
  );
  assert.equal(calls, 1);
  assert.equal(quotaState.upstreamCallsCount, 1);

  // Within 5s failure backoff -> blocks retry locally without firing upstream
  fakeClock += 2_000;
  await assert.rejects(
    getTrainLiveStatus(
      { number: "12951", date: "2026-11-24", refresh: true, clientKey: "u1" },
      { apiKey: TEST_FAKE_API_KEY, fetchFn: timeoutFetch, quotaState, now: () => fakeClock }
    ),
    (err) =>
      err instanceof RailRadarServiceError &&
      err.code === "RATE_LIMITED" &&
      err.retryAfterSeconds <= 5
  );
  assert.equal(calls, 1);

  // After 5s failure backoff expires (well before 30s!) -> manual refresh succeeds cleanly
  fakeClock += 4_000;
  const okAfterTimeout = await getTrainLiveStatus(
    { number: "12951", date: "2026-11-24", refresh: true, clientKey: "u1" },
    {
      apiKey: TEST_FAKE_API_KEY,
      fetchFn: async () => {
        calls += 1;
        return createJsonResponse(buildSampleLiveEnvelope());
      },
      quotaState,
      now: () => fakeClock,
    }
  );
  assert.equal(okAfterTimeout.cached, false);
  assert.equal(calls, 2);

  // Now 30s success cooldown IS active -> cached read & early refresh serve cached copy with 0 upstream calls
  fakeClock += 10_000;
  const servedFromCooldown = await getTrainLiveStatus(
    { number: "12951", date: "2026-11-24", refresh: true, clientKey: "u1" },
    { apiKey: TEST_FAKE_API_KEY, fetchFn: timeoutFetch, quotaState, now: () => fakeClock }
  );
  assert.equal(servedFromCooldown.cached, true);
  assert.equal(calls, 2);

  // Missing local API key config failure costs 0 budget and sets 0 cooldowns
  await withTempEnv({ RAILRADAR_API_KEY: "" }, async () => {
    const cfgQuota = createQuotaState({ devBudgetLimit: 2 });
    await assert.rejects(
      getTrainLiveStatus(
        { number: "12951", date: "2026-11-24", clientKey: "u2" },
        { fetchFn: timeoutFetch, quotaState: cfgQuota, now: () => fakeClock }
      ),
      (err) => err instanceof RailRadarServiceError && err.code === "CONFIG_ERROR"
    );
    assert.equal(cfgQuota.upstreamCallsCount, 0);
  });

  // Upstream HTTP 429 respects Retry-After (e.g., 8s) cleanly without setting 30s success cooldown
  const quota429 = createQuotaState({ devBudgetLimit: 5 });
  let clock429 = 1_700_001_000_000;
  let calls429 = 0;
  await assert.rejects(
    getTrainLiveStatus(
      { number: "12951", date: "2026-11-24", clientKey: "u3" },
      {
        apiKey: TEST_FAKE_API_KEY,
        quotaState: quota429,
        now: () => clock429,
        fetchFn: async () => {
          calls429 += 1;
          return createJsonResponse(
            { success: false, error: { code: "TOO_MANY_REQUESTS", message: "Slow down" } },
            429,
            { "Retry-After": "8" }
          );
        },
      }
    ),
    (err) => err instanceof RailRadarServiceError && err.code === "RATE_LIMITED" && err.retryAfterSeconds === 8
  );
  clock429 += 5_000;
  await assert.rejects(
    getTrainLiveStatus(
      { number: "12951", date: "2026-11-24", clientKey: "u3" },
      { apiKey: TEST_FAKE_API_KEY, quotaState: quota429, now: () => clock429, fetchFn: timeoutFetch }
    ),
    (err) => err instanceof RailRadarServiceError && err.code === "RATE_LIMITED"
  );
  assert.equal(calls429, 1);

  // Exhausted dev budget rejects before upstream while valid liveCache reads keep working
  const capped = createQuotaState({ devBudgetLimit: 1 });
  const seeded = await getTrainLiveStatus(
    { number: "12951", date: "2026-11-24", clientKey: "u4" },
    {
      apiKey: TEST_FAKE_API_KEY,
      quotaState: capped,
      now: () => fakeClock,
      fetchFn: async () => createJsonResponse(buildSampleLiveEnvelope()),
    }
  );
  assert.equal(seeded.cached, false);
  const stillCached = await getTrainLiveStatus(
    { number: "12951", date: "2026-11-24", clientKey: "u4" },
    { apiKey: TEST_FAKE_API_KEY, quotaState: capped, now: () => fakeClock, fetchFn: timeoutFetch }
  );
  assert.equal(stillCached.cached, true);
  await assert.rejects(
    getTrainLiveStatus(
      { number: "12002", date: "2026-11-24", clientKey: "u4" },
      { apiKey: TEST_FAKE_API_KEY, quotaState: capped, now: () => fakeClock, fetchFn: timeoutFetch }
    ),
    (err) => err instanceof RailRadarServiceError && err.code === "BUDGET_EXCEEDED"
  );
});

test("Circular/loop routes enforce canonical stop sequence disambiguation & coordinate cache reuse (BUG-9)", async () => {
  const baseJourney = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const baseEvalMs = Date.parse(baseJourney.evaluatedAt);
  const sharedCoords = { lat: 25.223, lng: 75.857 };

  // Build loop journey visiting station code "LOOP" at sequence 12 (+3h) and sequence 24 (+9h) sharing coords
  const stops = baseJourney.stops.map((s, idx) => {
    if (idx < 10) {
      return { ...s, state: "passed" };
    }
    if (idx === 11 || idx === 23) {
      const arrivalIso = new Date(
        baseEvalMs + (idx === 11 ? 3 : 9) * 3600_000
      ).toISOString();
      return {
        ...s,
        isHalt: true,
        stationCode: "LOOP",
        stationName: "Circular Loop Jn",
        state: "upcoming",
        coordinates: sharedCoords,
        scheduledArrival: arrivalIso,
        actualOrEstimatedArrival: arrivalIso,
      };
    }
    return { ...s, state: "upcoming" };
  });

  const loopJourney = { ...baseJourney, stops };
  const visit1Seq = stops[11].sequence;
  const visit2Seq = stops[23].sequence;

  const slotBaseSec = Math.floor(baseEvalMs / 1000);
  let forecastCalls = 0;
  const mockWeatherFetch = async (urlStr) => {
    const u = new URL(urlStr);
    if (u.pathname.endsWith("/weather")) {
      return createJsonResponse({
        coord: { lon: 75.857, lat: 25.223 },
        weather: [{ id: 800, main: "Clear", description: "clear sky", icon: "01d" }],
        main: { temp: 25, feels_like: 25, humidity: 50, pressure: 1012 },
        wind: { speed: 2.5, deg: 100 },
        clouds: { all: 0 },
        dt: slotBaseSec,
        name: "Kota",
      });
    }
    forecastCalls += 1;
    const isSharedLoop = Math.abs(Number(u.searchParams.get("lat")) - sharedCoords.lat) < 0.01;
    return createJsonResponse({
      city: { name: "Station" },
      list: Array.from({ length: 10 }, (_, k) => ({
        dt: slotBaseSec + k * 3 * 3600,
        main: {
          temp: isSharedLoop ? 18 + k * 2 : 24,
          feels_like: 20,
          humidity: 55,
          pressure: 1013,
        },
        weather: [{ id: 800, main: "Clear", description: "clear", icon: "01d" }],
        clouds: { all: 10 },
        wind: { speed: 2.0, deg: 90 },
        pop: isSharedLoop ? k / 10 : 0.1,
      })),
    });
  };

  // 1. Ambiguous station-code-only request ("LOOP" without sequence) rejects cleanly with 400 INVALID_QUERY
  await assert.rejects(
    getJourneyWeather(loopJourney, {
      apiKey: TEST_FAKE_API_KEY,
      quotaState: createWeatherQuotaState({ devBudgetLimit: 20 }),
      fetchFn: mockWeatherFetch,
      now: () => baseEvalMs,
      singleStationCode: "LOOP",
    }),
    (err) => err instanceof WeatherServiceError && err.code === "INVALID_QUERY" && err.httpStatus === 400
  );

  // 2. Requesting outbound visit1Seq then return visit2Seq matches different arrival slots while sharing forecast cache
  const sharedQuota = createWeatherQuotaState({ devBudgetLimit: 20 });
  await getJourneyWeather(loopJourney, {
    apiKey: TEST_FAKE_API_KEY,
    quotaState: sharedQuota,
    fetchFn: mockWeatherFetch,
    now: () => baseEvalMs,
    singleStationCode: "LOOP",
    singleStationSequence: visit1Seq,
  });
  const callsAfterVisit1 = forecastCalls;

  const visit2Result = await getJourneyWeather(loopJourney, {
    apiKey: TEST_FAKE_API_KEY,
    quotaState: sharedQuota,
    fetchFn: mockWeatherFetch,
    now: () => baseEvalMs,
    singleStationCode: "LOOP",
    singleStationSequence: visit2Seq,
  });

  // Second visit reuses cached OpenWeather series at shared coords (0 additional /forecast HTTP calls)
  assert.equal(forecastCalls, callsAfterVisit1);
  assert.equal(visit2Result.requestsUsedThisCall, 0);
  const v2Item = visit2Result.upcomingStations.find(
    (s) => s.stationCode === "LOOP" && s.sequence === visit2Seq
  );
  assert.ok(v2Item);
  assert.equal(v2Item.matchStatus, "matched");
  assert.equal(v2Item.weather?.temperatureC, 24); // slot k=3 -> 18 + 3*2 = 24C

  // 3. Passed/ineligible stop inspection returns explicit structured 422 error instead of silent empty 200
  await assert.rejects(
    getJourneyWeather(loopJourney, {
      apiKey: TEST_FAKE_API_KEY,
      quotaState: sharedQuota,
      fetchFn: mockWeatherFetch,
      now: () => baseEvalMs,
      singleStationCode: stops[0].stationCode,
      singleStationSequence: stops[0].sequence,
    }),
    (err) => err instanceof WeatherServiceError && err.code === "INVALID_QUERY" && err.httpStatus === 422
  );
});


test("BUG-4: Average journey speed enforces interval, distance-system, diversion, repeated-station, and stale correspondence", () => {
  const mkBaseEnvelope = (overrides = {}) =>
    buildSampleLiveEnvelope({
      status: "running",
      isLive: true,
      trackingMode: "real-time",
      lastUpdatedAt: "2026-11-24T22:00:00+05:30",
      currentLocation: {
        stationCode: "BRC",
        stationName: "Vadodara Jn",
        sequence: 3,
        status: "departed",
        distanceFromOriginKm: 400,
      },
      train: {
        number: "12951",
        name: "Rajdhani",
        source: { code: "MMCT", name: "Mumbai Central" },
        destination: { code: "NDLS", name: "New Delhi" },
        distance: 1388.9,
      },
      route: [
        {
          sequence: 1,
          stationCode: "MMCT",
          stationName: "Mumbai Central",
          isHalt: true,
          status: "departed",
          scheduledDeparture: "2026-11-24T17:00:00+05:30",
          actualDeparture: "2026-11-24T17:00:00+05:30",
          provenance: "observed",
          delayDeparture: 0,
          distance: 0,
        },
        {
          sequence: 2,
          stationCode: "BVI",
          stationName: "Borivali",
          isHalt: true,
          status: "departed",
          scheduledArrival: "2026-11-24T17:30:00+05:30",
          actualArrival: "2026-11-24T17:30:00+05:30",
          provenance: "observed",
          delayArrival: 0,
          distance: 30,
        },
        {
          sequence: 3,
          stationCode: "BRC",
          stationName: "Vadodara Jn",
          isHalt: true,
          status: "departed",
          scheduledArrival: "2026-11-24T21:00:00+05:30",
          actualArrival: "2026-11-24T21:00:00+05:30",
          provenance: "observed",
          delayArrival: 0,
          distance: 400,
        },
        {
          sequence: 4,
          stationCode: "NDLS",
          stationName: "New Delhi",
          isHalt: true,
          status: "upcoming",
          scheduledArrival: "2026-11-25T08:00:00+05:30",
          actualArrival: "2026-11-25T08:00:00+05:30",
          provenance: "predicted",
          delayArrival: 0,
          distance: 1388.9,
        },
      ],
      ...overrides,
    });

  // 1. Normal aligned running journey uses observed station interval (MMCT 0km 17:00 -> BRC 400km 21:00 = 100.0 km/h)
  const normalParsed = parseRailRadarLiveResponse(mkBaseEnvelope(), {
    nowMs: Date.parse("2026-11-24T22:00:30+05:30"),
  });
  const normalStats = computeJourneyAnalytics(normalParsed);
  assert.equal(normalStats.speed.averageJourneySpeedIncludingStopsKmh, 100);
  assert.equal(normalStats.speed.provenance, "observed");
  assert.equal(normalStats.speed.scope, "origin-to-last-observed-stop");
  assert.equal(normalStats.speed.distanceSystem, "timetable-km");
  assert.equal(normalStats.speed.fromStationCode, "MMCT");
  assert.equal(normalStats.speed.toStationCode, "BRC");

  // 2. Completed journey with OBSERVED destination arrival uses origin-to-destination
  const completedObs = parseRailRadarLiveResponse(
    mkBaseEnvelope({
      status: "completed",
      lastUpdatedAt: "2026-11-25T08:05:00+05:30",
      currentLocation: {
        stationCode: "NDLS",
        stationName: "New Delhi",
        sequence: 4,
        status: "at-station",
        distanceFromOriginKm: 1388.9,
      },
      route: mkBaseEnvelope().data.route.map((s, idx) =>
        idx === 3 ? { ...s, status: "departed", provenance: "observed" } : s
      ),
    }),
    { nowMs: Date.parse("2026-11-25T08:10:00+05:30") }
  );
  const completedObsStats = computeJourneyAnalytics(completedObs);
  assert.equal(completedObsStats.speed.scope, "origin-to-destination");
  assert.equal(completedObsStats.speed.provenance, "observed");
  assert.equal(completedObsStats.speed.basisDistanceKm, 1388.9);

  // 3. Completed journey with ESTIMATED destination endpoint must NOT label full journey observed
  const completedPred = parseRailRadarLiveResponse(
    mkBaseEnvelope({
      status: "completed",
      lastUpdatedAt: "2026-11-25T08:05:00+05:30",
      currentLocation: {
        stationCode: "NDLS",
        stationName: "New Delhi",
        sequence: 4,
        status: "at-station",
        distanceFromOriginKm: 1388.9,
      },
    }),
    { nowMs: Date.parse("2026-11-25T08:10:00+05:30") }
  );
  const completedPredStats = computeJourneyAnalytics(completedPred);
  assert.equal(completedPredStats.speed.scope, "origin-to-last-observed-stop");
  assert.equal(completedPredStats.speed.toStationCode, "BRC");

  // 4. Missing origin departure falls back to partial-observed interval (BVI -> BRC), never claimed full-journey
  const missingOriginParsed = parseRailRadarLiveResponse(
    mkBaseEnvelope({
      route: mkBaseEnvelope().data.route.map((s, idx) =>
        idx === 0 ? { ...s, actualDeparture: null, provenance: "scheduled" } : s
      ),
    }),
    { nowMs: Date.parse("2026-11-24T22:00:30+05:30") }
  );
  const partialSpeed = computeJourneyAnalytics(missingOriginParsed).speed;
  assert.equal(partialSpeed.provenance, "partial-observed");
  assert.equal(partialSpeed.scope, "observed-stop-interval");
  assert.equal(partialSpeed.fromStationCode, "BVI");
  assert.equal(partialSpeed.toStationCode, "BRC");

  // 5. Stale current position without >=2 aligned observed stops returns null
  const staleNoObsPair = parseRailRadarLiveResponse(
    mkBaseEnvelope({
      lastUpdatedAt: "2026-11-24T20:00:00+05:30",
      currentLocation: {
        stationCode: "BVI",
        stationName: "Borivali",
        sequence: 2,
        status: "departed",
        distanceFromOriginKm: 220,
      },
      route: mkBaseEnvelope().data.route.slice(0, 2).map((s, idx) =>
        idx === 1 ? { ...s, actualArrival: null, provenance: "predicted" } : s
      ),
    }),
    { nowMs: Date.parse("2026-11-24T20:10:00+05:30") } // 10m old -> outdated/stale
  );
  assert.equal(
    computeJourneyAnalytics(staleNoObsPair).speed.averageJourneySpeedIncludingStopsKmh,
    null
  );

  // 6. Contradictory current-position distance (at-station KOTA 920km vs covered 300km) returns null when no obs pair
  const contradictParsed = parseRailRadarLiveResponse(
    mkBaseEnvelope({
      lastUpdatedAt: "2026-11-24T20:00:00+05:30",
      currentLocation: {
        stationCode: "BRC",
        stationName: "Vadodara Jn",
        sequence: 2,
        status: "at-station",
        distanceFromOriginKm: 300, // contradicts BVI distance 30km!
      },
      route: mkBaseEnvelope().data.route.slice(0, 2).map((s, idx) =>
        idx === 1 ? { ...s, actualArrival: null, provenance: "predicted" } : s
      ),
    }),
    { nowMs: Date.parse("2026-11-24T20:00:30+05:30") }
  );
  assert.equal(
    computeJourneyAnalytics(contradictParsed).speed.averageJourneySpeedIncludingStopsKmh,
    null
  );

  // 7. Zero/negative duration between stops rejected cleanly
  const negTimeParsed = parseRailRadarLiveResponse(
    mkBaseEnvelope({
      route: mkBaseEnvelope().data.route.slice(0, 2).map((s, idx) =>
        idx === 1
          ? { ...s, actualArrival: "2026-11-24T16:50:00+05:30", provenance: "observed" }
          : s
      ),
      currentLocation: null,
    }),
    { nowMs: Date.parse("2026-11-24T17:10:00+05:30") }
  );
  assert.equal(
    computeJourneyAnalytics(negTimeParsed).speed.averageJourneySpeedIncludingStopsKmh,
    null
  );

  // 8. Repeated station codes on loop routes + diverted exclusion + distinct geometryTrackKm
  const loopDiverted = parseRailRadarLiveResponse(
    mkBaseEnvelope({
      lastUpdatedAt: "2026-11-25T05:05:00+05:30",
      geometry: {
        trainNumber: "12951",
        format: "geojson",
        geojson: {
          type: "Feature",
          properties: { trainNumber: "12951" },
          geometry: {
            type: "LineString",
            coordinates: [
              [72.8195, 18.969],
              [72.8567, 19.229],
            ],
          },
        },
      },
      route: [
        ...mkBaseEnvelope().data.route.slice(0, 2),
        {
          sequence: 3,
          stationCode: "LOOP",
          stationName: "Loop",
          isHalt: true,
          status: "skipped",
          isDiverted: true,
          distance: 400,
        },
        {
          sequence: 4,
          stationCode: "MMCT",
          stationName: "Mumbai Central Return",
          isHalt: true,
          status: "departed",
          actualArrival: "2026-11-25T05:00:00+05:30",
          provenance: "observed",
          distance: 800,
        },
      ],
    }),
    { nowMs: Date.parse("2026-11-25T05:05:00+05:30") }
  );
  const loopDivertedStats = computeJourneyAnalytics(loopDiverted);
  // Span MMCT->MMCT (seq 1..4) skipped because seq 3 was diverted! Falls back cleanly to non-diverted span MMCT->BVI (0..30km in 30m = 60 km/h)
  assert.equal(loopDivertedStats.speed.toStationCode, "BVI");
  assert.equal(loopDivertedStats.speed.averageJourneySpeedIncludingStopsKmh, 60);
  assert.notEqual(
    loopDivertedStats.distance.railwayTotalKm,
    loopDivertedStats.distance.geometryTrackKm
  );
});

test("BUG-3 / P3-1 / P3-2: Provenance-aware delay labels never claim predicted delays on completed runs are observed", () => {
  const obsCompleted = describeDelayWithProvenance({
    delayMinutes: 12,
    provenance: "observed",
    lifecycleStatus: "completed",
    eventType: "arrival",
    isDestination: true,
  });
  assert.equal(obsCompleted.label, "Final arrival delay");
  assert.equal(obsCompleted.valueText, "+12 min late");
  assert.equal(obsCompleted.isObserved, true);

  const predCompleted = describeDelayWithProvenance({
    delayMinutes: 12,
    provenance: "predicted",
    lifecycleStatus: "completed",
    eventType: "arrival",
    isDestination: true,
  });
  assert.equal(predCompleted.label, "Estimated arrival delay");
  assert.equal(predCompleted.isObserved, false);
  assert.equal(predCompleted.isEstimated, true);

  const missingCompleted = describeDelayWithProvenance({
    delayMinutes: null,
    provenance: null,
    lifecycleStatus: "completed",
    eventType: "arrival",
    isDestination: true,
  });
  assert.equal(missingCompleted.valueText, "Arrival delay unavailable");

  const earlyDep = describeDelayWithProvenance({
    delayMinutes: -4,
    provenance: "observed",
    lifecycleStatus: "running",
    eventType: "departure",
  });
  assert.equal(earlyDep.label, "Observed departure delay");
  assert.equal(earlyDep.valueText, "4 min early");

  const zeroDelay = describeDelayWithProvenance({
    delayMinutes: 0,
    provenance: "observed",
    lifecycleStatus: "completed",
    eventType: "arrival",
    isDestination: true,
  });
  assert.equal(zeroDelay.valueText, "On time");

  // Check highlight provenance in computeJourneyAnalytics for completed run with predicted dest delay
  const predCompletedJourney = parseRailRadarLiveResponse(
    buildSampleLiveEnvelope({
      status: "completed",
      route: [
        {
          sequence: 1,
          stationCode: "MMCT",
          stationName: "Mumbai Central",
          isHalt: true,
          status: "departed",
          scheduledDeparture: "2026-11-24T17:00:00+05:30",
          distance: 0,
        },
        {
          sequence: 2,
          stationCode: "NDLS",
          stationName: "New Delhi",
          isHalt: true,
          status: "departed",
          scheduledArrival: "2026-11-25T08:00:00+05:30",
          actualArrival: "2026-11-25T08:15:00+05:30",
          provenance: "predicted",
          delayArrival: 15,
          distance: 1388.9,
        },
      ],
    })
  );
  const hl = computeJourneyAnalytics(predCompletedJourney).highlights.find(
    (h) => h.id === "destination-delay"
  );
  assert.equal(hl?.basis, "estimated");
  assert.ok(hl?.title.startsWith("Estimated destination arrival"));
});

test("BUG-1 follow-up: StaticRouteContext preserves cancellation, partial cancellation, and diversion safely after live cache expiry", async () => {
  await withTempEnv(
    {
      NODE_ENV: "development",
      WEATHER_ENABLED: "1",
      OPENWEATHER_BRAND_COMPLIANCE_APPROVED: "1",
      DISCOVERY_ENABLED: "1",
      OVERPASS_PROVIDER_VERIFIED: "1",
      OPENWEATHER_API_KEY: TEST_FAKE_API_KEY,
    },
    async () => {
      let clock = Date.parse("2026-11-24T16:00:00+05:30");
      const geom = buildCompactElevationGeometry();
      const baseGeomPayload = {
        trainNumber: "12951",
        format: "geojson",
        geojson: {
          type: "Feature",
          properties: { trainNumber: "12951" },
          geometry: { type: "LineString", coordinates: geom.coordinates },
        },
      };

      // 1. Diverted running train expires after 2m -> Weather must NOT predict scheduled stops!
      const divQuota = createQuotaState({
        devBudgetLimit: 5,
        liveCacheTtlMs: 2 * 60_000,
        staticContextTtlMs: 60 * 60_000,
      });
      await getTrainLiveStatus(
        { number: "12951", date: "2026-11-24", clientKey: "div-client" },
        {
          apiKey: TEST_FAKE_API_KEY,
          quotaState: divQuota,
          now: () => clock,
          fetchFn: async () =>
            createJsonResponse(
              buildSampleLiveEnvelope({
                lastUpdatedAt: new Date(clock - 10_000).toISOString(),
                currentLocation: {
                  stationCode: "MMCT",
                  stationName: "Mumbai Central",
                  sequence: 1,
                  status: "departed",
                  isDiverted: true,
                },
                exceptions: [{ type: "DIVERTED", message: "Diverted via alternate trunk line" }],
                geometry: baseGeomPayload,
                route: [
                  {
                    sequence: 1,
                    stationCode: "MMCT",
                    stationName: "Mumbai Central",
                    isHalt: true,
                    status: "departed",
                    scheduledDeparture: "2026-11-24T17:00:00+05:30",
                    lat: 19.12,
                    lng: 72.82,
                  },
                  {
                    sequence: 2,
                    stationCode: "BVI",
                    stationName: "Borivali",
                    isHalt: true,
                    status: "upcoming",
                    scheduledArrival: "2026-11-24T22:00:00+05:30",
                    lat: 19.14,
                    lng: 72.84,
                  },
                ],
              })
            ),
        }
      );

      clock += 3 * 60_000;
      const divWeatherRes = await handleTrainWeatherGet(
        new NextRequest("http://localhost/api/trains/12951/weather?date=2026-11-24"),
        "12951",
        { railRadarQuotaState: divQuota, now: () => clock }
      );
      assert.equal(divWeatherRes.status, 200);
      const divWeatherJson = await divWeatherRes.json();
      assert.equal(divWeatherJson.upcomingStations.length, 0);
      assert.ok(divWeatherJson.warnings.some((w) => /divert/i.test(w)));

      const divDiscRes = await handleTrainDiscoveryGet(
        new NextRequest("http://localhost/api/trains/12951/discovery?date=2026-11-24&section=0"),
        "12951",
        {
          railRadarQuotaState: divQuota,
          quotaState: createDiscoveryQuotaState({ devBudgetLimit: 5 }),
          now: () => clock,
          fetchFn: async () => createJsonResponse({ elements: [] }),
        }
      );
      assert.equal(divDiscRes.status, 200);
      const divDiscJson = await divDiscRes.json();
      assert.equal(divDiscJson.coverage.isDivertedRoute, true);
      assert.equal(divDiscJson.coverage.telemetryBasis, "unavailable");

      // 2. Cancelled train with future scheduled timestamps stays cancelled cleanly after 2m expiry
      const canQuota = createQuotaState({
        devBudgetLimit: 5,
        liveCacheTtlMs: 2 * 60_000,
        staticContextTtlMs: 60 * 60_000,
      });
      await getTrainLiveStatus(
        { number: "12951", date: "2026-11-24", clientKey: "can-client" },
        {
          apiKey: TEST_FAKE_API_KEY,
          quotaState: canQuota,
          now: () => clock,
          fetchFn: async () =>
            createJsonResponse(
              buildSampleLiveEnvelope({
                status: "cancelled",
                lastUpdatedAt: new Date(clock - 10_000).toISOString(),
                currentLocation: null,
                exceptions: [{ type: "CANCELLED", message: "Cancelled on 2026-11-24" }],
                route: [
                  {
                    sequence: 1,
                    stationCode: "MMCT",
                    stationName: "Mumbai Central",
                    isHalt: true,
                    status: "cancelled",
                    scheduledDeparture: "2026-11-25T10:00:00+05:30",
                    lat: 19.12,
                    lng: 72.82,
                  },
                ],
              })
            ),
        }
      );
      clock += 3 * 60_000;
      const canWeather = await handleTrainWeatherGet(
        new NextRequest("http://localhost/api/trains/12951/weather?date=2026-11-24"),
        "12951",
        { railRadarQuotaState: canQuota, now: () => clock }
      );
      assert.equal(canWeather.status, 200);
      const canJson = await canWeather.json();
      assert.equal(canJson.journeyStatus, "cancelled");
      assert.equal(canJson.upcomingStations.length, 0);
    }
  );
});

test("BUG-5 follow-up: Provider Retry-After preserves full delay-seconds & HTTP-date windows across trains cleanly", async () => {
  const baseMs = 1_700_000_000_000;
  assert.equal(parseRetryAfterHeaderMs("600", baseMs).retryAfterSeconds, 600);
  const futureDateStr = new Date(baseMs + 300_000).toUTCString();
  const parsedDate = parseRetryAfterHeaderMs(futureDateStr, baseMs);
  assert.equal(parsedDate.retryAfterSeconds, 300);
  assert.equal(parseRetryAfterHeaderMs(null, baseMs).retryAfterSeconds, 60);
  assert.equal(parseRetryAfterHeaderMs("malformed-xyz", baseMs).retryAfterSeconds, 60);
  assert.equal(
    parseRetryAfterHeaderMs(new Date(baseMs - 60_000).toUTCString(), baseMs).retryAfterSeconds,
    5
  );

  // Full 600s HTTP 429 enforcement applies across ALL trains & cannot be evicted
  let clock = baseMs;
  const quotaState = createQuotaState({ devBudgetLimit: 5, maxCacheEntries: 2 });
  let upstreamCount = 0;

  await Promise.all([
    assert.rejects(
      getTrainLiveStatus(
        { number: "12951", date: "2026-11-24", clientKey: "r1" },
        {
          apiKey: TEST_FAKE_API_KEY,
          quotaState,
          now: () => clock,
          fetchFn: async () => {
            upstreamCount += 1;
            return createJsonResponse(
              { success: false, error: { code: "TOO_MANY_REQUESTS", message: "Wait 10m" } },
              429,
              { "Retry-After": "600" }
            );
          },
        }
      ),
      (err) => err instanceof RailRadarServiceError && err.retryAfterSeconds === 600
    ),
    assert.rejects(
      getTrainLiveStatus(
        { number: "12951", date: "2026-11-24", clientKey: "r2" },
        {
          apiKey: TEST_FAKE_API_KEY,
          quotaState,
          now: () => clock,
          fetchFn: async () => {
            upstreamCount += 1;
            return createJsonResponse({});
          },
        }
      ),
      (err) => err instanceof RailRadarServiceError && err.code === "RATE_LIMITED"
    ),
  ]);
  assert.equal(upstreamCount, 1);

  // Evict LRU failureBackoffUntil via flooding unrelated entries -> provider-wide block still holds!
  for (let k = 0; k < 550; k += 1) {
    quotaState.failureBackoffUntil.set(`dummy-${k}`, clock + 1000);
  }
  clock += 450_000; // Still inside 600s provider retry window!
  await assert.rejects(
    getTrainLiveStatus(
      { number: "12002", date: "2026-11-24", clientKey: "r3" },
      {
        apiKey: TEST_FAKE_API_KEY,
        quotaState,
        now: () => clock,
        fetchFn: async () => {
          upstreamCount += 1;
          return createJsonResponse(buildSampleLiveEnvelope());
        },
      }
    ),
    (err) => err instanceof RailRadarServiceError && err.code === "RATE_LIMITED" && err.retryAfterSeconds >= 149
  );
  assert.equal(upstreamCount, 1);

  // Once full 600s elapses, request succeeds cleanly
  clock = baseMs + 601_000;
  const okRes = await getTrainLiveStatus(
    { number: "12002", date: "2026-11-24", clientKey: "r4" },
    {
      apiKey: TEST_FAKE_API_KEY,
      quotaState,
      now: () => clock,
      fetchFn: async () => {
        upstreamCount += 1;
        return createJsonResponse(buildSampleLiveEnvelope());
      },
    }
  );
  assert.equal(okRes.trainNumber, "12951");
  assert.equal(upstreamCount, 2);
});

test("BUG-8 & Spatial Consistency: Discovery recomputation on refresh/stale, boundary clamping, and conservative rail alignment", () => {
  const jBase = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const geom = resolveValidatedTrackGeometryForDiscovery(jBase, { allowDemo: true });
  assert.ok(geom);
  const segs = extractOrderedTrackSegments(geom);
  const sections = buildCorridorQuerySections(segs, jBase.stops, { sectionLengthKm: 15 });

  // Boundary clamp guarantee: no feature nearestChainageKm can exceed sec.endKm
  const targetSec = sections[sections.length - 2];
  const assoc = associateFeatureWithCorridor({
    anchorCoords: {
      lng: targetSec.sectionCoords[targetSec.sectionCoords.length - 1][0],
      lat: targetSec.sectionCoords[targetSec.sectionCoords.length - 1][1],
    },
    segments: segs,
    stops: jBase.stops,
    activeSection: targetSec,
    maxCategoryDistanceKm: 3.0,
  });
  assert.ok(assoc && assoc.nearestChainageKm <= targetSec.endKm && assoc.nearestChainageKm >= targetSec.startKm);
  assert.equal(
    Math.round((targetSec.endKm - targetSec.startKm) * 10) / 10,
    targetSec.lengthKm
  );

  // Railway alignment: perpendicular crossing or parallel > 65m stays unverified
  const parallelWayCoords = [
    [targetSec.sectionCoords[0][0] + 0.001, targetSec.sectionCoords[0][1]],
    [targetSec.sectionCoords[1][0] + 0.001, targetSec.sectionCoords[1][1]],
  ];
  const parallelRel = classifyRouteRelation({
    distanceFromRouteKm: 0.1,
    maxCategoryDistanceKm: 0.14,
    wayCoords: parallelWayCoords,
    segments: segs,
    activeSection: targetSec,
    requiresTrackAlignment: true,
  });
  assert.equal(parallelRel.isAlignmentVerified, false);

  // Client recomputation updates ahead/passed/near-train without refetching & downgrades on stale
  const sampleDiscovery = {
    trainNumber: "12951",
    trainName: jBase.trainName,
    departureDate: jBase.departureDate,
    provider: "openstreetmap-overpass",
    providerEndpointLabel: "mock",
    attribution: {
      requiredText: "© OpenStreetMap contributors",
      copyrightUrl: "https://www.openstreetmap.org/copyright",
      licenseName: "ODbL",
      separatedFromRailRadar: true,
    },
    geometryFingerprint: "demo-fp",
    generatedAtIso: jBase.evaluatedAt,
    osmDataTimestampIso: null,
    cached: false,
    isSimulated: true,
    isMixedVerification: false,
    testGeometryNote: null,
    categoryCounts: { all: 1, nature: 1, landmarks: 0, railway: 0, cities: 0 },
    coverage: {
      queriedLengthKm: targetSec.lengthKm,
      totalRouteLengthKm: 1319,
      coveredStartKm: targetSec.startKm,
      coveredEndKm: targetSec.endKm,
      coverageMode: "section",
      activeSectionIndex: targetSec.index,
      sections,
      hasGeometryGaps: false,
      isDivertedRoute: false,
      isPartialOrTruncated: true,
      remarks: [],
      telemetryBasis: "reliable",
      preflight: null,
    },
    diagnostics: null,
    features: [
      {
        id: "way/999",
        osmType: "way",
        osmId: 999,
        filterGroup: "nature",
        category: "waterbody",
        subcategory: "river",
        categoryLabel: "River",
        displayName: "Test River",
        coordinates: { lng: targetSec.sectionCoords[0][0], lat: targetSec.sectionCoords[0][1] },
        elevationMeters: null,
        routeAssociation: {
          relation: "crosses-route",
          alignmentConfidence: "crossing-line",
          isAlignmentVerified: false,
          distanceFromRouteKm: 0.2,
          nearestChainageKm: 20,
          nearestStationCode: "MMCT",
          nearestStationName: "Mumbai Central",
          districtName: null,
        },
        journeyStatus: "ahead",
        facts: {
          population: null,
          wikipediaUrl: null,
          wikidataId: null,
          lengthMeters: null,
          heritageDesignation: null,
          sourceTagHint: null,
        },
        osmUrl: null,
        source: "demo-fixture",
        isSimulated: true,
      },
    ],
  };

  // Feature at 20km while train is at ~974km -> recomputed immediately to "passed"
  const movedRecomputed = reapplyDiscoveryTelemetryToResponse(sampleDiscovery, jBase);
  assert.equal(movedRecomputed?.features[0].journeyStatus, "passed");

  // Stale telemetry -> recomputed immediately to "unknown"
  const staleJ = { ...jBase, freshnessTier: "stale", isStale: true };
  const staleRecomputed = reapplyDiscoveryTelemetryToResponse(sampleDiscovery, staleJ);
  assert.equal(staleRecomputed?.features[0].journeyStatus, "unknown");
  assert.equal(staleRecomputed?.coverage.telemetryBasis, "stale-or-uncertain");

  // Mismatched train number / real-vs-demo rejects cleanly
  assert.equal(
    reapplyDiscoveryTelemetryToResponse(sampleDiscovery, { ...jBase, trainNumber: "02951" }),
    null
  );
});

test("REGEX-1 & Offline Guard: Canonical saved-train IDs, URL safety, and global fetch block work cleanly", async () => {
  // Canonical identifiers preserved as strings; search terms and traversal rejected
  assert.equal(isValidCanonicalSavedTrainNumber("02951"), true);
  assert.equal(isValidCanonicalSavedTrainNumber("12951-SPL"), true);
  assert.equal(isValidCanonicalSavedTrainNumber("20901_A"), true);
  assert.equal(isValidCanonicalSavedTrainNumber("Rajdhani Express"), false);
  assert.equal(isValidCanonicalSavedTrainNumber("Mumbai"), false);
  assert.equal(isValidCanonicalSavedTrainNumber("12951/live"), false);
  assert.equal(isValidCanonicalSavedTrainNumber("../12951"), false);
  assert.equal(isValidCanonicalSavedTrainNumber("12951?demo=1"), false);
  assert.equal(
    normalizeSavedTrainMetadata({ number: " 02951 ", name: "AC Special" })?.number,
    "02951"
  );
  assert.equal(
    normalizeSavedTrainMetadata({ number: "Rajdhani", name: "Express" }),
    null
  );

  assert.equal(
    buildSavedTrainJourneyHref("02951", "2026-11-24", { demoScenario: "running" }),
    "/journey/02951/2026-11-24?demo=running"
  );
  // Arbitrary train number cannot attach ?demo= parameter
  assert.equal(
    buildSavedTrainJourneyHref("09999", "2026-11-24", { demoScenario: "running" }),
    "/journey/09999/2026-11-24"
  );
  assert.equal(buildSavedTrainJourneyHref("12951/live", "2026-11-24"), null);

  // Top-level test network guard rejects unmocked external fetches cleanly even without DISABLE_UPSTREAM vars
  await assert.rejects(
    () => globalThis.fetch("https://api.railradar.in/v1/lookup/search/trains?q=12951"),
    /Blocked unmocked external network fetch during tests/
  );
});

test("Completed demo fixture preserves observed delay/speed and offline map style stays dev-only", () => {
  const {
    computeJourneyAnalytics,
    describeDelayWithProvenance,
  } = require("@/lib/analytics/journey-analytics");
  const { getMapTilerStyleUrl } = require("@/lib/map/config");

  const completed = buildDemoJourneyFixture("completed", "12951", "2026-11-24");
  assert.ok(completed);
  assert.equal(completed.status, "completed");
  assert.equal(Boolean(completed.isStaticContextOnly), false);

  const analytics = computeJourneyAnalytics(completed);
  assert.equal(analytics.destinationDelayProvenance, "observed");
  assert.equal(analytics.speed.provenance, "observed");
  assert.equal(analytics.speed.scope, "origin-to-destination");
  assert.equal(
    describeDelayWithProvenance({
      delayMinutes: analytics.destinationDelayMinutes,
      provenance: analytics.destinationDelayProvenance,
      lifecycleStatus: completed.status,
      isDestination: true,
    }).label,
    "Final arrival delay"
  );

  const prevNodeEnv = process.env.NODE_ENV;
  const prevOffline = process.env.NEXT_PUBLIC_OFFLINE_MAP_STYLE;
  try {
    process.env.NEXT_PUBLIC_OFFLINE_MAP_STYLE = "1";
    process.env.NODE_ENV = "development";
    assert.equal(getMapTilerStyleUrl("test_key"), "/dev-offline-map-style.json");

    process.env.NODE_ENV = "production";
    assert.equal(
      getMapTilerStyleUrl("test_key"),
      "https://api.maptiler.com/maps/dataviz-v4-dark/style.json?key=test_key"
    );
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevOffline === undefined) {
      delete process.env.NEXT_PUBLIC_OFFLINE_MAP_STYLE;
    } else {
      process.env.NEXT_PUBLIC_OFFLINE_MAP_STYLE = prevOffline;
    }
  }
});

test("Step 19.4 A11Y-2: Horizontal ARIA tab keyboard navigation handles wrap-around and focus cleanly", () => {
  const {
    resolveRovingTabIndexMove,
    handleHorizontalTabKeyDown,
  } = require("@/lib/a11y/tabs");

  assert.equal(resolveRovingTabIndexMove("ArrowRight", 0, 4), 1);
  assert.equal(resolveRovingTabIndexMove("ArrowRight", 3, 4), 0);
  assert.equal(resolveRovingTabIndexMove("ArrowLeft", 0, 4), 3);
  assert.equal(resolveRovingTabIndexMove("Home", 2, 4), 0);
  assert.equal(resolveRovingTabIndexMove("End", 0, 4), 3);
  assert.equal(resolveRovingTabIndexMove("Enter", 1, 4), null);
  assert.equal(resolveRovingTabIndexMove("ArrowRight", 0, 0), null);

  let selectedId = "chart";
  let focusedIndex = -1;
  let prevented = false;
  const tabs = [{ id: "chart" }, { id: "table" }];
  const tabRefs = {
    current: [
      { focus: () => { focusedIndex = 0; } },
      { focus: () => { focusedIndex = 1; } },
    ],
  };

  handleHorizontalTabKeyDown({
    event: { key: "ArrowRight", preventDefault: () => { prevented = true; } },
    index: 0,
    items: tabs,
    tabRefs,
    onSelect: (id) => { selectedId = id; },
  });
  assert.equal(prevented, true);
  assert.equal(selectedId, "table");
  assert.equal(focusedIndex, 1);

  handleHorizontalTabKeyDown({
    event: { key: "Home", preventDefault: () => {} },
    index: 1,
    items: tabs,
    tabRefs,
    onSelect: (id) => { selectedId = id; },
  });
  assert.equal(selectedId, "chart");
  assert.equal(focusedIndex, 0);
});

test("Step 19.4 P3-6 & A11Y-3: Priority map click arbitration prevents dual popups", () => {
  const {
    resolvePriorityMapFeatureClick,
    resolveActiveMapPopupKind,
  } = require("@/lib/map/popup-state");

  // Overlapping station + discovery marker -> station wins strictly once
  const stationWins = resolvePriorityMapFeatureClick([
    { layerId: "discovery-points", properties: { id: "osm-1" } },
    { layerId: "rail-stations-hit", properties: { key: "6:KOTA" } },
  ]);
  assert.deepEqual(stationWins, { kind: "station", stationKey: "6:KOTA" });

  // Cluster beats underlying icon/point when tapped together
  const clusterWins = resolvePriorityMapFeatureClick([
    { layerId: "discovery-points", properties: { id: "osm-2" } },
    { layerId: "discovery-clusters", properties: { cluster_id: 42 }, coordinates: [75.8, 25.2] },
  ]);
  assert.deepEqual(clusterWins, {
    kind: "discovery-cluster",
    clusterId: 42,
    coordinates: [75.8, 25.2],
  });

  // Discovery icon/point selects single feature
  assert.deepEqual(
    resolvePriorityMapFeatureClick([{ layerId: "discovery-icons", properties: { id: "osm-9" } }]),
    { kind: "discovery-feature", featureId: "osm-9" }
  );
  assert.equal(resolvePriorityMapFeatureClick([]), null);

  assert.equal(
    resolveActiveMapPopupKind({
      hasSelectedStation: false,
      hasSelectedElevation: false,
      hasSelectedWeather: true,
      hasSelectedDiscovery: true,
    }),
    "discovery"
  );
  assert.equal(
    resolveActiveMapPopupKind({
      hasSelectedStation: false,
      hasSelectedElevation: false,
      hasSelectedWeather: false,
      hasSelectedDiscovery: false,
    }),
    null
  );
});

test("Step 19.4 P3-5 & P3-7: Fullscreen Companion hrefs, map failures, and glyph-free offline style asset", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { buildDashboardJourneyHref } = require("@/lib/map/camera");
  const {
    classifyMapResourceFailure,
    isOfflineDevMapStyleUrl,
    OFFLINE_DEV_MAP_STYLE_URL,
  } = require("@/lib/map/config");

  const weatherHref = buildDashboardJourneyHref("02951", "2026-11-24", {
    demoScenario: "running",
    section: "companion",
    companionTab: "weather",
  });
  assert.equal(
    weatherHref,
    "/journey/02951/2026-11-24?demo=running&section=companion&companionTab=weather"
  );

  const exploreHref = buildDashboardJourneyHref("12951", "2026-11-24", {
    section: "companion",
    companionTab: "explore",
  });
  assert.equal(
    exploreHref,
    "/journey/12951/2026-11-24?section=companion&companionTab=explore"
  );

  // Representative map resource failures avoid leaking keys and block non-retryable auth/quota loops
  for (const status of [401, 403]) {
    const authFail = classifyMapResourceFailure({
      status,
      message: `GET https://api.maptiler.com/maps/x?key=SECRET_${status} failed`,
      phase: "style-load",
    });
    assert.equal(authFail.kind, "auth");
    assert.equal(authFail.retryable, false);
    assert.equal(authFail.message.includes("SECRET_"), false);
  }

  const rateLimit = classifyMapResourceFailure({ status: 429, phase: "tile-load" });
  assert.equal(rateLimit.kind, "rate-limit");
  assert.equal(rateLimit.phase, "tile-load");
  assert.equal(rateLimit.retryable, false);

  const netFail = classifyMapResourceFailure({ message: "Failed to fetch style", phase: "style-load" });
  assert.equal(netFail.kind, "invalid-style");
  assert.equal(netFail.retryable, true);

  const tileErr = classifyMapResourceFailure({ message: "tile decode error", phase: "tile-load" });
  assert.equal(tileErr.kind, "tile-error");
  assert.equal(tileErr.retryable, true);

  assert.equal(isOfflineDevMapStyleUrl(OFFLINE_DEV_MAP_STYLE_URL), true);
  assert.equal(isOfflineDevMapStyleUrl("https://api.maptiler.com/maps/dataviz-v4-dark/style.json"), false);

  // Verify uncertain-provenance PBF glyph asset is removed and offline style omits glyphs/external URLs
  const glyphPath = path.join(process.cwd(), "public", "dev-offline-glyphs.pbf");
  assert.equal(fs.existsSync(glyphPath), false);
  const styleJson = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public", "dev-offline-map-style.json"), "utf8")
  );
  assert.equal(styleJson.glyphs, undefined);
  assert.deepEqual(styleJson.sources, {});
});

test("Step 19.4 DATA-2 & DATA-3 & Saved-train/stale checks: Elevation legend, station anchor spacing, saved names, and stale runs", () => {
  const {
    getElevationLegendItems,
    selectVisibleElevationStationAnchors,
  } = require("@/lib/elevation/profile");
  const { buildDemoElevationProfile } = require("@/lib/elevation/demo-elevation");
  const { normalizeSavedTrainMetadata } = require("@/lib/storage/saved-trains");

  const dense = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const partial = buildDemoJourneyFixture("partial", "12951", "2026-11-24");
  const stale = buildDemoJourneyFixture("stale", "12951", "2026-11-24");
  assert.ok(dense && partial && stale);
  assert.equal(stale.isStale, true);
  assert.equal(stale.destinationStop?.provenance, "predicted");

  const fullElev = buildDemoElevationProfile(dense, "default");
  const legendFull = getElevationLegendItems(fullElev).map((item) => item.id);
  assert.deepEqual(legendFull, ["covered", "remaining", "highest", "lowest", "train", "stations"]);

  const partialElev = buildDemoElevationProfile(partial, "partial");
  const legendPartial = getElevationLegendItems(partialElev).map((item) => item.id);
  assert.ok(legendPartial.includes("missing"));

  // Dense 100-stop route spaces visible station labels cleanly without crowding
  const visibleAnchors = selectVisibleElevationStationAnchors(
    fullElev.stationAnchors,
    fullElev.stats.totalGeometryKm,
    6
  );
  assert.ok(visibleAnchors.length >= 2 && visibleAnchors.length <= 6);
  assert.equal(visibleAnchors[0].stationCode, "MMCT");
  assert.equal(visibleAnchors[visibleAnchors.length - 1].stationCode, "NDLS");

  // Long distinguishing train names + leading-zero numbers are preserved cleanly without truncation
  const savedZero = normalizeSavedTrainMetadata({
    number: "02951",
    name: "Mumbai Central - New Delhi AC Superfast Special (Winter)",
  });
  assert.equal(savedZero?.number, "02951");
  assert.equal(
    savedZero?.name,
    "Mumbai Central - New Delhi AC Superfast Special (Winter)"
  );
});


/**
 * Deterministic single-thread Upstash REST API test double executing atomic Lua quota
 * operations strictly inside test memory (NOT a substitute for real deployed database verification).
 */
function createInMemoryUpstashRestHarness(harnessOptions = {}) {
  const store = new Map();
  const zsets = new Map();
  const hashes = new Map();
  const expirations = new Map();
  let commandCount = 0;

  function readKey(key, nowMs) {
    const exp = expirations.get(key);
    if (exp !== undefined && nowMs >= exp) {
      store.delete(key);
      zsets.delete(key);
      expirations.delete(key);
      return null;
    }
    return store.has(key) ? store.get(key) : null;
  }

  function injectCorruptedValue(key, value) {
    store.set(key, value);
  }

  function deleteKey(key) {
    store.delete(key);
    zsets.delete(key);
    expirations.delete(key);
  }

  function getCommandCount() {
    return commandCount;
  }

  function resetCommandCount() {
    commandCount = 0;
  }

  function getHash(key) {
    return hashes.get(key) ?? {};
  }

  async function fetchFn(_url, init) {
    commandCount += 1;
    const args = JSON.parse(String(init.body));
    const cmd = String(args[0]).toUpperCase();

    if (cmd === "GET") {
      const nowTick = harnessOptions.serverNowFn ? harnessOptions.serverNowFn() : Date.now();
      const val = readKey(args[1], nowTick);
      return new Response(JSON.stringify({ result: val }), { status: 200 });
    }

    if (cmd === "MGET") {
      const nowTick = harnessOptions.serverNowFn ? harnessOptions.serverNowFn() : Date.now();
      const results = args.slice(1).map((k) => readKey(k, nowTick));
      return new Response(JSON.stringify({ result: results }), { status: 200 });
    }

    if (cmd === "DEL") {
      let deleted = 0;
      for (const k of args.slice(1)) {
        if (store.has(k) || zsets.has(k) || hashes.has(k)) {
          deleted += 1;
        }
        store.delete(k);
        zsets.delete(k);
        hashes.delete(k);
        expirations.delete(k);
      }
      return new Response(JSON.stringify({ result: deleted }), { status: 200 });
    }

    if (cmd === "SET") {
      store.set(args[1], args[2]);
      const pxIdx = args.indexOf("PX");
      if (pxIdx !== -1 && args[pxIdx + 1]) {
        expirations.set(args[1], Date.now() + Number(args[pxIdx + 1]));
      }
      return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
    }

    if (cmd === "EVAL") {
      const script = String(args[1]);
      const numKeys = Number.parseInt(String(args[2]), 10);
      const keys = args.slice(3, 3 + numKeys);
      const argv = args.slice(3 + numKeys);

      // 1. Reserve Upstream Dispatch
      if (script.includes("period-uninitialized")) {
        const nowMs = Number(argv[0]);
        const units = Number(argv[1]);
        const periodLimit = Number(argv[2]);
        const periodStartsAtMs = Number(argv[3]);
        const periodEndsAtMs = Number(argv[4]);
        const requireInit = argv[5] === "1";
        const shortMax = Number(argv[6]);
        const shortWinMs = Number(argv[7]);
        const cooldownMinMs = Number(argv[8]);

        const [counterKey, initKey, exhaustedKey, blockedKey, shortKey, cooldownKey] = keys;
        const blockedRaw = readKey(blockedKey, nowMs);
        if (blockedRaw === "INF") {
          return new Response(JSON.stringify({ result: ["DENY", "provider-blocked", "INF", "0"] }), { status: 200 });
        }
        if (blockedRaw !== null) {
          const blockedUntil = Number(blockedRaw);
          if (!Number.isFinite(blockedUntil)) {
            return new Response(JSON.stringify({ result: ["DENY", "corrupted-record", "0", "0"] }), { status: 200 });
          }
          if (blockedUntil > nowMs) {
            return new Response(JSON.stringify({ result: ["DENY", "provider-blocked", String(blockedUntil), "0"] }), { status: 200 });
          }
        }

        if (readKey(exhaustedKey, nowMs) === "1") {
          return new Response(JSON.stringify({ result: ["DENY", "period-exhausted", "0", "0"] }), { status: 200 });
        }
        if (nowMs < periodStartsAtMs || nowMs >= periodEndsAtMs) {
          return new Response(JSON.stringify({ result: ["DENY", "period-expired", String(periodEndsAtMs), "0"] }), { status: 200 });
        }
        if (cooldownMinMs > 0) {
          const cdRaw = readKey(cooldownKey, nowMs);
          if (cdRaw !== null) {
            const cdUntil = Number(cdRaw);
            if (!Number.isFinite(cdUntil)) {
              return new Response(JSON.stringify({ result: ["DENY", "corrupted-record", "0", "0"] }), { status: 200 });
            }
            if (cdUntil > nowMs) {
              return new Response(JSON.stringify({ result: ["DENY", "cooldown-active", String(cdUntil), "0"] }), { status: 200 });
            }
          }
        }

        const initVal = readKey(initKey, nowMs);
        if (requireInit && initVal === null) {
          return new Response(JSON.stringify({ result: ["DENY", "period-uninitialized", "0", "0"] }), { status: 200 });
        }

        const serverNowMs = harnessOptions.serverNowFn ? harnessOptions.serverNowFn() : nowMs;
        const isSlidingZset = script.includes("ZREMRANGEBYSCORE");

        let curShort = 0;
        let prunedWindow = [];
        if (shortMax > 0) {
          if (isSlidingZset) {
            if (!shortWinMs || shortWinMs < 1000) {
              return new Response(JSON.stringify({ result: ["DENY", "invalid-request", "0", "0"] }), { status: 200 });
            }
            if (store.has(shortKey)) {
              return new Response(JSON.stringify({ result: ["DENY", "corrupted-record", "0", "0"] }), { status: 200 });
            }
            const existing = zsets.get(shortKey) ?? [];
            const cutoff = serverNowMs - shortWinMs;
            prunedWindow = existing.filter((entry) => entry.score > cutoff).sort((a, b) => a.score - b.score);
            zsets.set(shortKey, prunedWindow);
            curShort = prunedWindow.length;
            if (curShort + units > shortMax) {
              const oldestScore = prunedWindow[0]?.score ?? serverNowMs;
              const pttl = Math.max(1, oldestScore + shortWinMs - serverNowMs);
              return new Response(JSON.stringify({ result: ["DENY", "short-window-exceeded", String(pttl), String(curShort)] }), { status: 200 });
            }
          } else {
            const rawShort = readKey(shortKey, nowMs);
            if (rawShort !== null) {
              curShort = Number(rawShort);
              if (!Number.isFinite(curShort)) {
                return new Response(JSON.stringify({ result: ["DENY", "corrupted-record", "0", "0"] }), { status: 200 });
              }
            }
            if (curShort + units > shortMax) {
              const exp = expirations.get(shortKey);
              const pttl = exp ? Math.max(1, exp - nowMs) : shortWinMs;
              return new Response(JSON.stringify({ result: ["DENY", "short-window-exceeded", String(pttl), String(curShort)] }), { status: 200 });
            }
          }
        }

        let curPeriod = 0;
        const rawPeriod = readKey(counterKey, nowMs);
        if (rawPeriod !== null) {
          curPeriod = Number(rawPeriod);
          if (!Number.isFinite(curPeriod)) {
            return new Response(JSON.stringify({ result: ["DENY", "corrupted-record", "0", "0"] }), { status: 200 });
          }
        }
        if (curPeriod + units > periodLimit) {
          store.set(exhaustedKey, "1");
          return new Response(JSON.stringify({ result: ["DENY", "period-exhausted", String(curPeriod), "0"] }), { status: 200 });
        }

        if (initVal === null) {
          store.set(initKey, String(nowMs));
        }
        const nextPeriod = curPeriod + units;
        store.set(counterKey, String(nextPeriod));
        if (nextPeriod >= periodLimit) {
          store.set(exhaustedKey, "1");
        }
        let nextShort = 0;
        if (shortMax > 0) {
          if (isSlidingZset) {
            const entries = zsets.get(shortKey) ?? [];
            for (let i = 1; i <= units; i += 1) {
              entries.push({ score: serverNowMs, member: `${serverNowMs}:${nextPeriod}:${i}` });
            }
            zsets.set(shortKey, entries);
            expirations.set(shortKey, serverNowMs + shortWinMs);
            nextShort = curShort + units;
          } else {
            nextShort = curShort + units;
            store.set(shortKey, String(nextShort));
            if (!expirations.has(shortKey)) {
              expirations.set(shortKey, nowMs + shortWinMs);
            }
          }
        }
        if (cooldownMinMs > 0) {
          store.set(cooldownKey, String(nowMs + cooldownMinMs));
          expirations.set(cooldownKey, nowMs + cooldownMinMs);
        }
        const rem = Math.max(0, periodLimit - nextPeriod);
        return new Response(JSON.stringify({ result: ["ALLOW", String(nextPeriod), String(rem), String(nextShort)] }), { status: 200 });
      }

      // 2. Record provider restriction
      if (script.includes("markExhausted")) {
        const [blockedKey, exhaustedKey] = keys;
        const [newBlocked, markExhausted] = argv;
        if (newBlocked === "INF") {
          store.set(blockedKey, "INF");
        } else if (newBlocked !== "") {
          const incoming = Number(newBlocked);
          const cur = store.get(blockedKey);
          if (cur !== "INF") {
            const curNum = cur ? Number(cur) : 0;
            if (!curNum || incoming > curNum) {
              store.set(blockedKey, String(incoming));
            }
          }
        }
        if (markExhausted === "1") {
          store.set(exhaustedKey, "1");
        }
        return new Response(JSON.stringify({ result: ["OK"] }), { status: 200 });
      }

      // 3. Initialize period
      if (script.includes("KEYS[4], ARGV[4]")) {
        const [counterKey, initKey, exhaustedKey, activeKey] = keys;
        const [initCount, nowMs, limit, pid] = argv;
        store.set(counterKey, String(initCount));
        store.set(initKey, String(nowMs));
        if (Number(initCount) >= Number(limit)) {
          store.set(exhaustedKey, "1");
        } else {
          store.delete(exhaustedKey);
        }
        store.set(activeKey, String(pid));
        return new Response(JSON.stringify({ result: ["OK"] }), { status: 200 });
      }

      // 3b. Write shared ephemeral journey context (`railgaadi:ctx:v1:*`)
      if (script.includes("ERR_INVALID_TTL")) {
        const [liveKey, staticKey] = keys;
        const [liveJson, liveTtlRaw, staticJson, staticTtlRaw] = argv;
        const liveTtl = Number(liveTtlRaw);
        const staticTtl = Number(staticTtlRaw);
        if (!Number.isFinite(liveTtl) || liveTtl < 1000 || !Number.isFinite(staticTtl) || staticTtl < 1000) {
          return new Response(JSON.stringify({ result: "ERR_INVALID_TTL" }), { status: 200 });
        }
        const nowTick = harnessOptions.serverNowFn ? harnessOptions.serverNowFn() : Date.now();
        store.set(liveKey, String(liveJson));
        expirations.set(liveKey, nowTick + liveTtl);
        store.set(staticKey, String(staticJson));
        expirations.set(staticKey, nowTick + staticTtl);
        return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
      }

      // 4. Rollover accounting period
      if (script.includes("ALREADY_ROLLED_OVER")) {
        const [activeKey, prevCounterKey, , , nextCounterKey, nextInitKey, nextExKey, ledgerKey] = keys;
        const [prevId, prevEndsAtRaw, nextId, nextLimitRaw, startCountRaw, nowMsRaw, mode] = argv;
        const nowMs = Number(nowMsRaw);
        const prevEndsAt = Number(prevEndsAtRaw);
        const nextLimit = Number(nextLimitRaw);
        const startCount = Number(startCountRaw) || 0;

        if (store.get(activeKey) === nextId) {
          return new Response(
            JSON.stringify({
              result: [
                "ALREADY_ROLLED_OVER",
                store.get(prevCounterKey) ?? "0",
                store.get(nextCounterKey) ?? "0",
              ],
            }),
            { status: 200 }
          );
        }
        if (mode === "scheduled-rollover" && nowMs < prevEndsAt) {
          return new Response(JSON.stringify({ result: ["DENY", "period-not-ended", "0"] }), { status: 200 });
        }
        const prevFinal = Number(store.get(prevCounterKey) ?? "0") || 0;
        const h = hashes.get(ledgerKey) ?? {};
        h[prevId] = `${prevFinal}@${nowMs}`;
        hashes.set(ledgerKey, h);
        store.set(nextCounterKey, String(startCount));
        store.set(nextInitKey, String(nowMs));
        if (startCount >= nextLimit) {
          store.set(nextExKey, "1");
        } else {
          store.delete(nextExKey);
        }
        store.set(activeKey, nextId);
        return new Response(
          JSON.stringify({ result: ["ROLLED_OVER", String(prevFinal), String(startCount)] }),
          { status: 200 }
        );
      }
    }

    return new Response(JSON.stringify({ error: "Unsupported mock command" }), { status: 400 });
  }

  return {
    fetchFn,
    injectCorruptedValue,
    deleteKey,
    getCommandCount,
    resetCommandCount,
    getHash,
  };
}

test("Step 19.5: Upstash atomic reservation enforces cross-instance contention, cache-hit zero-command savings, and restart durability", async () => {
  const { UpstashRestQuotaStoreBackend, buildQuotaStorageKeys } = require("@/lib/quota-upstash");
  const { deriveProviderAccountScope } = require("@/lib/quota-store");
  const { searchTrains } = require("@/lib/railradar/client");
  const { createQuotaState } = require("@/lib/railradar/quota");

  const harness = createInMemoryUpstashRestHarness();
  const backend = new UpstashRestQuotaStoreBackend({
    restUrl: "https://test-quota.upstash.io",
    restToken: "upstash_test_token_redacted",
    fetchFn: harness.fetchFn,
  });

  const period = {
    periodId: "railradar-2026-11",
    startsAtMs: Date.UTC(2026, 10, 1),
    endsAtMs: Date.UTC(2026, 11, 1),
    limit: 2,
    requireInitialized: true,
  };
  const nowMs = Date.UTC(2026, 10, 29, 10, 0, 0);
  const accountScope = deriveProviderAccountScope("railradar", "shared-prod-key");

  // Uninitialized period fails closed in production-like initialized-required mode
  const deniedUninit = await backend.reserveUpstreamDispatch({
    provider: "railradar",
    accountScope,
    units: 1,
    period,
    shortWindow: { maxRequests: 10, windowMs: 60_000 },
    nowMs,
  });
  assert.equal(deniedUninit.allowed, false);
  assert.equal(deniedUninit.reason, "period-uninitialized");

  // Explicitly initialize period with count=1 -> 1 remaining slot left across ALL instances
  await backend.initializeAccountingPeriod({
    provider: "railradar",
    accountScope,
    period,
    initialCount: 1,
    nowMs,
  });

  // Two separate instances (`instanceA` and `instanceB`) share ONLY the Upstash backend and race for the last 1 slot
  const instanceA = createQuotaState({ devBudgetLimit: null, sharedBackend: backend });
  const instanceB = createQuotaState({ devBudgetLimit: null, sharedBackend: backend });

  let upstreamCalls = 0;
  const searchFetch = async () => {
    upstreamCalls += 1;
    return new Response(
      JSON.stringify({
        success: true,
        data: [{ number: "12951", name: "Rajdhani Express", source: "MMCT", dest: "NDLS" }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  harness.resetCommandCount();
  const prevStart = process.env.RAILRADAR_PERIOD_START_ISO;
  const prevEnd = process.env.RAILRADAR_PERIOD_END_ISO;
  const prevId = process.env.RAILRADAR_PERIOD_ID;
  const prevLimit = process.env.RAILRADAR_PERIOD_LIMIT;
  process.env.RAILRADAR_PERIOD_START_ISO = "2026-11-01T00:00:00Z";
  process.env.RAILRADAR_PERIOD_END_ISO = "2026-12-01T00:00:00Z";
  process.env.RAILRADAR_PERIOD_ID = "railradar-2026-11";
  process.env.RAILRADAR_PERIOD_LIMIT = "2";

  try {
    const outcomes = await Promise.allSettled([
      searchTrains(
        { query: "12951", clientKey: "c1" },
        { apiKey: "shared-prod-key", fetchFn: searchFetch, quotaState: instanceA, now: () => nowMs }
      ),
      searchTrains(
        { query: "02951", clientKey: "c2" },
        { apiKey: "shared-prod-key", fetchFn: searchFetch, quotaState: instanceB, now: () => nowMs }
      ),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(upstreamCalls, 1);
    assert.equal(rejected[0].reason.code, "QUOTA_EXCEEDED");

    // Repeated cache hits on winning instance consume ZERO Upstash commands and ZERO upstream calls
    const cmdsBeforeCacheHit = harness.getCommandCount();
    const cachedHit = await searchTrains(
      { query: fulfilled[0].value.query, clientKey: "c1" },
      { apiKey: "shared-prod-key", fetchFn: searchFetch, quotaState: instanceA, now: () => nowMs }
    );
    assert.equal(cachedHit.cached, true);
    assert.equal(harness.getCommandCount(), cmdsBeforeCacheHit);
    assert.equal(upstreamCalls, 1);

    // Simulating cold process restart (brand-new `instanceC`): exhaustion stays enforced
    const instanceC = createQuotaState({ devBudgetLimit: null, sharedBackend: backend });
    await assert.rejects(
      () =>
        searchTrains(
          { query: "12952", clientKey: "c3" },
          { apiKey: "shared-prod-key", fetchFn: searchFetch, quotaState: instanceC, now: () => nowMs }
        ),
      (err) => err.code === "QUOTA_EXCEEDED"
    );
    assert.equal(upstreamCalls, 1);

    // Removing Redis period keys mid-period fails closed (`period-uninitialized`) when `requireInitialized: true`
    const keys = buildQuotaStorageKeys({ provider: "railradar", accountScope, periodId: "railradar-2026-11" });
    harness.deleteKey(keys.exhaustedKey);
    harness.deleteKey(keys.periodCounterKey);
    harness.deleteKey(keys.periodInitKey);
    const wipedRes = await backend.reserveUpstreamDispatch({
      provider: "railradar",
      accountScope,
      units: 1,
      period,
      shortWindow: { maxRequests: 10, windowMs: 60_000 },
      nowMs,
    });
    assert.equal(wipedRes.allowed, false);
    assert.equal(wipedRes.reason, "period-uninitialized");
  } finally {
    if (prevStart === undefined) delete process.env.RAILRADAR_PERIOD_START_ISO;
    else process.env.RAILRADAR_PERIOD_START_ISO = prevStart;
    if (prevEnd === undefined) delete process.env.RAILRADAR_PERIOD_END_ISO;
    else process.env.RAILRADAR_PERIOD_END_ISO = prevEnd;
    if (prevId === undefined) delete process.env.RAILRADAR_PERIOD_ID;
    else process.env.RAILRADAR_PERIOD_ID = prevId;
    if (prevLimit === undefined) delete process.env.RAILRADAR_PERIOD_LIMIT;
    else process.env.RAILRADAR_PERIOD_LIMIT = prevLimit;
  }
});

test("Step 19.5: Fail-closed quota store outages, corrupt records, invalid config, and deployment policy separation", async () => {
  const { UpstashRestQuotaStoreBackend, validateUpstashRestEndpointUrl, buildQuotaStorageKeys } = require("@/lib/quota-upstash");
  const { QuotaStoreFailureError } = require("@/lib/quota-store");
  const { getServerDeploymentPolicy } = require("@/lib/policy");

  // 1. Endpoint URL validation blocks HTTP, embedded credentials, non-upstash domains, custom ports, query injection
  assert.throws(() => validateUpstashRestEndpointUrl(""), QuotaStoreFailureError);
  assert.throws(() => validateUpstashRestEndpointUrl("http://evil.upstash.io"), QuotaStoreFailureError);
  assert.throws(() => validateUpstashRestEndpointUrl("https://user:pass@my.upstash.io"), QuotaStoreFailureError);
  assert.throws(() => validateUpstashRestEndpointUrl("https://redis.example.com"), QuotaStoreFailureError);
  assert.throws(() => validateUpstashRestEndpointUrl("https://my.upstash.io:8443"), QuotaStoreFailureError);
  assert.throws(() => validateUpstashRestEndpointUrl("https://my.upstash.io?foo=bar"), QuotaStoreFailureError);
  assert.equal(validateUpstashRestEndpointUrl("https://safe-db.upstash.io/"), "https://safe-db.upstash.io");

  // 2. Store failure cases (401, 429, OOM, timeout/ambiguous, corrupted envelope) fail closed with retryable=false
  const failureSpecs = [
    { name: "401 auth failure", fetchFn: async () => new Response("{}", { status: 401 }), expectedCode: "QUOTA_STORE_AUTH_ERROR" },
    { name: "429 rate limited", fetchFn: async () => new Response("{}", { status: 429 }), expectedCode: "QUOTA_STORE_RATE_LIMITED" },
    { name: "OOM capacity exhausted", fetchFn: async () => new Response(JSON.stringify({ error: "ERR OOM max data size reached" }), { status: 200 }), expectedCode: "QUOTA_STORE_CAPACITY_EXCEEDED" },
    { name: "Malformed JSON", fetchFn: async () => new Response("not-json", { status: 200 }), expectedCode: "QUOTA_STORE_CORRUPTED" },
    {
      name: "Abort/timeout ambiguous outcome",
      fetchFn: async () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      },
      expectedCode: "QUOTA_STORE_TIMEOUT",
    },
  ];

  const sampleReq = {
    provider: "railradar",
    accountScope: "railradar:test",
    units: 1,
    period: {
      periodId: "p1",
      startsAtMs: 0,
      endsAtMs: 1_000_000_000_000,
      limit: 100,
      requireInitialized: false,
    },
    shortWindow: null,
    nowMs: 100_000,
  };

  for (const spec of failureSpecs) {
    const adapter = new UpstashRestQuotaStoreBackend({
      restUrl: "https://fail-test.upstash.io",
      restToken: "tok_test",
      fetchFn: spec.fetchFn,
    });
    await assert.rejects(
      () => adapter.reserveUpstreamDispatch(sampleReq),
      (err) => err instanceof QuotaStoreFailureError && err.code === spec.expectedCode && err.retryable === false,
      `Expected fail-closed for ${spec.name}`
    );
  }

  // 3. Corrupted stored Redis counter triggers QUOTA_STORE_CORRUPTED
  const harness = createInMemoryUpstashRestHarness();
  const keys = buildQuotaStorageKeys({ provider: "railradar", accountScope: "railradar:corrupt", periodId: "p1" });
  harness.injectCorruptedValue(keys.periodCounterKey, "not-a-number");
  const corruptBackend = new UpstashRestQuotaStoreBackend({
    restUrl: "https://corrupt-test.upstash.io",
    restToken: "tok_test",
    fetchFn: harness.fetchFn,
  });
  await assert.rejects(
    () =>
      corruptBackend.reserveUpstreamDispatch({
        ...sampleReq,
        accountScope: "railradar:corrupt",
      }),
    (err) => err instanceof QuotaStoreFailureError && err.code === "QUOTA_STORE_CORRUPTED"
  );

  // 4. Policy distinction: configured adapter WITHOUT `QUOTA_STORE_DEPLOYED_VERIFIED=1` keeps `durableQuotaAvailable === false`
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;
  const prevVer = process.env.QUOTA_STORE_DEPLOYED_VERIFIED;
  const prevMode = process.env.APP_DEPLOYMENT_MODE;
  const prevRail = process.env.RAILRADAR_LIVE_ENABLED;
  const prevRights = process.env.RAILRADAR_USAGE_RIGHTS_APPROVED;
  process.env.UPSTASH_REDIS_REST_URL = "https://configured-only.upstash.io";
  process.env.UPSTASH_REDIS_REST_TOKEN = "token_only";
  process.env.QUOTA_STORE_DEPLOYED_VERIFIED = "0";
  process.env.APP_DEPLOYMENT_MODE = "restricted-production";
  process.env.RAILRADAR_LIVE_ENABLED = "1";
  process.env.RAILRADAR_USAGE_RIGHTS_APPROVED = "1";

  try {
    const policy = getServerDeploymentPolicy({ hasRailRadarKeyOverride: true });
    assert.equal(policy.durableQuotaAvailable, false);
    assert.equal(policy.liveTracking.enabled, false);
    assert.equal(policy.liveTracking.reason, "missing-durable-quota");
  } finally {
    if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
    if (prevVer === undefined) delete process.env.QUOTA_STORE_DEPLOYED_VERIFIED;
    else process.env.QUOTA_STORE_DEPLOYED_VERIFIED = prevVer;
    if (prevMode === undefined) delete process.env.APP_DEPLOYMENT_MODE;
    else process.env.APP_DEPLOYMENT_MODE = prevMode;
    if (prevRail === undefined) delete process.env.RAILRADAR_LIVE_ENABLED;
    else process.env.RAILRADAR_LIVE_ENABLED = prevRail;
    if (prevRights === undefined) delete process.env.RAILRADAR_USAGE_RIGHTS_APPROVED;
    else process.env.RAILRADAR_USAGE_RIGHTS_APPROVED = prevRights;
  }
});

test("Step 19.5: Monthly rollover, overlapping schedule rejection, concurrent rollover race protection, and RailRadar default conservative period", async () => {
  const { UpstashRestQuotaStoreBackend, buildQuotaStorageKeys } = require("@/lib/quota-upstash");
  const {
    QuotaStoreFailureError,
    resolveProviderAccountingPolicy,
    validateNonOverlappingAccountingPeriods,
  } = require("@/lib/quota-store");

  // Default RailRadar policy does NOT auto-reset on midnight 1st calendar day when schedule is unknown
  const dec1MidnightMs = Date.UTC(2026, 11, 1, 0, 0, 0);
  const railDefault = resolveProviderAccountingPolicy("railradar", dec1MidnightMs);
  assert.equal(railDefault.period.endsAtMs, Number.MAX_SAFE_INTEGER);

  const pNov = {
    periodId: "rr-2026-11",
    startsAtMs: Date.UTC(2026, 10, 1),
    endsAtMs: Date.UTC(2026, 11, 1),
    limit: 500,
    requireInitialized: true,
  };
  const pOverlap = {
    periodId: "rr-2026-12",
    startsAtMs: Date.UTC(2026, 10, 28), // overlaps Nov!
    endsAtMs: Date.UTC(2027, 0, 1),
    limit: 500,
    requireInitialized: true,
  };
  assert.ok(validateNonOverlappingAccountingPeriods(pNov, pOverlap) !== null);

  const pDec = {
    periodId: "rr-2026-12",
    startsAtMs: Date.UTC(2026, 11, 1),
    endsAtMs: Date.UTC(2027, 0, 1),
    limit: 500,
    requireInitialized: true,
  };

  const harness = createInMemoryUpstashRestHarness();
  const backend = new UpstashRestQuotaStoreBackend({
    restUrl: "https://rollover-test.upstash.io",
    restToken: "tok_rollover",
    fetchFn: harness.fetchFn,
  });

  await backend.initializeAccountingPeriod({
    provider: "railradar",
    accountScope: "railradar:acct1",
    period: pNov,
    initialCount: 500,
    nowMs: Date.UTC(2026, 10, 29),
  });

  // Premature scheduled rollover before period end fails closed
  await assert.rejects(
    () =>
      backend.rolloverAccountingPeriod({
        provider: "railradar",
        accountScope: "railradar:acct1",
        previousPeriod: pNov,
        nextPeriod: pDec,
        nowMs: Date.UTC(2026, 10, 30, 23, 59, 0),
        mode: "scheduled-rollover",
      }),
    (err) => err instanceof QuotaStoreFailureError
  );

  // Concurrent rollover attempts after period ends: only ONE resets & archives into separate ledger
  const rollovers = await Promise.all([
    backend.rolloverAccountingPeriod({
      provider: "railradar",
      accountScope: "railradar:acct1",
      previousPeriod: pNov,
      nextPeriod: pDec,
      nowMs: Date.UTC(2026, 11, 1, 0, 5, 0),
      mode: "scheduled-rollover",
    }),
    backend.rolloverAccountingPeriod({
      provider: "railradar",
      accountScope: "railradar:acct1",
      previousPeriod: pNov,
      nextPeriod: pDec,
      nowMs: Date.UTC(2026, 11, 1, 0, 5, 0),
      mode: "scheduled-rollover",
    }),
  ]);
  assert.equal(rollovers.filter((r) => r.rolledOver).length, 1);
  assert.equal(rollovers.filter((r) => r.alreadyRolledOver).length, 1);
  assert.equal(rollovers[0].previousFinalCount, 500);

  const ledgerKeys = buildQuotaStorageKeys({
    provider: "railradar",
    accountScope: "railradar:acct1",
    periodId: pNov.periodId,
  });
  const ledger = harness.getHash(ledgerKeys.ledgerHashKey);
  assert.ok(String(ledger[pNov.periodId]).startsWith("500@"));
});

test("Step 19.5: Retry-After preserves valid deadlines >24h, blocks overflows, persists across instances & weather/elevation unit counting", async () => {
  const { parseRetryAfterHeaderMs, searchTrains } = require("@/lib/railradar/client");
  const { createQuotaState } = require("@/lib/railradar/quota");
  const { UpstashRestQuotaStoreBackend } = require("@/lib/quota-upstash");
  const { getCurrentWeatherAtCoords } = require("@/lib/weather/client");
  const { createWeatherQuotaState } = require("@/lib/weather/quota");
  const { getRouteElevationProfile } = require("@/lib/elevation/client");
  const { createElevationQuotaState } = require("@/lib/elevation/quota");

  const nowMs = Date.UTC(2026, 10, 29, 12, 0, 0);

  // Valid >24h Retry-After (48 hours = 172800s and 30 days = 2592000s) preserved without truncation!
  const fortyEightH = parseRetryAfterHeaderMs("172800", nowMs);
  assert.equal(fortyEightH.retryAfterSeconds, 172_800);
  assert.equal(fortyEightH.retryAfterMs, 172_800_000);
  assert.equal(fortyEightH.blocksIndefinitely, false);

  const thirtyDaysDate = new Date(nowMs + 30 * 86_400_000).toUTCString();
  const parsedDate = parseRetryAfterHeaderMs(thirtyDaysDate, nowMs);
  assert.equal(parsedDate.retryAfterSeconds, 30 * 86_400);
  assert.equal(parsedDate.blocksIndefinitely, false);

  // Valid but unrepresentably massive Retry-After blocks conservatively
  const huge = parseRetryAfterHeaderMs("999999999999999999", nowMs);
  assert.equal(huge.blocksIndefinitely, true);

  // Cross-instance provider-wide block persistence: Instance A gets 429 (48h), Instance B stays blocked!
  const harness = createInMemoryUpstashRestHarness();
  const backend = new UpstashRestQuotaStoreBackend({
    restUrl: "https://retry-test.upstash.io",
    restToken: "tok_retry",
    fetchFn: harness.fetchFn,
  });

  const qA = createQuotaState({ devBudgetLimit: null, sharedBackend: backend });
  const qB = createQuotaState({ devBudgetLimit: null, sharedBackend: backend });

  let calls = 0;
  await assert.rejects(
    () =>
      searchTrains(
        { query: "12951", clientKey: "c1" },
        {
          apiKey: "retry-shared-key",
          quotaState: qA,
          now: () => nowMs,
          fetchFn: async () => {
            calls += 1;
            return new Response(JSON.stringify({ success: false }), {
              status: 429,
              headers: { "Retry-After": "172800" },
            });
          },
        }
      ),
    (err) => err.code === "RATE_LIMITED" && err.retryAfterSeconds === 172_800
  );

  await assert.rejects(
    () =>
      searchTrains(
        { query: "02951", clientKey: "c2" },
        {
          apiKey: "retry-shared-key",
          quotaState: qB,
          now: () => nowMs + 3600_000, // 1h later (still inside 48h window)
          fetchFn: async () => {
            calls += 1;
            return new Response("{}", { status: 200 });
          },
        }
      ),
    (err) => err.code === "RATE_LIMITED" && err.retryAfterSeconds >= 169_000
  );
  assert.equal(calls, 1);

  // Failed weather upstream consumes shared quota (not refunded)
  const wq = createWeatherQuotaState({ devBudgetLimit: null, sharedBackend: backend });
  const { resolveProviderAccountingPolicy, deriveProviderAccountScope } = require("@/lib/quota-store");
  const wPolicy = resolveProviderAccountingPolicy("openweather", nowMs);
  await backend.initializeAccountingPeriod({
    provider: "openweather",
    accountScope: deriveProviderAccountScope("openweather", "wx-key"),
    period: { ...wPolicy.period, limit: 1 },
    initialCount: 0,
    nowMs,
  });
  const prevWxLimit = process.env.OPENWEATHER_PERIOD_LIMIT;
  process.env.OPENWEATHER_PERIOD_LIMIT = "1";
  try {
    await assert.rejects(
      () =>
        getCurrentWeatherAtCoords(
          { lat: 19.0, lng: 72.8 },
          {
            apiKey: "wx-key",
            quotaState: wq,
            now: () => nowMs,
            fetchFn: async () => new Response("fail", { status: 500 }),
          }
        ),
      (err) => err.code === "PROVIDER_ERROR"
    );
    await assert.rejects(
      () =>
        getCurrentWeatherAtCoords(
          { lat: 28.6, lng: 77.2 },
          {
            apiKey: "wx-key",
            quotaState: wq,
            now: () => nowMs,
            fetchFn: async () => new Response("{}", { status: 200 }),
          }
        ),
      (err) => err.code === "PROVIDER_QUOTA_EXCEEDED"
    );
  } finally {
    if (prevWxLimit === undefined) delete process.env.OPENWEATHER_PERIOD_LIMIT;
    else process.env.OPENWEATHER_PERIOD_LIMIT = prevWxLimit;
  }

  // Elevation concurrency gate rejects 3rd distinct concurrent corridor profile cleanly (`MAX_CONCURRENT_ELEVATION_PROFILES = 2`)
  const dense = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const eq = createElevationQuotaState({ devBudgetLimit: null });
  eq.activeUpstreamProfiles = 2;
  await assert.rejects(
    () =>
      getRouteElevationProfile(
        { journey: { ...dense, isDemo: false }, clientKey: "u1" },
        {
          apiKey: "topo-key",
          quotaState: eq,
          allowNonCommercialLocal: true,
          fetchFn: async () => new Response("", { status: 200 }),
        }
      ),
    (err) => err.code === "PROVIDER_QUOTA_EXCEEDED"
  );
});

test("Step 19.5 Section 13: Canonical 7-SPL 1 consistency, strict discovery boundary tolerance, speed anchor correspondence, and prod map guards", () => {
  const { validateTrainNumber } = require("@/lib/railradar/validation");
  const { normalizeCanonicalSavedTrainNumber, buildSavedTrainJourneyHref } = require("@/lib/storage/saved-trains");
  const { associateFeatureWithCorridor, extractOrderedTrackSegments, buildCorridorQuerySections } = require("@/lib/discovery/geometry");
  const { computeJourneyAnalytics } = require("@/lib/analytics/journey-analytics");
  const { resolveDevMapMockError, isOfflineDevMapStyleUrl, OFFLINE_DEV_MAP_STYLE_URL } = require("@/lib/map/config");
  const { formatDiscoveryRelationBadge } = require("@/lib/map/overlays");

  // 1. Canonical train ID `"7-SPL 1"` consistent across validation, Saved trains, and route hrefs
  assert.equal(validateTrainNumber(" 7-SPL   1 "), "7-SPL 1");
  assert.equal(normalizeCanonicalSavedTrainNumber(" 7-SPL   1 "), "7-SPL 1");
  assert.equal(
    buildSavedTrainJourneyHref("7-SPL 1", "2026-11-24"),
    "/journey/7-SPL%201/2026-11-24"
  );

  // 2. Discovery boundary clamping: points slightly past route line only adjust sub-0.5km rounding;
  //    points >2km distant outside category radius stay rejected cleanly
  const dense = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const segs = extractOrderedTrackSegments(dense.routeGeometry.scheduledRoute);
  const secs = buildCorridorQuerySections(segs, dense.stops);
  const sec0 = secs[0];
  const farAway = associateFeatureWithCorridor({
    anchorCoords: { lat: 28.64, lng: 77.22 }, // Delhi coordinate vs MMCT-BVI section 0
    wayCoords: [{ lat: 28.64, lng: 77.22 }],
    segments: segs,
    stops: dense.stops,
    activeSection: sec0,
    maxCategoryDistanceKm: 5,
  });
  assert.ok(farAway && farAway.isOutOfSection === true);

  // 3. Speed anchor correspondence: reported-position-estimate returns unavailable when currentSequence is unmapped
  const liveUnmapped = {
    ...dense,
    isDemo: false,
    trackingMode: "real-time",
    isLive: true,
    freshnessTier: "recent",
    isStale: false,
    stops: dense.stops.map((s) =>
      s.sequence === 1 ? s : { ...s, provenance: "predicted" }
    ),
    progress: {
      ...dense.progress,
      currentSequence: 99999,
      isDivertedLocation: false,
      distanceCoveredKm: 400,
    },
  };
  const analyticsUnmapped = computeJourneyAnalytics(liveUnmapped);
  assert.equal(analyticsUnmapped.speed.averageJourneySpeedIncludingStopsKmh, null);
  assert.equal(analyticsUnmapped.speed.provenance, "unavailable");

  // 4. Dev map flags disabled cleanly outside development
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    assert.equal(
      resolveDevMapMockError({ demoScenario: "dense", search: "?mapMockError=403" }),
      null
    );
    assert.equal(isOfflineDevMapStyleUrl(OFFLINE_DEV_MAP_STYLE_URL), false);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
  }

  // 5. Landmark badge never implies confirmed railway traversal
  const landmarkBadge = formatDiscoveryRelationBadge({
    category: "landmark",
    routeAssociation: {
      relation: "along-route",
      alignmentConfidence: "none",
      distanceFromRouteKm: 0.4,
      nearestChainageKm: 10,
      sectionIndex: 0,
      nearestStationCode: "MMCT",
      nearestStationName: "Mumbai Central",
      districtName: null,
      isAlignmentVerified: false,
    },
  });
  assert.equal(landmarkBadge, "Along the railway corridor");
});

test("Step 19.6: Portfolio release mode policy, SSR loader, API route isolation, stable account scope, 0.1km tolerance, CSP, and client isolation", async () => {
  const { getServerDeploymentPolicy, getPublicFeatureCapabilities } = require("@/lib/policy");
  const { resolveJourneyPageInitialData } = require("@/lib/security/journey-page-loader");
  const { handleTrainSearchGet } = require("@/lib/railradar/handler");
  const { handleTrainLiveGet } = require("@/lib/railradar/live-handler");
  const { handleTrainRouteGet } = require("@/lib/railradar/route-handler");
  const { handleTrainElevationGet } = require("@/lib/elevation/handler");
  const { handleTrainWeatherGet } = require("@/lib/weather/handler");
  const { handleTrainDiscoveryGet } = require("@/lib/discovery/handler");
  const { buildPortfolioSearchResults } = require("@/lib/railradar/demo-fixtures");
  const { deriveProviderAccountScope, QuotaStoreFailureError } = require("@/lib/quota-store");
  const { associateFeatureWithCorridor, extractOrderedTrackSegments } = require("@/lib/discovery/geometry");
  const { buildSecurityHeaders } = require("@/lib/security/headers");
  const { PORTFOLIO_ROUTE_MAP_STYLE_URL, isPortfolioRouteMapStyleUrl } = require("@/lib/map/config");

  const envSnapshot = { ...process.env };
  const restoreEnv = () => {
    for (const k of Object.keys(process.env)) {
      if (!(k in envSnapshot)) {
        delete process.env[k];
      }
    }
    for (const [k, v] of Object.entries(envSnapshot)) {
      process.env[k] = v;
    }
  };

  try {
    // 1. Default production stays restricted-production even with zero external keys
    process.env.NODE_ENV = "production";
    delete process.env.APP_DEPLOYMENT_MODE;
    delete process.env.PORTFOLIO_MODE_ENABLED;
    delete process.env.DEMO_MODE_ENABLED;
    let policy = getServerDeploymentPolicy();
    assert.equal(policy.mode, "restricted-production");
    assert.equal(policy.demo.enabled, false);
    assert.equal(policy.liveTracking.enabled, false);

    // 2. Conflicting restricted-production + PORTFOLIO_MODE_ENABLED=1 fails closed
    process.env.APP_DEPLOYMENT_MODE = "restricted-production";
    process.env.PORTFOLIO_MODE_ENABLED = "1";
    policy = getServerDeploymentPolicy();
    assert.equal(policy.mode, "restricted-production");
    assert.equal(policy.hasInvalidConfig, true);
    assert.equal(policy.demo.enabled, false);

    // 3. Explicit production portfolio mode enables curated demonstrations cleanly with 0 live APIs
    process.env.APP_DEPLOYMENT_MODE = "portfolio";
    delete process.env.PORTFOLIO_MODE_ENABLED;
    delete process.env.RAILRADAR_API_KEY;
    delete process.env.OPENTOPOGRAPHY_API_KEY;
    delete process.env.OPENWEATHER_API_KEY;
    delete process.env.NEXT_PUBLIC_MAPTILER_KEY;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    policy = getServerDeploymentPolicy();
    assert.equal(policy.mode, "portfolio");
    assert.equal(policy.demo.enabled, true);
    assert.equal(policy.mixedVerification.enabled, false);
    assert.equal(policy.liveTracking.enabled, false);
    assert.equal(policy.mapTiles.enabled, false);
    assert.equal(policy.elevation.enabled, false);
    assert.equal(policy.weather.enabled, false);
    assert.equal(policy.discovery.enabled, false);
    assert.equal(getPublicFeatureCapabilities(policy).mode, "portfolio");
    assert.equal(isPortfolioRouteMapStyleUrl(PORTFOLIO_ROUTE_MAP_STYLE_URL), true);

    // 4. Portfolio curated search catalog strictly returns runnable curated trains only
    const catalogHits = buildPortfolioSearchResults("Mumbai");
    assert.deepEqual(
      catalogHits.map((t) => t.number),
      ["02951", "12951"]
    );
    assert.equal(buildPortfolioSearchResults("12952").length, 0);

    // 5. Portfolio SSR loader serves curated trains cleanly & blocks arbitrary live trains
    const ssrCurated = await resolveJourneyPageInitialData({
      trainNumber: "12951",
      departureDate: "2026-11-24",
      searchParams: {},
      headers: new Headers(),
      allowMixedSubParams: true,
    });
    assert.equal(ssrCurated.initialError, null);
    assert.equal(ssrCurated.initialJourney.isDemo, true);
    assert.equal(ssrCurated.demoScenario, "running");

    const ssrBlocked = await resolveJourneyPageInitialData({
      trainNumber: "12301",
      departureDate: "2026-11-24",
      searchParams: {},
      headers: new Headers(),
      allowMixedSubParams: true,
    });
    assert.equal(ssrBlocked.initialJourney, null);
    assert.equal(ssrBlocked.initialError.code, "FEATURE_DISABLED");

    // 6. Portfolio API routes block live upstream endpoints (503) & serve curated ?demo=running offline
    const searchRes = await handleTrainSearchGet(
      new NextRequest("http://localhost:3000/api/trains/search?q=12951")
    );
    assert.equal(searchRes.status, 503);

    const liveRes = await handleTrainLiveGet(
      new NextRequest("http://localhost:3000/api/trains/12951/live?date=2026-11-24"),
      "12951"
    );
    assert.equal(liveRes.status, 503);

    const routeRes = await handleTrainRouteGet(
      new NextRequest("http://localhost:3000/api/trains/12951/route"),
      "12951"
    );
    assert.equal(routeRes.status, 503);

    const elevNoDemo = await handleTrainElevationGet(
      new NextRequest("http://localhost:3000/api/trains/12951/elevation?date=2026-11-24"),
      "12951"
    );
    assert.equal(elevNoDemo.status, 503);

    const elevPortfolio = await handleTrainElevationGet(
      new NextRequest("http://localhost:3000/api/trains/12951/elevation?date=2026-11-24&demo=running"),
      "12951"
    );
    assert.equal(elevPortfolio.status, 200);
    const elevJson = await elevPortfolio.json();
    assert.equal(elevJson.isSimulated, true);
    assert.equal(elevJson.requestCountUsed, 0);

    const wxPortfolio = await handleTrainWeatherGet(
      new NextRequest("http://localhost:3000/api/trains/12951/weather?date=2026-11-24&demo=running"),
      "12951"
    );
    assert.equal(wxPortfolio.status, 200);
    const wxJson = await wxPortfolio.json();
    assert.equal(wxJson.isSimulated, true);
    assert.equal(wxJson.requestsUsedThisCall, 0);

    const discPortfolio = await handleTrainDiscoveryGet(
      new NextRequest("http://localhost:3000/api/trains/12951/discovery?date=2026-11-24&demo=running"),
      "12951"
    );
    assert.equal(discPortfolio.status, 200);
    const discJson = await discPortfolio.json();
    assert.equal(discJson.isSimulated, true);

    // 7. Production quota account scope must be explicit & stable across API key rotation
    delete process.env.RAILRADAR_ACCOUNT_ID;
    assert.throws(
      () => deriveProviderAccountScope("railradar", "secret-v1", { requireExplicitInProduction: true }),
      (err) => err instanceof QuotaStoreFailureError && err.code === "QUOTA_STORE_UNCONFIGURED"
    );
    process.env.RAILRADAR_ACCOUNT_ID = "rr_prod_main";
    assert.equal(
      deriveProviderAccountScope("railradar", "secret-v1", { requireExplicitInProduction: true }),
      "railradar:rr_prod_main"
    );
    assert.equal(
      deriveProviderAccountScope("railradar", "secret-v2-rotated", { requireExplicitInProduction: true }),
      "railradar:rr_prod_main"
    );

    // 8. Tightened 0.1 km boundary rounding tolerance rejects 0.4 km endKm overrun cleanly
    const straightSegs = extractOrderedTrackSegments({
      source: "demo",
      totalDistanceKm: 10.5,
      hasGeometryGaps: false,
      isDiverted: false,
      segmentGapIndices: [],
      type: "LineString",
      coordinates: [
        [72.82, 19.0],
        [72.92, 19.0],
      ],
    });
    const overstretchedSection = {
      index: 0,
      label: "TEST -> END",
      fromStationCode: "AAA",
      fromStationName: "Start",
      toStationCode: "BBB",
      toStationName: "End",
      startKm: 0,
      endKm: 9.0, // section slice spans ~10.5 km while reported endKm = 9.0 km (+1.5km)
      lengthKm: 9.0,
      center: [72.87, 19.0],
      bbox: [18.95, 72.81, 19.05, 72.93],
      radiusMeters: 3000,
      sectionCoords: [
        [72.82, 19.0],
        [72.92, 19.0],
      ],
      isCurrentTrainSection: true,
      hasUpcomingStops: true,
    };
    // Feature at ~9.4 km along track (+0.4 km past 9.0 km endKm) MUST fail >0.1 km tolerance
    const borderCheck = associateFeatureWithCorridor({
      anchorCoords: { lat: 19.0, lng: 72.91 },
      wayCoords: [[72.91, 19.0]],
      segments: straightSegs,
      stops: [],
      activeSection: overstretchedSection,
      maxCategoryDistanceKm: 5,
    });
    assert.ok(borderCheck && borderCheck.isOutOfSection === true);

    // 9. Hardened CSP headers in HTTPS production (portfolio + no unsafe-eval / wildcards)
    const secHeaders = buildSecurityHeaders({
      nodeEnv: "production",
      appUrl: "https://railgaadi.example.com",
    });
    const csp = secHeaders.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    const cspRo = secHeaders.find((h) => h.key === "Content-Security-Policy-Report-Only")?.value ?? "";
    assert.ok(csp.includes("connect-src 'self'"));
    assert.ok(csp.includes("worker-src 'self' blob:"));
    assert.ok(csp.includes("upgrade-insecure-requests"));
    assert.ok(!csp.includes("*") && !cspRo.includes("*"));
    assert.ok(!csp.includes("unsafe-eval") && !cspRo.includes("unsafe-eval"));

    // 10. Server-only quota & policy modules are never imported directly inside client components
    const componentFiles = [];
    const walkComponents = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkComponents(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) componentFiles.push(full);
      }
    };
    walkComponents(path.join(srcRoot, "components"));
    for (const file of componentFiles) {
      const content = fs.readFileSync(file, "utf8");
      assert.ok(
        !/@\/lib\/(quota-upstash|quota-store|policy)\b/.test(content),
        `Client component ${file} must not import server-only quota/policy modules`
      );
    }
  } finally {
    restoreEnv();
  }
});

test("Step 19.7A: Proxy per-request nonce CSP, consistent canonical demo names, shareable URL sanitization, and portfolio env isolation", () => {
  const { buildSecurityHeaders } = require("@/lib/security/headers");
  const { proxy } = require("@/proxy");
  const { buildShareableJourneyUrl } = require("@/lib/map/camera");

  // 1. Proxy generates distinct nonces per request and enforces strict script-src in production
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const res1 = proxy(new NextRequest("https://example.invalid/"));
    const res2 = proxy(new NextRequest("https://example.invalid/saved"));
    const csp1 = res1.headers.get("content-security-policy") ?? "";
    const csp2 = res2.headers.get("content-security-policy") ?? "";
    assert.ok(csp1.includes("script-src 'self' 'nonce-"));
    assert.ok(csp1.includes("'strict-dynamic'"));
    assert.ok(!csp1.includes("'unsafe-eval'"));
    assert.ok(!csp1.includes("*"));
    assert.notEqual(csp1, csp2);

    const headersNonced = buildSecurityHeaders({
      nodeEnv: "production",
      nonce: "abc123==",
    });
    const cspDirect = headersNonced.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    assert.ok(cspDirect.includes("'nonce-abc123==' 'strict-dynamic'"));
    assert.ok(cspDirect.includes("style-src 'self' 'unsafe-inline'"));
    assert.ok(cspDirect.includes("worker-src 'self' blob:"));
  } finally {
    process.env.NODE_ENV = prevEnv;
  }

  // 2. Canonical train names match across running & dense scenarios
  const dense12951 = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
  const running12951 = buildDemoJourneyFixture("running", "12951", "2026-11-24");
  const dense02951 = buildDemoJourneyFixture("dense", "02951", "2026-11-24");
  assert.equal(dense12951.trainName, running12951.trainName);
  assert.equal(dense12951.trainName, "Mumbai Central - New Delhi Tejas Rajdhani Express");
  assert.equal(dense02951.trainName, "Mumbai Central - New Delhi AC Special");

  // 3. Shareable journey URL helper strips local verification/debug parameters cleanly
  assert.equal(
    buildShareableJourneyUrl(
      "https://deployed-app.example/journey/12951/2026-11-24?demo=running&mapMockError=403&refresh=1&zoom=8"
    ),
    "https://deployed-app.example/journey/12951/2026-11-24?demo=running&zoom=8"
  );
});

test("Step 20.4B: Distributed RailRadar sliding-window rate limit blocks boundary bursts, clock skew, and invalid rate config", async () => {
  const { UpstashRestQuotaStoreBackend, buildQuotaStorageKeys } = require("@/lib/quota-upstash");
  const {
    QuotaStoreFailureError,
    resolveProviderAccountingPolicy,
    reserveAuthoritativeProviderQuota,
  } = require("@/lib/quota-store");
  const { getServerDeploymentPolicy } = require("@/lib/policy");

  // 1. Conservative default short-window limit respects RailRadar 10 req/min Hobby cap (5 req / 60s)
  const defaultPolicy = resolveProviderAccountingPolicy("railradar", Date.UTC(2026, 10, 30));
  assert.deepEqual(defaultPolicy.shortWindow, { maxRequests: 5, windowMs: 60_000 });
  assert.equal(defaultPolicy.hasInvalidPeriodConfig, false);

  // 2. Sliding-window ZSET anchored on authoritative server clock stops boundary bursts across instances
  let serverNowMs = Date.UTC(2026, 10, 30, 12, 0, 10); // t = 10s
  const harness = createInMemoryUpstashRestHarness({ serverNowFn: () => serverNowMs });
  const backend = new UpstashRestQuotaStoreBackend({
    restUrl: "https://sliding-test.upstash.io",
    restToken: "tok_sliding_test",
    fetchFn: harness.fetchFn,
    implementationStage: "deployed-store-verified",
  });

  const period = {
    periodId: "railradar-sliding-p1",
    startsAtMs: 0,
    endsAtMs: Number.MAX_SAFE_INTEGER,
    limit: 30,
    requireInitialized: true,
  };
  await backend.initializeAccountingPeriod({
    provider: "railradar",
    accountScope: "railradar:sliding-acct",
    period,
    initialCount: 0,
    nowMs: serverNowMs,
  });

  const shortWindow = { maxRequests: 5, windowMs: 60_000 };
  // 3 requests at t=10s
  for (let i = 0; i < 3; i += 1) {
    const res = await backend.reserveUpstreamDispatch({
      provider: "railradar",
      accountScope: "railradar:sliding-acct",
      units: 1,
      period,
      shortWindow,
      nowMs: serverNowMs,
    });
    assert.equal(res.allowed, true);
  }
  // Advance to t=59s (near fixed-window edge): reserve remaining 2
  serverNowMs += 49_000;
  for (let i = 0; i < 2; i += 1) {
    const res = await backend.reserveUpstreamDispatch({
      provider: "railradar",
      accountScope: "railradar:sliding-acct",
      units: 1,
      period,
      shortWindow,
      nowMs: serverNowMs,
    });
    assert.equal(res.allowed, true);
  }
  // Advance to t=61s (would reset a naive 60s fixed window and burst 10 reqs!) + pass skewed client clock (+120s)
  serverNowMs += 2_000;
  const skewedInstanceNowMs = serverNowMs + 120_000;
  const deniedBurst = await backend.reserveUpstreamDispatch({
    provider: "railradar",
    accountScope: "railradar:sliding-acct",
    units: 1,
    period,
    shortWindow,
    nowMs: skewedInstanceNowMs,
  });
  assert.equal(deniedBurst.allowed, false);
  assert.equal(deniedBurst.reason, "short-window-exceeded");
  // Oldest 3 entries from t=10s expire after t=70s -> advancing to t=71s opens strictly 3 slots while t=59s 2 stay active
  serverNowMs += 10_000;
  for (let i = 0; i < 3; i += 1) {
    const allowedAfterPartialSlide = await backend.reserveUpstreamDispatch({
      provider: "railradar",
      accountScope: "railradar:sliding-acct",
      units: 1,
      period,
      shortWindow,
      nowMs: serverNowMs,
    });
    assert.equal(allowedAfterPartialSlide.allowed, true);
  }
  const fourthRejected = await backend.reserveUpstreamDispatch({
    provider: "railradar",
    accountScope: "railradar:sliding-acct",
    units: 1,
    period,
    shortWindow,
    nowMs: serverNowMs,
  });
  assert.equal(fourthRejected.allowed, false);
  assert.equal(fourthRejected.reason, "short-window-exceeded");

  // 3. Corrupted shortWindow key fails closed without burning period quota
  const keys = buildQuotaStorageKeys({
    provider: "railradar",
    accountScope: "railradar:sliding-acct",
    periodId: period.periodId,
  });
  harness.injectCorruptedValue(keys.shortWindowKey, "corrupted-string-instead-of-zset");
  await assert.rejects(
    () =>
      backend.reserveUpstreamDispatch({
        provider: "railradar",
        accountScope: "railradar:sliding-acct",
        units: 1,
        period,
        shortWindow,
        nowMs: serverNowMs,
      }),
    (err) => err instanceof QuotaStoreFailureError && err.code === "QUOTA_STORE_CORRUPTED"
  );

  // 4. Configurable rate-limit overrides validate strictly and fail closed when malformed
  const prevEnv = {
    max: process.env.RAILRADAR_RATE_LIMIT_MAX_REQUESTS,
    win: process.env.RAILRADAR_RATE_LIMIT_WINDOW_MS,
    mode: process.env.APP_DEPLOYMENT_MODE,
    live: process.env.RAILRADAR_LIVE_ENABLED,
    rights: process.env.RAILRADAR_USAGE_RIGHTS_APPROVED,
    acct: process.env.RAILRADAR_ACCOUNT_ID,
    url: process.env.UPSTASH_REDIS_REST_URL,
    tok: process.env.UPSTASH_REDIS_REST_TOKEN,
    ver: process.env.QUOTA_STORE_DEPLOYED_VERIFIED,
  };
  try {
    process.env.APP_DEPLOYMENT_MODE = "restricted-production";
    process.env.RAILRADAR_LIVE_ENABLED = "1";
    process.env.RAILRADAR_USAGE_RIGHTS_APPROVED = "1";
    process.env.RAILRADAR_ACCOUNT_ID = "free-hobby-primary";
    process.env.UPSTASH_REDIS_REST_URL = "https://safe-db.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "tok_test";
    process.env.QUOTA_STORE_DEPLOYED_VERIFIED = "1";

    for (const badMax of ["0", "-2", "1.5", "abc", "5000"]) {
      process.env.RAILRADAR_RATE_LIMIT_MAX_REQUESTS = badMax;
      process.env.RAILRADAR_RATE_LIMIT_WINDOW_MS = "60000";
      const badPolicy = getServerDeploymentPolicy({ hasRailRadarKeyOverride: true });
      assert.equal(badPolicy.hasInvalidConfig, true);
      assert.equal(badPolicy.liveTracking.enabled, false);
      assert.equal(badPolicy.liveTracking.reason, "invalid-configuration");

      const blockedDispatch = await reserveAuthoritativeProviderQuota({
        backend,
        provider: "railradar",
        nowMs: serverNowMs,
      });
      assert.equal(blockedDispatch?.allowed, false);
      assert.equal(blockedDispatch?.reason, "store-unavailable");
    }

    process.env.RAILRADAR_RATE_LIMIT_MAX_REQUESTS = "5";
    process.env.RAILRADAR_RATE_LIMIT_WINDOW_MS = "500"; // < 1000 ms minimum
    const badWinPolicy = getServerDeploymentPolicy({ hasRailRadarKeyOverride: true });
    assert.equal(badWinPolicy.liveTracking.enabled, false);
    assert.equal(badWinPolicy.liveTracking.reason, "invalid-configuration");
  } finally {
    const restore = (k, v) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    };
    restore("RAILRADAR_RATE_LIMIT_MAX_REQUESTS", prevEnv.max);
    restore("RAILRADAR_RATE_LIMIT_WINDOW_MS", prevEnv.win);
    restore("APP_DEPLOYMENT_MODE", prevEnv.mode);
    restore("RAILRADAR_LIVE_ENABLED", prevEnv.live);
    restore("RAILRADAR_USAGE_RIGHTS_APPROVED", prevEnv.rights);
    restore("RAILRADAR_ACCOUNT_ID", prevEnv.acct);
    restore("UPSTASH_REDIS_REST_URL", prevEnv.url);
    restore("UPSTASH_REDIS_REST_TOKEN", prevEnv.tok);
    restore("QUOTA_STORE_DEPLOYED_VERIFIED", prevEnv.ver);
  }
});

test("Step 20.4B: Quota runtime verify diagnostic route is disabled by default, token-gated, isolated, and self-cleaning", async () => {
  const { handleQuotaRuntimeVerifyPost } = require("@/lib/quota-verify");
  const { UpstashRestQuotaStoreBackend, buildQuotaStorageKeys } = require("@/lib/quota-upstash");
  const { QuotaStoreFailureError } = require("@/lib/quota-store");

  const prevEnabled = process.env.UPSTASH_RUNTIME_VERIFY_ENABLED;
  const prevToken = process.env.UPSTASH_RUNTIME_VERIFY_TOKEN;
  try {
    delete process.env.UPSTASH_RUNTIME_VERIFY_ENABLED;
    delete process.env.UPSTASH_RUNTIME_VERIFY_TOKEN;

    // 1. Disabled by default -> 404
    const resDisabled = await handleQuotaRuntimeVerifyPost(
      new NextRequest("https://example.invalid/api/internal/quota-verify", { method: "POST" })
    );
    assert.equal(resDisabled.status, 404);

    // 2. Enabled without valid >=24-char secret token -> 403
    process.env.UPSTASH_RUNTIME_VERIFY_ENABLED = "1";
    process.env.UPSTASH_RUNTIME_VERIFY_TOKEN = "very_secure_runtime_verify_secret_token_32chars";
    const resBadToken = await handleQuotaRuntimeVerifyPost(
      new NextRequest("https://example.invalid/api/internal/quota-verify", {
        method: "POST",
        headers: { "x-quota-verify-token": "wrong-token" },
      })
    );
    assert.equal(resBadToken.status, 403);

    // 3. Valid token executes isolated reserve+exhaust+cleanup cleanly and never exposes secrets or alters real keys
    const harness = createInMemoryUpstashRestHarness();
    const realKeys = buildQuotaStorageKeys({
      provider: "railradar",
      accountScope: "railradar:free-hobby-primary",
      periodId: "railradar-cycle-until-2026-12-25",
    });
    harness.injectCorruptedValue(realKeys.periodCounterKey, "9");

    const resOk = await handleQuotaRuntimeVerifyPost(
      new NextRequest("https://example.invalid/api/internal/quota-verify", {
        method: "POST",
        headers: { Authorization: "Bearer very_secure_runtime_verify_secret_token_32chars" },
      }),
      {
        fetchFn: harness.fetchFn,
        restUrlOverride: "https://runtime-verify.upstash.io",
        restTokenOverride: "upstash_secret_not_leaked",
      }
    );
    assert.equal(resOk.status, 200);
    const bodyText = await resOk.text();
    assert.ok(!bodyText.includes("upstash_secret_not_leaked"));
    assert.ok(!bodyText.includes("runtime-verify.upstash.io"));
    assert.ok(!bodyText.includes("free-hobby-primary"));
    const body = JSON.parse(bodyText);
    assert.equal(body.runtimeVerified, true);
    assert.equal(body.checks.initializePeriod, "pass");
    assert.equal(body.checks.firstReserve, "pass");
    assert.equal(body.checks.secondReserve, "pass");
    assert.equal(body.checks.exhaustionReject, "pass");
    assert.ok(body.checks.cleanupDeletedKeys >= 4);

    // Confirm real accounting key remained untouched & delete guard rejects real keys
    const realCheckBackend = new UpstashRestQuotaStoreBackend({
      restUrl: "https://runtime-verify.upstash.io",
      restToken: "tok",
      fetchFn: harness.fetchFn,
    });
    await assert.rejects(
      () => realCheckBackend.deleteSyntheticVerificationKeys([realKeys.periodCounterKey]),
      (err) => err instanceof QuotaStoreFailureError && err.code === "QUOTA_STORE_UNCONFIGURED"
    );
  } finally {
    if (prevEnabled === undefined) delete process.env.UPSTASH_RUNTIME_VERIFY_ENABLED;
    else process.env.UPSTASH_RUNTIME_VERIFY_ENABLED = prevEnabled;
    if (prevToken === undefined) delete process.env.UPSTASH_RUNTIME_VERIFY_TOKEN;
    else process.env.UPSTASH_RUNTIME_VERIFY_TOKEN = prevToken;
  }
});

test("Step 20.4B: Production live RailRadar + MapTiler CSP + OpenWeather official logo assets and live-mode polling/enrichment guards", () => {
  const { buildSecurityHeaders } = require("@/lib/security/headers");
  const { getServerDeploymentPolicy } = require("@/lib/policy");
  const { getJourneyPollingConfig } = require("@/lib/railradar/polling");

  const prevEnv = { ...process.env };
  try {
    process.env.NODE_ENV = "production";
    process.env.APP_DEPLOYMENT_MODE = "restricted-production";
    delete process.env.PORTFOLIO_MODE_ENABLED;
    process.env.NEXT_PUBLIC_APP_URL = "https://rail-gaadi-silk.vercel.app";
    process.env.UPSTASH_REDIS_REST_URL = "https://safe-db.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "tok_test";
    process.env.QUOTA_STORE_DEPLOYED_VERIFIED = "1";
    process.env.RAILRADAR_ACCOUNT_ID = "free-hobby-primary";
    process.env.RAILRADAR_API_KEY = "rr_test";
    process.env.RAILRADAR_PERIOD_ID = "railradar-cycle-until-2026-12-25";
    process.env.RAILRADAR_PERIOD_LIMIT = "30";
    process.env.RAILRADAR_LIVE_ENABLED = "1";
    process.env.RAILRADAR_USAGE_RIGHTS_APPROVED = "1";
    process.env.NEXT_PUBLIC_RAILRADAR_AUTO_POLLING = "false";
    process.env.NEXT_PUBLIC_MAPTILER_KEY = "pk_mock_origin_restricted";
    process.env.MAPTILER_ENABLED = "1";
    process.env.MAPTILER_PRODUCTION_KEY_READY = "1";
    process.env.WEATHER_ENABLED = "0";
    process.env.ELEVATION_ENABLED = "0";
    process.env.DISCOVERY_ENABLED = "0";

    const policy = getServerDeploymentPolicy({ hasRailRadarKeyOverride: true });
    assert.equal(policy.mode, "restricted-production");
    assert.equal(policy.liveTracking.enabled, true);
    assert.equal(policy.mapTiles.enabled, true);
    assert.equal(policy.weather.enabled, false);
    assert.equal(policy.elevation.enabled, false);
    assert.equal(policy.discovery.enabled, false);
    assert.equal(policy.trustedProxyMode, "none");

    const polling = getJourneyPollingConfig();
    assert.equal(polling.enabled, false);
    assert.equal(polling.intervalMs, null);

    const headers = buildSecurityHeaders({ nonce: "testnonce==" });
    const csp = headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    assert.ok(csp.includes("connect-src 'self' https://api.maptiler.com"));
    assert.ok(csp.includes("img-src 'self' data: blob: https://api.maptiler.com"));
    assert.ok(csp.includes("font-src 'self' https://api.maptiler.com"));
    assert.ok(csp.includes("worker-src 'self' blob:"));
    assert.ok(!csp.includes("*"));
    assert.ok(!csp.includes("unsafe-eval"));

    // Official OpenWeather unmodified screen PNG logos present on disk & attribution references them
    assert.ok(fs.existsSync(path.join(projectRoot, "public/brand/openweather-master-rgb.png")));
    assert.ok(fs.existsSync(path.join(projectRoot, "public/brand/openweather-negative-rgb.png")));
    const attribSource = fs.readFileSync(
      path.join(srcRoot, "components/journey/weather-condition-icon.tsx"),
      "utf8"
    );
    assert.ok(attribSource.includes("/brand/openweather-master-rgb.png"));
    assert.ok(attribSource.includes("/brand/openweather-negative-rgb.png"));
    assert.ok(attribSource.includes("Weather data provided by"));
    assert.ok(attribSource.includes("https://openweathermap.org/"));

    const mapSource = fs.readFileSync(
      path.join(srcRoot, "components/journey/journey-map.tsx"),
      "utf8"
    );
    assert.ok(mapSource.includes("https://api.maptiler.com/resources/logo.svg"));
    assert.ok(mapSource.includes("https://www.maptiler.com"));
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in prevEnv)) delete process.env[k];
    }
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v !== undefined) process.env[k] = v;
    }
  }
});

test("Step 20.5: Shared Upstash journey context bridges independent serverless instances without extra RailRadar calls or quota side effects", async () => {
  const { UpstashRestQuotaStoreBackend, buildQuotaStorageKeys, buildSharedJourneyContextKeys } = require("@/lib/quota-upstash");
  const { createQuotaState } = require("@/lib/railradar/quota");
  const { getTrainLiveStatus } = require("@/lib/railradar/client");
  const { handleTrainWeatherGet } = require("@/lib/weather/handler");
  const { handleTrainElevationGet } = require("@/lib/elevation/handler");
  const { handleTrainDiscoveryGet } = require("@/lib/discovery/handler");
  const { getServerDeploymentPolicy } = require("@/lib/policy");

  let clockMs = Date.UTC(2026, 10, 30, 6, 0, 0);
  const harness = createInMemoryUpstashRestHarness({ serverNowFn: () => clockMs });
  const backend = new UpstashRestQuotaStoreBackend({
    restUrl: "https://ctx-test.upstash.io",
    restToken: "tok_ctx_test",
    fetchFn: harness.fetchFn,
    implementationStage: "deployed-store-verified",
  });

  const railPeriod = {
    periodId: "railradar-cycle-until-2026-12-25",
    startsAtMs: 0,
    endsAtMs: Number.MAX_SAFE_INTEGER,
    limit: 30,
    requireInitialized: true,
  };
  await backend.initializeAccountingPeriod({
    provider: "railradar",
    accountScope: "railradar:free-hobby-primary",
    period: railPeriod,
    initialCount: 9,
    nowMs: clockMs,
  });

  const weatherPeriod = {
    periodId: "openweather-cycle-2026-11",
    startsAtMs: Date.UTC(2026, 10, 1),
    endsAtMs: Date.UTC(2026, 11, 1),
    limit: 1000,
    requireInitialized: true,
  };
  await backend.initializeAccountingPeriod({
    provider: "openweather",
    accountScope: "openweather:ow-acct",
    period: weatherPeriod,
    initialCount: 4,
    nowMs: clockMs,
  });

  const instanceA = createQuotaState({ devBudgetLimit: null, sharedBackend: backend });
  const instanceB = createQuotaState({ devBudgetLimit: null, sharedBackend: backend });

  let railRadarFetches = 0;
  const mockRailPayload = buildSampleLiveEnvelope({
    trainNumber: "12951",
    startDate: "2026-11-30",
    status: "running",
    delayMinutes: 8,
    isLive: true,
    trackingMode: "real-time",
    lastUpdatedAt: new Date(clockMs - 30_000).toISOString(),
    currentLocation: {
      stationCode: "BRC",
      stationName: "Vadodara Jn",
      sequence: 2,
      status: "at-station",
      isHalt: true,
      distanceFromOriginKm: 392,
      speedKmh: 0,
      delayMinutes: 8,
      coordinates: { lat: 22.3107, lng: 73.1812 },
    },
    previousHalt: {
      stationCode: "MMCT",
      stationName: "Mumbai Central",
      sequence: 1,
      distance: 0,
    },
    nextHalt: {
      stationCode: "KOTA",
      stationName: "Kota Jn",
      sequence: 3,
      distance: 920,
    },
    route: [
      {
        sequence: 1,
        stationCode: "MMCT",
        stationName: "Mumbai Central",
        isHalt: true,
        status: "departed",
        scheduledDeparture: new Date(clockMs - 4 * 3600_000).toISOString(),
        actualDeparture: new Date(clockMs - 4 * 3600_000).toISOString(),
        provenance: "observed",
        distance: 0,
        lat: 18.9696,
        lng: 72.8193,
      },
      {
        sequence: 2,
        stationCode: "BRC",
        stationName: "Vadodara Jn",
        isHalt: true,
        status: "at-station",
        scheduledArrival: new Date(clockMs + 15 * 60_000).toISOString(),
        actualArrival: new Date(clockMs + 23 * 60_000).toISOString(),
        provenance: "observed",
        delayArrival: 8,
        distance: 392,
        lat: 22.3107,
        lng: 73.1812,
      },
      {
        sequence: 3,
        stationCode: "KOTA",
        stationName: "Kota Jn",
        isHalt: true,
        status: "upcoming",
        scheduledArrival: new Date(clockMs + 2 * 3600_000).toISOString(),
        estimatedArrival: new Date(clockMs + 2 * 3600_000 + 8 * 60_000).toISOString(),
        provenance: "predicted",
        delayArrival: 8,
        distance: 920,
        lat: 25.2232,
        lng: 75.8797,
      },
      {
        sequence: 4,
        stationCode: "NDLS",
        stationName: "New Delhi",
        isHalt: true,
        status: "upcoming",
        scheduledArrival: new Date(clockMs + 4 * 3600_000).toISOString(),
        estimatedArrival: new Date(clockMs + 4 * 3600_000 + 8 * 60_000).toISOString(),
        provenance: "predicted",
        delayArrival: 8,
        distance: 1386,
        lat: 28.6429,
        lng: 77.2191,
      },
    ],
    geometry: {
      trainNumber: "12951",
      geojson: {
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: [
            [72.8193, 18.9696],
            [73.1812, 22.3107],
            [75.8797, 25.2232],
            [77.2191, 28.6429],
          ],
        },
      },
    },
  });

  let openWeatherFetches = 0;
  const mockWeatherFetch = async (urlRaw) => {
    openWeatherFetches += 1;
    const u = new URL(urlRaw);
    const lat = Number(u.searchParams.get("lat"));
    const lng = Number(u.searchParams.get("lon"));
    if (u.pathname.endsWith("/weather")) {
      return new Response(
        JSON.stringify({
          coord: { lat, lon: lng },
          name: "Vadodara Weather Station",
          dt: Math.floor(clockMs / 1000),
          main: { temp: 27, feels_like: 28, humidity: 55, pressure: 1012 },
          wind: { speed: 3.1, deg: 180 },
          clouds: { all: 10 },
          visibility: 9000,
          weather: [{ id: 800, main: "Clear", description: "clear sky", icon: "01d" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        city: { name: "Route Station", coord: { lat, lon: lng } },
        list: [
          {
            dt: Math.floor((clockMs + 30 * 60_000) / 1000),
            main: { temp: 26, feels_like: 26, humidity: 50, pressure: 1013 },
            wind: { speed: 2.5, deg: 160 },
            clouds: { all: 5 },
            pop: 0,
            weather: [{ id: 800, main: "Clear", description: "clear sky", icon: "01d" }],
          },
          {
            dt: Math.floor((clockMs + 2 * 3600_000) / 1000),
            main: { temp: 23, feels_like: 23, humidity: 48, pressure: 1014 },
            wind: { speed: 2.0, deg: 150 },
            clouds: { all: 0 },
            pop: 0,
            weather: [{ id: 800, main: "Clear", description: "clear sky", icon: "01d" }],
          },
          {
            dt: Math.floor((clockMs + 4 * 3600_000) / 1000),
            main: { temp: 19, feels_like: 19, humidity: 60, pressure: 1015 },
            wind: { speed: 1.8, deg: 140 },
            clouds: { all: 15 },
            pop: 0,
            weather: [{ id: 801, main: "Clouds", description: "few clouds", icon: "02d" }],
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const prevEnv = { ...process.env };
  try {
    process.env.RAILRADAR_ACCOUNT_ID = "free-hobby-primary";
    process.env.RAILRADAR_PERIOD_ID = railPeriod.periodId;
    process.env.RAILRADAR_PERIOD_LIMIT = String(railPeriod.limit);
    delete process.env.RAILRADAR_PERIOD_START_ISO;
    delete process.env.RAILRADAR_PERIOD_END_ISO;
    process.env.OPENWEATHER_ACCOUNT_ID = "ow-acct";
    process.env.OPENWEATHER_PERIOD_ID = weatherPeriod.periodId;
    process.env.OPENWEATHER_PERIOD_START_ISO = new Date(weatherPeriod.startsAtMs).toISOString();
    process.env.OPENWEATHER_PERIOD_END_ISO = new Date(weatherPeriod.endsAtMs).toISOString();
    process.env.OPENWEATHER_PERIOD_LIMIT = String(weatherPeriod.limit);

    // 1. Instance A fetches live journey once and persists shared context before returning
    const loadedA = await getTrainLiveStatus(
      { number: "12951", date: "2026-11-30", clientKey: "test-ssr" },
      {
        apiKey: "rr-secret",
        quotaState: instanceA,
        quotaStoreBackend: backend,
        now: () => clockMs,
        fetchFn: async () => {
          railRadarFetches += 1;
          return new Response(JSON.stringify(mockRailPayload), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      }
    );
    assert.equal(loadedA.trainNumber, "12951");
    assert.equal(railRadarFetches, 1);

    const railQuotaKeys = buildQuotaStorageKeys({
      provider: "railradar",
      accountScope: "railradar:free-hobby-primary",
      periodId: railPeriod.periodId,
    });
    const ctxKeys = buildSharedJourneyContextKeys("12951", "2026-11-30");
    assert.ok(ctxKeys.liveKey.startsWith("railgaadi:ctx:v1:live:"));
    assert.ok(ctxKeys.staticKey.startsWith("railgaadi:ctx:v1:static:"));

    // 2. Independent Instance B (empty local cache) handles Weather with ZERO additional RailRadar calls!
    const weatherResB = await handleTrainWeatherGet(
      new NextRequest("https://example.invalid/api/trains/12951/weather?date=2026-11-30"),
      "12951",
      {
        apiKey: "ow-secret",
        railRadarQuotaState: instanceB,
        quotaStoreBackend: backend,
        now: () => clockMs + 5_000,
        fetchFn: mockWeatherFetch,
      }
    );
    assert.equal(weatherResB.status, 200);
    const weatherBodyB = await weatherResB.json();
    assert.equal(weatherBodyB.trainNumber, "12951");
    assert.equal(weatherBodyB.positionContext.kind, "provider-reported");
    assert.ok(weatherBodyB.currentWeather);
    assert.equal(railRadarFetches, 1);
    assert.ok(openWeatherFetches >= 1);

    // Confirm RailRadar counter stayed at 10 (9 + 1 live fetch) and was NOT touched by Instance B reads
    const countAfterBRes = await harness.fetchFn("https://ctx-test.upstash.io", {
      method: "POST",
      body: JSON.stringify(["GET", railQuotaKeys.periodCounterKey]),
    });
    assert.equal((await countAfterBRes.json()).result, "10");

    // 3. Also verify Elevation & Discovery handlers resolve Instance B shared context cleanly (and stay disabled in restricted prod by default)
    const prodPolicyDefaults = getServerDeploymentPolicy();
    if (process.env.NODE_ENV === "production") {
      assert.equal(prodPolicyDefaults.elevation.enabled, false);
      assert.equal(prodPolicyDefaults.discovery.enabled, false);
    }
    const emptyGeoRes = await handleTrainDiscoveryGet(
      new NextRequest("https://example.invalid/api/trains/12951/discovery?date=2026-11-30&section=0"),
      "12951",
      {
        railRadarQuotaState: createQuotaState({ devBudgetLimit: null, sharedBackend: backend }),
        quotaStoreBackend: backend,
        allowNonCommercialLocal: true,
        now: () => clockMs + 6_000,
        fetchFn: async () =>
          new Response(JSON.stringify({ elements: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      }
    );
    assert.equal(emptyGeoRes.status, 200);
    const emptyElevRes = await handleTrainElevationGet(
      new NextRequest("https://example.invalid/api/trains/12951/elevation?date=2026-11-30"),
      "12951",
      {
        apiKey: "ot-secret",
        railRadarQuotaState: createQuotaState({ devBudgetLimit: null, sharedBackend: backend }),
        quotaStoreBackend: backend,
        allowNonCommercialLocal: true,
        now: () => clockMs + 6_000,
        fetchFn: async () =>
          new Response(new Uint8Array([0]), { status: 400 }),
      }
    );
    // Reaches OpenTopography client (not 409 context missing!), rejecting mock empty raster with 502
    assert.notEqual(emptyElevRes.status, 409);
    assert.equal(railRadarFetches, 1);

    // 4. Advance clock past live TTL (120s) while keeping static TTL (60m): expired live does NOT fabricate live position
    clockMs += 130_000;
    const instanceC = createQuotaState({ devBudgetLimit: null, sharedBackend: backend });
    const weatherStaticRes = await handleTrainWeatherGet(
      new NextRequest("https://example.invalid/api/trains/12951/weather?date=2026-11-30"),
      "12951",
      {
        apiKey: "ow-secret",
        railRadarQuotaState: instanceC,
        quotaStoreBackend: backend,
        now: () => clockMs,
        fetchFn: mockWeatherFetch,
      }
    );
    assert.equal(weatherStaticRes.status, 200);
    const weatherStaticBody = await weatherStaticRes.json();
    assert.equal(weatherStaticBody.positionContext.kind, "unavailable");
    assert.equal(weatherStaticBody.currentWeather, null);
    assert.ok(weatherStaticBody.upcomingStations.length >= 1);

    // 5. Corrupted/tampered stored context -> fails safely 409 without touching upstream
    const instanceD = createQuotaState({ devBudgetLimit: null, sharedBackend: backend });
    harness.injectCorruptedValue(ctxKeys.liveKey, "{not-valid-json");
    harness.injectCorruptedValue(ctxKeys.staticKey, JSON.stringify({ schemaVersion: 1, staticContext: { trainNumber: "99999", departureDate: "2026-11-30", stops: [] }, expiresAtMs: clockMs + 60_000 }));
    const corruptRes = await handleTrainWeatherGet(
      new NextRequest("https://example.invalid/api/trains/12951/weather?date=2026-11-30"),
      "12951",
      {
        apiKey: "ow-secret",
        railRadarQuotaState: instanceD,
        quotaStoreBackend: backend,
        now: () => clockMs,
        fetchFn: mockWeatherFetch,
      }
    );
    assert.equal(corruptRes.status, 409);
    assert.equal((await corruptRes.json()).error.code, "JOURNEY_EXPIRED");

    // 6. Invalid train number / date / non-existent station query rejected safely (400), client coords ignored
    const badTrainRes = await handleTrainWeatherGet(
      new NextRequest("https://example.invalid/api/trains/bad!/weather?date=2026-11-30"),
      "bad!",
      { apiKey: "ow-secret", railRadarQuotaState: instanceB, quotaStoreBackend: backend, fetchFn: mockWeatherFetch }
    );
    assert.equal(badTrainRes.status, 400);
    const badDateRes = await handleTrainWeatherGet(
      new NextRequest("https://example.invalid/api/trains/12951/weather?date=2026-13-45"),
      "12951",
      { apiKey: "ow-secret", railRadarQuotaState: instanceB, quotaStoreBackend: backend, fetchFn: mockWeatherFetch }
    );
    assert.equal(badDateRes.status, 400);

    // 7. Full context expiration (>60m) fails safely 409; Redis read outage fails safely 503 without leaking credentials
    clockMs += 60 * 60 * 1000;
    const expiredRes = await handleTrainWeatherGet(
      new NextRequest("https://example.invalid/api/trains/12951/weather?date=2026-11-30"),
      "12951",
      {
        apiKey: "ow-secret",
        railRadarQuotaState: createQuotaState({ devBudgetLimit: null, sharedBackend: backend }),
        quotaStoreBackend: backend,
        now: () => clockMs,
        fetchFn: mockWeatherFetch,
      }
    );
    assert.equal(expiredRes.status, 409);

    const outageBackend = new UpstashRestQuotaStoreBackend({
      restUrl: "https://outage-secret.upstash.io",
      restToken: "super_secret_token_never_leaked",
      fetchFn: async () => new Response("{}", { status: 503 }),
      implementationStage: "deployed-store-verified",
    });
    const outageRes = await handleTrainWeatherGet(
      new NextRequest("https://example.invalid/api/trains/12951/weather?date=2026-11-30"),
      "12951",
      {
        apiKey: "ow-secret",
        railRadarQuotaState: createQuotaState({ devBudgetLimit: null, sharedBackend: outageBackend }),
        quotaStoreBackend: outageBackend,
        now: () => clockMs,
        fetchFn: mockWeatherFetch,
      }
    );
    assert.equal(outageRes.status, 503);
    const outageText = await outageRes.text();
    assert.ok(!outageText.includes("outage-secret.upstash.io"));
    assert.ok(!outageText.includes("super_secret_token_never_leaked"));

    // 8. Redis write failure during SSR does NOT crash live journey load; quota counters stay untouched
    const writeFailBackend = {
      isDurable: true,
      kind: "external-atomic",
      consumeRateLimit: backend.consumeRateLimit.bind(backend),
      incrementUpstreamBudget: backend.incrementUpstreamBudget.bind(backend),
      getCooldownUntil: backend.getCooldownUntil.bind(backend),
      setCooldownUntil: backend.setCooldownUntil.bind(backend),
      reserveUpstreamDispatch: backend.reserveUpstreamDispatch.bind(backend),
      writeSharedJourneyContext: async () => {
        throw new Error("Simulated context write timeout");
      },
    };
    const instanceWriteFail = createQuotaState({ devBudgetLimit: null, sharedBackend: writeFailBackend });
    const stillOkJourney = await getTrainLiveStatus(
      { number: "12951", date: "2026-11-30", clientKey: "test-ssr" },
      {
        apiKey: "rr-secret",
        quotaState: instanceWriteFail,
        quotaStoreBackend: writeFailBackend,
        now: () => clockMs,
        fetchFn: async () => {
          railRadarFetches += 1;
          return new Response(JSON.stringify(mockRailPayload), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      }
    );
    assert.equal(stillOkJourney.trainNumber, "12951");
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in prevEnv)) delete process.env[k];
    }
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v !== undefined) process.env[k] = v;
    }
  }
});

test("Step 20.6: OpenTopography private non-commercial terrain activation, portfolio isolation, quota bounds, and COP90 attribution", async () => {
  const { getServerDeploymentPolicy } = require("@/lib/policy");
  const { resolveProviderAccountingPolicy } = require("@/lib/quota-store");
  const { UpstashRestQuotaStoreBackend, buildQuotaStorageKeys } = require("@/lib/quota-upstash");
  const { createQuotaState } = require("@/lib/railradar/quota");
  const { persistSharedEnrichmentJourneyContext } = require("@/lib/railradar/context");
  const { handleTrainElevationGet } = require("@/lib/elevation/handler");
  const { createElevationQuotaState } = require("@/lib/elevation/quota");
  const { OPENTOPOGRAPHY_ATTRIBUTION } = require("@/lib/elevation/profile");

  const prevEnv = { ...process.env };
  try {
    // 1. Default conservative accounting cap stays <= 50/24h and >50 without commercial approval fails closed
    delete process.env.OPENTOPOGRAPHY_COMMERCIAL_APPROVED;
    delete process.env.OPENTOPOGRAPHY_PERIOD_LIMIT;
    const defaultOtPolicy = resolveProviderAccountingPolicy("opentopography", Date.UTC(2026, 10, 30));
    assert.equal(defaultOtPolicy.period.limit, 30);
    assert.deepEqual(defaultOtPolicy.shortWindow, { maxRequests: 12, windowMs: 60_000 });
    assert.equal(defaultOtPolicy.hasInvalidPeriodConfig, false);

    process.env.OPENTOPOGRAPHY_PERIOD_LIMIT = "51";
    const overFreeLimit = resolveProviderAccountingPolicy("opentopography", Date.UTC(2026, 10, 30));
    assert.equal(overFreeLimit.hasInvalidPeriodConfig, true);
    delete process.env.OPENTOPOGRAPHY_PERIOD_LIMIT;

    // 2. Disabled by default in restricted-production without approval flags
    process.env.NODE_ENV = "production";
    process.env.APP_DEPLOYMENT_MODE = "restricted-production";
    delete process.env.PORTFOLIO_MODE_ENABLED;
    process.env.UPSTASH_REDIS_REST_URL = "https://safe-db.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "tok_test";
    process.env.QUOTA_STORE_DEPLOYED_VERIFIED = "1";
    process.env.OPENTOPOGRAPHY_ACCOUNT_ID = "ot-personal-primary";
    process.env.OPENTOPOGRAPHY_API_KEY = "ot_test_key";
    process.env.ELEVATION_ENABLED = "1";
    process.env.OPENTOPOGRAPHY_COMMERCIAL_APPROVED = "0";
    delete process.env.OPENTOPOGRAPHY_PRIVATE_PERSONAL_USE_APPROVED;
    delete process.env.DEPLOYMENT_OWNER_ONLY_ACCESS_ATTESTED;

    let pol = getServerDeploymentPolicy();
    assert.equal(pol.elevation.enabled, false);
    assert.equal(pol.elevation.reason, "missing-commercial-approval");

    const dense = buildDemoJourneyFixture("dense", "12951", "2026-11-24");
    const liveCompactJourney = {
      ...dense,
      isDemo: false,
      departureDate: "2026-11-30",
      routeGeometry: {
        ...dense.routeGeometry,
        scheduledRoute: buildCompactElevationGeometry(),
        hasValidTrackGeometry: true,
        hasSchematicFallback: false,
      },
    };

    // Untrusted request headers (even forged vercel/auth headers) NEVER authorize private-use elevation
    const unapprovedRes = await handleTrainElevationGet(
      new NextRequest("https://example.invalid/api/trains/12951/elevation?date=2026-11-30", {
        headers: {
          "x-vercel-id": "iad1::spoofed",
          authorization: "Bearer spoofed",
          cookie: "_vercel_jwt=spoofed",
        },
      }),
      "12951",
      {
        quotaState: createElevationQuotaState({ devBudgetLimit: null }),
        fetchFn: async () => new Response("", { status: 500 }),
      }
    );
    assert.equal(unapprovedRes.status, 403);
    assert.equal((await unapprovedRes.json()).error.code, "COMMERCIAL_DISABLED");

    // 3. Private personal use WITHOUT explicit owner-only access attestation fails closed (403)
    process.env.OPENTOPOGRAPHY_PRIVATE_PERSONAL_USE_APPROVED = "1";
    pol = getServerDeploymentPolicy();
    assert.equal(pol.elevation.enabled, false);
    assert.equal(pol.elevation.reason, "missing-commercial-approval");
    assert.ok(pol.elevation.message.includes("DEPLOYMENT_OWNER_ONLY_ACCESS_ATTESTED"));

    // 4. Malformed flag values fail closed
    process.env.DEPLOYMENT_OWNER_ONLY_ACCESS_ATTESTED = "yes";
    pol = getServerDeploymentPolicy();
    assert.equal(pol.elevation.enabled, false);
    assert.equal(pol.elevation.reason, "invalid-configuration");

    // 5. Portfolio deployments NEVER allow live OpenTopography services even with both flags set
    process.env.APP_DEPLOYMENT_MODE = "portfolio";
    process.env.DEPLOYMENT_OWNER_ONLY_ACCESS_ATTESTED = "1";
    pol = getServerDeploymentPolicy();
    assert.equal(pol.elevation.enabled, false);
    assert.equal(pol.elevation.reason, "disabled-by-policy");
    const portfolioRes = await handleTrainElevationGet(
      new NextRequest("https://example.invalid/api/trains/12951/elevation?date=2026-11-30"),
      "12951",
      {
        quotaState: createElevationQuotaState({ devBudgetLimit: null }),
        fetchFn: async () => new Response("", { status: 500 }),
      }
    );
    assert.equal(portfolioRes.status, 503);
    assert.equal((await portfolioRes.json()).error.code, "FEATURE_DISABLED");

    // 6. Full restricted-production + private personal use + attestation succeeds with shared Redis context & COP90 attribution, while Overpass remains blocked!
    process.env.APP_DEPLOYMENT_MODE = "restricted-production";
    process.env.OPENTOPOGRAPHY_PERIOD_LIMIT = "30";
    delete process.env.OPENTOPOGRAPHY_PERIOD_START_ISO;
    delete process.env.OPENTOPOGRAPHY_PERIOD_END_ISO;
    process.env.RAILRADAR_ACCOUNT_ID = "free-hobby-primary";
    process.env.RAILRADAR_API_KEY = "rr_test";
    process.env.RAILRADAR_PERIOD_ID = "railradar-cycle-until-2026-12-25";
    process.env.RAILRADAR_PERIOD_LIMIT = "30";
    process.env.RAILRADAR_LIVE_ENABLED = "1";
    process.env.RAILRADAR_USAGE_RIGHTS_APPROVED = "1";
    process.env.MAPTILER_ENABLED = "1";
    process.env.MAPTILER_PRODUCTION_KEY_READY = "1";
    process.env.NEXT_PUBLIC_MAPTILER_KEY = "pk_mock";
    process.env.WEATHER_ENABLED = "1";
    process.env.OPENWEATHER_BRAND_COMPLIANCE_APPROVED = "1";
    process.env.OPENWEATHER_ACCOUNT_ID = "ow-acct";
    process.env.OPENWEATHER_API_KEY = "ow_test";
    delete process.env.DISCOVERY_ENABLED;
    delete process.env.OVERPASS_PROVIDER_VERIFIED;

    pol = getServerDeploymentPolicy();
    assert.equal(pol.elevation.enabled, true);
    assert.equal(pol.liveTracking.enabled, true);
    assert.equal(pol.mapTiles.enabled, true);
    assert.equal(pol.weather.enabled, true);
    assert.equal(pol.discovery.enabled, false);

    let nowMs = Date.UTC(2026, 10, 30, 8, 0, 0);
    const harness = createInMemoryUpstashRestHarness({ serverNowFn: () => nowMs });
    const backend = new UpstashRestQuotaStoreBackend({
      restUrl: "https://ot-priv-test.upstash.io",
      restToken: "tok_ot_priv",
      fetchFn: harness.fetchFn,
      implementationStage: "deployed-store-verified",
    });

    const utcDayId = new Date(nowMs).toISOString().slice(0, 10);
    const otDayPeriod = resolveProviderAccountingPolicy("opentopography", nowMs).period;
    assert.equal(otDayPeriod.periodId, `opentopography-utc-${utcDayId}`);
    assert.equal(otDayPeriod.limit, 30);
    await backend.initializeAccountingPeriod({
      provider: "opentopography",
      accountScope: "opentopography:ot-personal-primary",
      period: otDayPeriod,
      initialCount: 2,
      nowMs,
    });

    const instanceA = createQuotaState({ devBudgetLimit: null, sharedBackend: backend });
    await persistSharedEnrichmentJourneyContext({
      quotaState: instanceA,
      journey: liveCompactJourney,
      backend,
      nowMs,
    });

    const sampleTiff = createSyntheticElevationGeoTiff({
      width: 12,
      height: 12,
      originX: 72.81,
      originY: 19.17,
      resX: 0.006,
      resY: -0.006,
      values: (r, c) => 45 + r * 10 + c * 6,
    });

    let otFetchCount = 0;
    const elevQuota = createElevationQuotaState({ devBudgetLimit: null, sharedBackend: backend });
    const elevSuccessRes = await handleTrainElevationGet(
      new NextRequest("https://example.invalid/api/trains/12951/elevation?date=2026-11-30"),
      "12951",
      {
        railRadarQuotaState: createQuotaState({ devBudgetLimit: null, sharedBackend: backend }),
        quotaState: elevQuota,
        quotaStoreBackend: backend,
        now: () => nowMs,
        fetchFn: async () => {
          otFetchCount += 1;
          return new Response(sampleTiff, {
            status: 200,
            headers: { "Content-Type": "image/tiff" },
          });
        },
      }
    );
    assert.equal(elevSuccessRes.status, 200);
    assert.equal(otFetchCount, 1);
    const elevBody = await elevSuccessRes.json();
    assert.equal(elevBody.isSimulated, false);
    assert.equal(elevBody.attribution, OPENTOPOGRAPHY_ATTRIBUTION);
    assert.ok(elevBody.attribution.includes("doi:10.5069/G9028PQB"));
    assert.ok(elevBody.attribution.includes("COPERNICUS"));

    // 7. Provider error (429) triggers zero automatic retries and records cooldown
    let errFetchCount = 0;
    const errRes = await handleTrainElevationGet(
      new NextRequest("https://example.invalid/api/trains/12951/elevation?date=2026-11-30"),
      "12951",
      {
        railRadarQuotaState: createQuotaState({ devBudgetLimit: null, sharedBackend: backend }),
        quotaState: createElevationQuotaState({ devBudgetLimit: null, sharedBackend: backend }),
        quotaStoreBackend: backend,
        now: () => nowMs,
        fetchFn: async () => {
          errFetchCount += 1;
          return new Response("Rate limit exceeded", { status: 429, headers: { "Retry-After": "45" } });
        },
      }
    );
    assert.equal(errRes.status, 429);
    assert.equal(errFetchCount, 1);

    // 8. Quota exhaustion blocks before upstream HTTP dispatch (`429 PROVIDER_QUOTA_EXCEEDED`, 0 fetches)
    const keys = buildQuotaStorageKeys({
      provider: "opentopography",
      accountScope: "opentopography:ot-personal-primary",
      periodId: otDayPeriod.periodId,
    });
    harness.deleteKey(keys.blockedUntilKey);
    await backend.initializeAccountingPeriod({
      provider: "opentopography",
      accountScope: "opentopography:ot-personal-primary",
      period: otDayPeriod,
      initialCount: 30,
      nowMs,
    });
    let blockedFetchCount = 0;
    const exhaustedRes = await handleTrainElevationGet(
      new NextRequest("https://example.invalid/api/trains/12951/elevation?date=2026-11-30"),
      "12951",
      {
        railRadarQuotaState: createQuotaState({ devBudgetLimit: null, sharedBackend: backend }),
        quotaState: createElevationQuotaState({ devBudgetLimit: null, sharedBackend: backend }),
        quotaStoreBackend: backend,
        now: () => nowMs,
        fetchFn: async () => {
          blockedFetchCount += 1;
          return new Response("", { status: 200 });
        },
      }
    );
    assert.equal(exhaustedRes.status, 429);
    assert.equal((await exhaustedRes.json()).error.code, "PROVIDER_QUOTA_EXCEEDED");
    assert.equal(blockedFetchCount, 0);

    // 9. Expired Redis journey context -> 409 JOURNEY_GEOMETRY_EXPIRED with 0 fetches
    nowMs += 2 * 60 * 60 * 1000;
    const otNextDayPeriod = resolveProviderAccountingPolicy("opentopography", nowMs).period;
    await backend.initializeAccountingPeriod({
      provider: "opentopography",
      accountScope: "opentopography:ot-personal-primary",
      period: otNextDayPeriod,
      initialCount: 0,
      nowMs,
    });
    const expiredCtxRes = await handleTrainElevationGet(
      new NextRequest("https://example.invalid/api/trains/12951/elevation?date=2026-11-30"),
      "12951",
      {
        railRadarQuotaState: createQuotaState({ devBudgetLimit: null, sharedBackend: backend }),
        quotaState: createElevationQuotaState({ devBudgetLimit: null, sharedBackend: backend }),
        quotaStoreBackend: backend,
        now: () => nowMs,
        fetchFn: async () => new Response("", { status: 200 }),
      }
    );
    assert.equal(expiredCtxRes.status, 409);
    assert.equal((await expiredCtxRes.json()).error.code, "JOURNEY_GEOMETRY_EXPIRED");

    // 10. Elevation route exports Hobby-compatible maxDuration & UI preserves clickable official links
    const elevRouteSrc = fs.readFileSync(
      path.join(srcRoot, "app/api/trains/[number]/elevation/route.ts"),
      "utf8"
    );
    assert.ok(/export const maxDuration = 180\b/.test(elevRouteSrc));
    const elevUiSrc = fs.readFileSync(
      path.join(srcRoot, "components/journey/journey-elevation-section.tsx"),
      "utf8"
    );
    assert.ok(elevUiSrc.includes("https://portal.opentopography.org/"));
    assert.ok(elevUiSrc.includes("https://doi.org/10.5069/G9028PQB"));
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in prevEnv)) delete process.env[k];
    }
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v !== undefined) process.env[k] = v;
    }
  }
});
