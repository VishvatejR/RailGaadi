import { requireServerEnv } from "../env";
import { getServerDeploymentPolicy } from "../policy";
import {
  QuotaStoreFailureError,
  reportProviderRestrictionToStore,
  reserveAuthoritativeProviderQuota,
  type QuotaStoreBackend,
} from "../quota-store";
import { getAuthoritativeSharedQuotaBackend } from "../quota-upstash";
import type { GeoCoordinate, TrainJourneyResponse } from "../railradar/types";
import {
  isRejectedRedirectResponse,
  validateProviderEndpointUrl,
} from "../security/provider-url";
import { matchForecastSlotToArrival } from "./forecast-matcher";
import { generateWeatherInsights } from "./insights";
import {
  selectWeatherLocationsForJourney,
  type SelectedWeatherTarget,
} from "./location-selection";
import {
  buildWeatherSpatialKey,
  DEFAULT_WEATHER_COOLDOWN_MS,
  getSharedWeatherQuotaState,
  type WeatherQuotaState,
} from "./quota";
import type {
  JourneyWeatherResponse,
  NormalizedWeatherMeasurement,
  OpenWeatherForecastSeries,
  StationWeatherForecastItem,
  WeatherErrorCode,
} from "./types";
import {
  assertValidWeatherCoords,
  parseOpenWeatherCurrentResponse,
  parseOpenWeatherForecastResponse,
  WeatherValidationError,
} from "./validation";

const OPENWEATHER_BASE_URL = "https://api.openweathermap.org/data/2.5";
const DEFAULT_OPENWEATHER_TIMEOUT_MS = 10_000;
const MIN_OPENWEATHER_TIMEOUT_MS = 1_000;
const MAX_OPENWEATHER_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_WEATHER_RESPONSE_BYTES = 1024 * 1024; // 1 MB
const MAX_CONCURRENT_WEATHER_REQUESTS = 2;

export class WeatherServiceError extends Error {
  readonly code: WeatherErrorCode;
  readonly httpStatus: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: WeatherErrorCode,
    httpStatus: number,
    message: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "WeatherServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface WeatherServiceDependencies {
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly fetchFn?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
  readonly quotaState?: WeatherQuotaState;
  readonly quotaStoreBackend?: QuotaStoreBackend | null;
  readonly now?: () => number;
  readonly forceRefresh?: boolean;
  readonly clientKey?: string;
}

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error("OpenWeather client cannot execute in browser code.");
  }
}

export function resolveOpenWeatherTimeoutMs(overrideMs?: number): number {
  if (overrideMs !== undefined) {
    if (!Number.isFinite(overrideMs) || overrideMs < MIN_OPENWEATHER_TIMEOUT_MS) {
      return overrideMs > 0 ? Math.trunc(overrideMs) : DEFAULT_OPENWEATHER_TIMEOUT_MS;
    }
    return Math.min(MAX_OPENWEATHER_TIMEOUT_MS, Math.trunc(overrideMs));
  }
  const rawEnv = process.env.OPENWEATHER_TIMEOUT_MS;
  if (rawEnv) {
    const parsed = Number.parseInt(rawEnv.trim(), 10);
    if (
      Number.isInteger(parsed) &&
      parsed >= MIN_OPENWEATHER_TIMEOUT_MS &&
      parsed <= MAX_OPENWEATHER_TIMEOUT_MS
    ) {
      return parsed;
    }
  }
  return DEFAULT_OPENWEATHER_TIMEOUT_MS;
}

function resolveApiKey(overrideKey?: string): string {
  if (overrideKey !== undefined) {
    const trimmed = overrideKey.trim();
    if (!trimmed) {
      throw new WeatherServiceError(
        "MISSING_CREDENTIALS",
        500,
        "OpenWeather API credentials are not configured."
      );
    }
    return trimmed;
  }
  try {
    return requireServerEnv("OPENWEATHER_API_KEY");
  } catch {
    throw new WeatherServiceError(
      "MISSING_CREDENTIALS",
      500,
      "OpenWeather API credentials are not configured."
    );
  }
}

function resolveBaseUrl(overrideUrl?: string): string {
  const raw =
    overrideUrl ?? process.env.OPENWEATHER_API_BASE_URL ?? OPENWEATHER_BASE_URL;
  try {
    return validateProviderEndpointUrl(raw, {
      provider: "OpenWeather",
      allowedHosts: ["api.openweathermap.org"],
      expectedExactPath: "/data/2.5",
    }).url;
  } catch {
    throw new WeatherServiceError(
      "PROVIDER_ERROR",
      500,
      "OpenWeather base URL configuration is invalid."
    );
  }
}

function mapProviderHttpError(
  status: number,
  headers: Headers
): WeatherServiceError {
  if (status === 401 || status === 403) {
    return new WeatherServiceError(
      "PROVIDER_AUTH_ERROR",
      502,
      `OpenWeather authentication failed (HTTP ${status}). Possible causes include an incorrect or invalid API key, a newly issued key awaiting activation, or missing access for this endpoint.`
    );
  }

  if (status === 429) {
    const retryRaw = headers.get("retry-after");
    const parsedRetry = retryRaw ? Number.parseInt(retryRaw, 10) : Number.NaN;
    const retryAfterSeconds =
      Number.isInteger(parsedRetry) && parsedRetry > 0 ? parsedRetry : 60;
    return new WeatherServiceError(
      "PROVIDER_QUOTA_EXCEEDED",
      429,
      "OpenWeather request limit reached. Requests are paused without automatic retry.",
      retryAfterSeconds
    );
  }

  if (status === 400 || status === 404) {
    return new WeatherServiceError(
      "INVALID_QUERY",
      400,
      "OpenWeather rejected the requested location parameters."
    );
  }

  return new WeatherServiceError(
    "PROVIDER_ERROR",
    502,
    "OpenWeather returned an unexpected service error."
  );
}

/**
 * Removes `appid` query secrets from any URL or diagnostic string.
 */
export function redactOpenWeatherUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.searchParams.has("appid")) {
      parsed.searchParams.set("appid", "REDACTED");
    }
    return parsed.toString();
  } catch {
    return rawUrl.replace(/appid=[^&\s]+/gi, "appid=REDACTED");
  }
}

async function performOpenWeatherGet(
  endpointPath: "/weather" | "/forecast",
  coords: GeoCoordinate,
  deps: WeatherServiceDependencies,
  quotaState: WeatherQuotaState
): Promise<{ readonly payload: unknown; readonly fetchedAtMs: number }> {
  assertValidWeatherCoords(coords);

  if (
    !deps.fetchFn &&
    (process.env.OPENWEATHER_DISABLE_UPSTREAM === "1" || process.env.NODE_ENV === "test")
  ) {
    throw new WeatherServiceError(
      "BUDGET_EXCEEDED",
      429,
      "OpenWeather upstream requests are disabled in verification/test mode."
    );
  }

  const nowFn = deps.now ?? Date.now;
  const nowMs = nowFn();

  const minuteCheck = quotaState.globalProviderMinuteLimiter.consume("global", nowMs);
  if (!minuteCheck.allowed) {
    throw new WeatherServiceError(
      "PROVIDER_QUOTA_EXCEEDED",
      429,
      `Global OpenWeather per-minute safeguard active. Wait ${minuteCheck.retryAfterSeconds}s.`,
      minuteCheck.retryAfterSeconds
    );
  }

  if (
    quotaState.devBudgetLimit !== null &&
    quotaState.upstreamCallsCount >= quotaState.devBudgetLimit
  ) {
    throw new WeatherServiceError(
      "BUDGET_EXCEEDED",
      429,
      "OpenWeather development request cap reached. Request blocked before network call."
    );
  }

  const apiKey = resolveApiKey(deps.apiKey);
  const baseUrl = resolveBaseUrl(deps.baseUrl);
  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = resolveOpenWeatherTimeoutMs(deps.timeoutMs);
  const maxBytes = deps.maxResponseBytes ?? DEFAULT_MAX_WEATHER_RESPONSE_BYTES;

  let activeBackend: QuotaStoreBackend | null = null;
  try {
    activeBackend = getAuthoritativeSharedQuotaBackend(
      deps.quotaStoreBackend ?? quotaState.sharedBackend
    );
  } catch (storeErr) {
    throw new WeatherServiceError(
      "PROVIDER_ERROR",
      503,
      storeErr instanceof QuotaStoreFailureError
        ? storeErr.message
        : "Quota store configuration is invalid."
    );
  }

  if (activeBackend) {
    const reservation = await reserveAuthoritativeProviderQuota({
      backend: activeBackend,
      provider: "openweather",
      apiKeyOrAccount: apiKey,
      nowMs,
      units: 1,
    });
    if (reservation && !reservation.allowed) {
      if (
        reservation.reason === "provider-blocked" ||
        reservation.reason === "period-exhausted" ||
        reservation.reason === "period-expired" ||
        reservation.reason === "short-window-exceeded"
      ) {
        throw new WeatherServiceError(
          "PROVIDER_QUOTA_EXCEEDED",
          429,
          reservation.message,
          reservation.blocksIndefinitely ? undefined : reservation.retryAfterSeconds
        );
      }
      throw new WeatherServiceError("PROVIDER_ERROR", 503, reservation.message);
    }
  }

  const url = new URL(`${baseUrl}${endpointPath}`);
  url.searchParams.set("lat", coords.lat.toFixed(5));
  url.searchParams.set("lon", coords.lng.toFixed(5));
  url.searchParams.set("units", "metric");
  url.searchParams.set("appid", apiKey);

  // Increment count BEFORE network dispatch so failed attempts consume the cap strictly.
  quotaState.upstreamCallsCount += 1;

  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

  let rawText: string;
  let httpStatus = 200;
  let headers = new Headers();
  let ok = true;
  try {
    const response = await fetchFn(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });
    if (isRejectedRedirectResponse(response)) {
      throw new WeatherServiceError(
        "PROVIDER_ERROR",
        502,
        "OpenWeather upstream redirect was rejected."
      );
    }
    httpStatus = response.status;
    headers = response.headers;
    ok = response.ok;

    const declaredLen = headers.get("content-length");
    if (declaredLen) {
      const len = Number.parseInt(declaredLen, 10);
      if (Number.isFinite(len) && len > maxBytes) {
        throw new WeatherServiceError(
          "RESPONSE_TOO_LARGE",
          502,
          "OpenWeather response size exceeds configured safety limit."
        );
      }
    }

    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      if (controller.signal.aborted) {
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        reject(abortErr);
        return;
      }
      const onAbort = () => {
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        reject(abortErr);
      };
      controller.signal.addEventListener("abort", onAbort, { once: true });
      response.arrayBuffer().then(
        (ab) => {
          controller.signal.removeEventListener("abort", onAbort);
          resolve(ab);
        },
        (err) => {
          controller.signal.removeEventListener("abort", onAbort);
          reject(err);
        }
      );
    });

    if (buffer.byteLength > maxBytes) {
      throw new WeatherServiceError(
        "RESPONSE_TOO_LARGE",
        502,
        "OpenWeather response body exceeded maximum allowed bytes."
      );
    }
    rawText = new TextDecoder().decode(buffer);
  } catch (caught) {
    if (caught instanceof WeatherServiceError) {
      throw caught;
    }
    if (
      controller.signal.aborted ||
      (caught instanceof Error && caught.name === "AbortError")
    ) {
      throw new WeatherServiceError(
        "PROVIDER_TIMEOUT",
        504,
        "OpenWeather request timed out without automatic retry."
      );
    }
    throw new WeatherServiceError(
      "PROVIDER_ERROR",
      502,
      "Unable to reach OpenWeather service."
    );
  } finally {
    clearTimeout(timeoutHandle);
  }

  let jsonPayload: unknown = null;
  try {
    jsonPayload = JSON.parse(rawText);
  } catch {
    if (!ok) {
      throw mapProviderHttpError(httpStatus, headers);
    }
    throw new WeatherServiceError(
      "INVALID_RESPONSE",
      502,
      "Received invalid JSON from OpenWeather."
    );
  }

  if (!ok) {
    const mapped = mapProviderHttpError(httpStatus, headers);
    if (activeBackend && httpStatus === 429) {
      await reportProviderRestrictionToStore({
        backend: activeBackend,
        provider: "openweather",
        apiKeyOrAccount: apiKey,
        nowMs: nowFn(),
        blockedUntilMs:
          nowFn() + Math.max(1, mapped.retryAfterSeconds ?? 60) * 1000,
      });
    }
    throw mapped;
  }

  return { payload: jsonPayload, fetchedAtMs: nowFn() };
}

export async function getCurrentWeatherAtCoords(
  coords: GeoCoordinate,
  deps: WeatherServiceDependencies = {}
): Promise<{ readonly data: NormalizedWeatherMeasurement; readonly cached: boolean; readonly upstreamUsed: number }> {
  assertServerOnly();
  const quotaState = deps.quotaState ?? getSharedWeatherQuotaState();
  const nowFn = deps.now ?? Date.now;
  const nowMs = nowFn();
  const spatialKey = buildWeatherSpatialKey(coords);

  if (!deps.forceRefresh) {
    const cached = quotaState.currentCache.getFresh(spatialKey, nowMs);
    if (cached) {
      return {
        data: { ...cached, cached: true, freshnessTier: "recent", isStale: false },
        cached: true,
        upstreamUsed: 0,
      };
    }
  }

  const inFlight = quotaState.inFlightCurrent.get(spatialKey);
  if (inFlight) {
    const resolved = await inFlight;
    return { data: { ...resolved, cached: true }, cached: true, upstreamUsed: 0 };
  }

  const prevCalls = quotaState.upstreamCallsCount;
  const work = (async () => {
    try {
      const { payload, fetchedAtMs } = await performOpenWeatherGet(
        "/weather",
        coords,
        deps,
        quotaState
      );
      const parsed = parseOpenWeatherCurrentResponse(payload, coords, fetchedAtMs);
      quotaState.currentCache.set(spatialKey, parsed, fetchedAtMs);
      return parsed;
    } catch (err) {
      // Preserve previously successful stale cache entry if a refresh fails transiently
      if (
        !(err instanceof WeatherServiceError &&
          (err.code === "MISSING_CREDENTIALS" || err.code === "PROVIDER_AUTH_ERROR"))
      ) {
        const stale = quotaState.currentCache.getStaleFallback(spatialKey, nowFn());
        if (stale) {
          return {
            ...stale,
            cached: true,
            freshnessTier: "stale" as const,
            isStale: true,
          };
        }
      }
      if (err instanceof WeatherValidationError) {
        throw new WeatherServiceError("INVALID_RESPONSE", 502, err.message);
      }
      throw err;
    }
  })();

  quotaState.inFlightCurrent.set(spatialKey, work);
  try {
    const data = await work;
    const upstreamUsed = quotaState.upstreamCallsCount - prevCalls;
    return { data, cached: data.cached, upstreamUsed };
  } finally {
    quotaState.inFlightCurrent.delete(spatialKey);
  }
}

export async function getForecastSeriesAtCoords(
  coords: GeoCoordinate,
  deps: WeatherServiceDependencies = {}
): Promise<{ readonly data: OpenWeatherForecastSeries; readonly cached: boolean; readonly upstreamUsed: number }> {
  assertServerOnly();
  const quotaState = deps.quotaState ?? getSharedWeatherQuotaState();
  const nowFn = deps.now ?? Date.now;
  const nowMs = nowFn();
  const spatialKey = buildWeatherSpatialKey(coords);

  if (!deps.forceRefresh) {
    const cached = quotaState.forecastCache.getFresh(spatialKey, nowMs);
    if (cached) {
      return { data: cached, cached: true, upstreamUsed: 0 };
    }
  }

  const inFlight = quotaState.inFlightForecast.get(spatialKey);
  if (inFlight) {
    const resolved = await inFlight;
    return { data: resolved, cached: true, upstreamUsed: 0 };
  }

  const prevCalls = quotaState.upstreamCallsCount;
  const work = (async () => {
    try {
      const { payload, fetchedAtMs } = await performOpenWeatherGet(
        "/forecast",
        coords,
        deps,
        quotaState
      );
      const parsed = parseOpenWeatherForecastResponse(payload, spatialKey, coords, fetchedAtMs);
      quotaState.forecastCache.set(spatialKey, parsed, fetchedAtMs);
      return parsed;
    } catch (err) {
      if (
        !(err instanceof WeatherServiceError &&
          (err.code === "MISSING_CREDENTIALS" || err.code === "PROVIDER_AUTH_ERROR"))
      ) {
        const stale = quotaState.forecastCache.getStaleFallback(spatialKey, nowFn());
        if (stale) {
          return {
            ...stale,
            slots: stale.slots.map((slot) => ({
              ...slot,
              cached: true,
              freshnessTier: "stale" as const,
              isStale: true,
            })),
          };
        }
      }
      if (err instanceof WeatherValidationError) {
        throw new WeatherServiceError("INVALID_RESPONSE", 502, err.message);
      }
      throw err;
    }
  })();

  quotaState.inFlightForecast.set(spatialKey, work);
  try {
    const data = await work;
    const upstreamUsed = quotaState.upstreamCallsCount - prevCalls;
    return { data, cached: data.slots[0]?.cached ?? false, upstreamUsed };
  } finally {
    quotaState.inFlightForecast.delete(spatialKey);
  }
}

async function runWithConcurrencyLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx]!);
    }
  }

  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), items.length) },
    () => next()
  );
  await Promise.all(workers);
  return results;
}

function isFatalCredentialOrConfigError(err: unknown): err is WeatherServiceError {
  return (
    err instanceof WeatherServiceError &&
    (err.code === "MISSING_CREDENTIALS" ||
      err.code === "PROVIDER_AUTH_ERROR" ||
      err.code === "BUDGET_EXCEEDED" ||
      err.code === "PROVIDER_QUOTA_EXCEEDED")
  );
}

/**
 * Generates arrival-time-aware weather intelligence for a validated journey using
 * cached Railway coordinates, bounded concurrency, spatial caches, and zero RailRadar calls.
 */
export async function getJourneyWeather(
  journey: TrainJourneyResponse,
  deps: WeatherServiceDependencies & {
    readonly singleStationCode?: string;
    readonly singleStationSequence?: number;
  } = {}
): Promise<JourneyWeatherResponse> {
  assertServerOnly();
  const policy = getServerDeploymentPolicy({
    hasOpenWeatherKeyOverride: Boolean(deps.apiKey),
  });
  if (!policy.weather.enabled && !(deps.fetchFn !== undefined && policy.mode === "test")) {
    throw new WeatherServiceError(
      "FEATURE_DISABLED",
      503,
      policy.weather.message
    );
  }
  if (journey.isDemo && !policy.mixedVerification.enabled && deps.fetchFn === undefined) {
    throw new WeatherServiceError(
      "DEMO_DISABLED",
      403,
      policy.mixedVerification.message
    );
  }

  const quotaState = deps.quotaState ?? getSharedWeatherQuotaState();
  const nowFn = deps.now ?? Date.now;
  const nowMs = nowFn();

  const effectiveClientKey = deps.clientKey ?? "untrusted:direct";
  const clientRate = quotaState.clientRateLimiter.consume(effectiveClientKey, nowMs);
  if (!clientRate.allowed) {
    throw new WeatherServiceError(
      "PROVIDER_QUOTA_EXCEEDED",
      429,
      `Too many weather requests. Wait ${clientRate.retryAfterSeconds}s.`,
      clientRate.retryAfterSeconds
    );
  }

  const cooldownKey = `${journey.trainNumber}::${journey.departureDate}`;
  if (deps.forceRefresh) {
    const lastRefreshAt = quotaState.journeyRefreshCooldowns.get(cooldownKey) ?? 0;
    const elapsed = nowMs - lastRefreshAt;
    if (lastRefreshAt > 0 && elapsed < DEFAULT_WEATHER_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((DEFAULT_WEATHER_COOLDOWN_MS - elapsed) / 1000);
      throw new WeatherServiceError(
        "PROVIDER_QUOTA_EXCEEDED",
        429,
        `Weather refresh cooldown active. Wait ${waitSeconds}s before retrying.`,
        waitSeconds
      );
    }
    quotaState.journeyRefreshCooldowns.set(cooldownKey, nowMs);
  }

  const plan = selectWeatherLocationsForJourney(journey, nowMs);

  const hasSingleStationInspect =
    deps.singleStationCode !== undefined || deps.singleStationSequence !== undefined;

  if (journey.status === "cancelled") {
    if (hasSingleStationInspect) {
      throw new WeatherServiceError(
        "CANCELLED_JOURNEY",
        422,
        "Individual station weather forecast is unavailable because this journey is cancelled."
      );
    }
    return {
      trainNumber: journey.trainNumber,
      departureDate: journey.departureDate,
      journeyStatus: journey.status,
      evaluatedAtIso: new Date(nowMs).toISOString(),
      isSimulated: false,
      positionContext: {
        kind: "cancelled",
        locationLabel: null,
        isStaleRailTelemetry: false,
        railObservedAtIso: journey.lastUpdatedAt,
      },
      currentWeather: null,
      destinationForecast: null,
      upcomingStations: [],
      extraEligibleStations: [],
      highlights: [],
      coverageSummary: {
        totalEligibleStops: 0,
        sampledStationsCount: 0,
        matchedForecastsCount: 0,
        unavailableCount: 0,
        partialFailureCount: 0,
        forecastHorizonStartIso: null,
        forecastHorizonEndIso: null,
      },
      warnings: [
        journey.staticContextNotice
          ? `${journey.staticContextNotice} Upcoming weather forecasts are withheld to avoid misleading outlook.`
          : "This journey is cancelled; upcoming weather forecasts are withheld to avoid misleading outlook.",
      ],
      attribution: {
        label: "Weather data provided by OpenWeather",
        url: "https://openweathermap.org/",
      },
      requestsUsedThisCall: 0,
      cachedAll: true,
    };
  }

  if (journey.isStaticContextOnly && journey.routeGeometry?.isDivertedRoute) {
    if (hasSingleStationInspect) {
      throw new WeatherServiceError(
        "INVALID_QUERY",
        422,
        "Station arrival forecasts are withheld because the last known observation indicated a route diversion and operated stops cannot be assumed from schedule alone."
      );
    }
    return {
      trainNumber: journey.trainNumber,
      departureDate: journey.departureDate,
      journeyStatus: journey.status,
      evaluatedAtIso: new Date(nowMs).toISOString(),
      isSimulated: false,
      positionContext: {
        kind: "unavailable",
        locationLabel: null,
        isStaleRailTelemetry: true,
        railObservedAtIso: journey.lastUpdatedAt,
      },
      currentWeather: null,
      destinationForecast: null,
      upcomingStations: [],
      extraEligibleStations: [],
      highlights: [],
      coverageSummary: {
        totalEligibleStops: 0,
        sampledStationsCount: 0,
        matchedForecastsCount: 0,
        unavailableCount: 0,
        partialFailureCount: 0,
        forecastHorizonStartIso: null,
        forecastHorizonEndIso: null,
      },
      warnings: [
        journey.staticContextNotice ??
          "Last known observation indicated a route diversion before live telemetry expired; upcoming scheduled stop forecasts are withheld so unoperated stops are not assumed.",
      ],
      attribution: {
        label: "Weather data provided by OpenWeather",
        url: "https://openweathermap.org/",
      },
      requestsUsedThisCall: 0,
      cachedAll: true,
    };
  }

  // Optional validated single extra-station inspect request (`?sequence=SEQ&station=CODE`).
  // Stop sequence is canonical when station codes repeat along circular/loop routes.
  let selectedTargets = plan.upcomingTargets;
  let extraEligible = plan.extraEligibleStations;
  if (hasSingleStationInspect) {
    const codeUpper = deps.singleStationCode?.trim().toUpperCase();
    const seqNum = deps.singleStationSequence;

    if (!codeUpper && seqNum === undefined) {
      throw new WeatherServiceError(
        "INVALID_QUERY",
        400,
        "Provide a valid station code or stop sequence number."
      );
    }

    let validStopOnJourney;
    if (seqNum !== undefined) {
      validStopOnJourney = journey.stops.find(
        (s) => s.sequence === seqNum && (!codeUpper || s.stationCode.toUpperCase() === codeUpper)
      );
    } else if (codeUpper) {
      const codeMatches = journey.stops.filter(
        (s) => s.stationCode.toUpperCase() === codeUpper
      );
      if (codeMatches.length > 1) {
        throw new WeatherServiceError(
          "INVALID_QUERY",
          400,
          `Station code ${codeUpper} appears ${codeMatches.length} times on this route. Provide stop sequence to select a specific visit.`
        );
      }
      validStopOnJourney = codeMatches[0];
    }

    if (!validStopOnJourney) {
      throw new WeatherServiceError(
        "INVALID_QUERY",
        400,
        "Requested station stop does not belong to this train journey."
      );
    }

    const alreadySelected = selectedTargets.some(
      (t) => t.sequence === validStopOnJourney.sequence
    );

    if (!alreadySelected) {
      const extraMatch = extraEligible.find(
        (s) => s.sequence === validStopOnJourney.sequence
      );
      if (extraMatch) {
        const promoted: SelectedWeatherTarget = {
          locationKey: `stop:${extraMatch.sequence}::${extraMatch.stationCode}`,
          spatialKey: extraMatch.coordinates
            ? buildWeatherSpatialKey(extraMatch.coordinates)
            : null,
          stationCode: extraMatch.stationCode,
          stationName: extraMatch.stationName,
          sequence: extraMatch.sequence,
          distanceKm: extraMatch.distanceKm,
          coordinates: extraMatch.coordinates,
          kind: "upcoming-halt",
          arrivalTimestampIso: extraMatch.arrivalTimestampIso,
          arrivalProvenance: extraMatch.arrivalProvenance,
        };
        selectedTargets = [...selectedTargets, promoted];
        extraEligible = extraEligible.filter(
          (s) => s.sequence !== extraMatch.sequence
        );
      } else if (!validStopOnJourney.coordinates) {
        throw new WeatherServiceError(
          "MISSING_COORDINATES",
          422,
          `Validated coordinates are unavailable for ${validStopOnJourney.stationName} (${validStopOnJourney.stationCode}) #${validStopOnJourney.sequence}.`
        );
      } else {
        throw new WeatherServiceError(
          "INVALID_QUERY",
          422,
          `Arrival weather forecast is unavailable for ${validStopOnJourney.stationName} (${validStopOnJourney.stationCode}) #${validStopOnJourney.sequence} (stop passed, skipped, non-halt, or journey completed).`
        );
      }
    }
  }

  const startUpstreamCount = quotaState.upstreamCallsCount;
  const warnings: string[] = [];

  if (journey.status === "completed") {
    warnings.push(
      "Journey has completed. Historical weather along past stops is omitted; destination reading shows current local weather only."
    );
  }
  if (journey.status === "running" && plan.positionKind === "last-reported") {
    warnings.push(
      "Weather near last reported location — rail telemetry is stale or outdated rather than confirmed live position."
    );
  }
  if (journey.isStaticContextOnly && journey.status !== "completed") {
    warnings.push(
      "Live rail telemetry expired (>2m); current train position weather is withheld and upcoming forecasts use scheduled timetable arrivals only."
    );
  }

  // 1. Fetch current weather (only 1 location max)
  let currentWeatherItem: StationWeatherForecastItem | null = null;
  if (plan.currentTarget?.coordinates) {
    try {
      const res = await getCurrentWeatherAtCoords(plan.currentTarget.coordinates, deps);
      currentWeatherItem = {
        locationKey: plan.currentTarget.locationKey,
        spatialKey: plan.currentTarget.spatialKey,
        stationCode: plan.currentTarget.stationCode,
        stationName: plan.currentTarget.stationName,
        sequence: plan.currentTarget.sequence,
        distanceKm: plan.currentTarget.distanceKm,
        coordinates: plan.currentTarget.coordinates,
        kind: plan.currentTarget.kind,
        arrivalTimestampIso: null,
        arrivalProvenance: null,
        matchStatus: "matched",
        matchDeltaMinutes: null,
        weather: res.data,
        cached: res.cached,
        isCurrentLocalIndependentOfJourney:
          plan.currentTarget.isCurrentLocalIndependentOfJourney,
        errorNote: res.data.isStale
          ? "Showing cached weather after refresh failure (stale)."
          : null,
      };
    } catch (err) {
      if (isFatalCredentialOrConfigError(err)) {
        throw err;
      }
      currentWeatherItem = {
        locationKey: plan.currentTarget.locationKey,
        spatialKey: plan.currentTarget.spatialKey,
        stationCode: plan.currentTarget.stationCode,
        stationName: plan.currentTarget.stationName,
        sequence: plan.currentTarget.sequence,
        distanceKm: plan.currentTarget.distanceKm,
        coordinates: plan.currentTarget.coordinates,
        kind: plan.currentTarget.kind,
        arrivalTimestampIso: null,
        arrivalProvenance: null,
        matchStatus: "fetch-failed",
        matchDeltaMinutes: null,
        weather: null,
        cached: false,
        isCurrentLocalIndependentOfJourney:
          plan.currentTarget.isCurrentLocalIndependentOfJourney,
        errorNote: err instanceof Error ? err.message : "Current weather unavailable.",
      };
    }
  } else if (plan.positionLabel) {
    currentWeatherItem = {
      locationKey: "current:missing-coords",
      spatialKey: null,
      stationCode: journey.origin.code,
      stationName: plan.positionLabel,
      sequence: null,
      distanceKm: null,
      coordinates: null,
      kind: "current-station",
      arrivalTimestampIso: null,
      arrivalProvenance: null,
      matchStatus: "location-unavailable",
      matchDeltaMinutes: null,
      weather: null,
      cached: false,
      errorNote: "Validated railway coordinates unavailable for current location.",
    };
  }

  // Deduplicate spatial forecast requests before dispatching HTTP calls
  const uniqueForecastCoords = new Map<string, GeoCoordinate>();
  for (const t of selectedTargets) {
    if (t.coordinates && t.spatialKey && !uniqueForecastCoords.has(t.spatialKey)) {
      uniqueForecastCoords.set(t.spatialKey, t.coordinates);
    }
  }

  if (!currentWeatherItem?.coordinates && uniqueForecastCoords.size === 0) {
    throw new WeatherServiceError(
      "MISSING_COORDINATES",
      422,
      "Validated station or train coordinates are unavailable for weather lookups."
    );
  }

  const forecastSeriesBySpatial = new Map<
    string,
    { readonly series: OpenWeatherForecastSeries | null; readonly cached: boolean; readonly errNote: string | null }
  >();

  let fatalError: WeatherServiceError | null = null;

  await runWithConcurrencyLimit(
    [...uniqueForecastCoords.entries()],
    MAX_CONCURRENT_WEATHER_REQUESTS,
    async ([spatialKey, coords]) => {
      if (fatalError) {
        return;
      }
      try {
        const res = await getForecastSeriesAtCoords(coords, deps);
        forecastSeriesBySpatial.set(spatialKey, {
          series: res.data,
          cached: res.cached,
          errNote: res.data.slots[0]?.isStale
            ? "Showing cached forecast after transient refresh failure."
            : null,
        });
      } catch (err) {
        if (isFatalCredentialOrConfigError(err)) {
          // Propagate auth/budget fatal errors ONLY if nothing succeeded cleanly yet
          fatalError = err;
        }
        forecastSeriesBySpatial.set(spatialKey, {
          series: null,
          cached: false,
          errNote: err instanceof Error ? err.message : "Forecast fetch failed.",
        });
      }
    }
  );

  // If every forecast & current weather failed with a fatal credential/budget error, fail fast
  const anyPartialCurrentSuccess = currentWeatherItem?.matchStatus === "matched";
  const anyForecastSuccess = [...forecastSeriesBySpatial.values()].some(
    (entry) => entry.series !== null
  );
  if (fatalError && !anyPartialCurrentSuccess && !anyForecastSuccess) {
    throw fatalError;
  }

  let horizonStartMs = Infinity;
  let horizonEndMs = -Infinity;
  for (const entry of forecastSeriesBySpatial.values()) {
    if (!entry.series) continue;
    for (const s of entry.series.slots) {
      if (!s.forecastForIso) continue;
      const ms = Date.parse(s.forecastForIso);
      if (ms < horizonStartMs) horizonStartMs = ms;
      if (ms > horizonEndMs) horizonEndMs = ms;
    }
  }

  const upcomingStations: StationWeatherForecastItem[] = selectedTargets.map((target) => {
    if (!target.coordinates || !target.spatialKey) {
      return {
        locationKey: target.locationKey,
        spatialKey: null,
        stationCode: target.stationCode,
        stationName: target.stationName,
        sequence: target.sequence,
        distanceKm: target.distanceKm,
        coordinates: null,
        kind: target.kind,
        arrivalTimestampIso: target.arrivalTimestampIso,
        arrivalProvenance: target.arrivalProvenance,
        matchStatus: "location-unavailable",
        matchDeltaMinutes: null,
        weather: null,
        cached: false,
        errorNote: "Station coordinates unavailable.",
      };
    }

    const fetched = forecastSeriesBySpatial.get(target.spatialKey);
    if (!fetched || !fetched.series) {
      return {
        locationKey: target.locationKey,
        spatialKey: target.spatialKey,
        stationCode: target.stationCode,
        stationName: target.stationName,
        sequence: target.sequence,
        distanceKm: target.distanceKm,
        coordinates: target.coordinates,
        kind: target.kind,
        arrivalTimestampIso: target.arrivalTimestampIso,
        arrivalProvenance: target.arrivalProvenance,
        matchStatus: "fetch-failed",
        matchDeltaMinutes: null,
        weather: null,
        cached: false,
        errorNote: fetched?.errNote ?? "Weather forecast unavailable.",
      };
    }

    const match = matchForecastSlotToArrival({
      arrivalTimestampIso: target.arrivalTimestampIso,
      arrivalProvenance: target.arrivalProvenance,
      series: fetched.series,
      evaluatedAtMs: nowMs,
    });

    return {
      locationKey: target.locationKey,
      spatialKey: target.spatialKey,
      stationCode: target.stationCode,
      stationName: target.stationName,
      sequence: target.sequence,
      distanceKm: target.distanceKm,
      coordinates: target.coordinates,
      kind: target.kind,
      arrivalTimestampIso: target.arrivalTimestampIso,
      arrivalProvenance: target.arrivalProvenance,
      matchStatus: match.status,
      matchDeltaMinutes: match.deltaMinutes,
      weather: match.matchedSlot,
      cached: fetched.cached,
      errorNote:
        match.status === "outside-horizon"
          ? "Forecast unavailable for arrival time (outside OpenWeather 5-day horizon)."
          : match.status === "past-arrival"
            ? "Historical arrival time — present forecast omitted."
            : match.status === "eta-outdated"
              ? "ETA outdated — scheduled/estimated arrival time is already in the past."
              : match.status === "arrival-unavailable"
                ? "Arrival timestamp unavailable for forecast matching."
                : fetched.errNote,
    };
  });

  const destinationForecast =
    upcomingStations.find((s) => s.kind === "destination") ?? null;

  const matchedCount = upcomingStations.filter((s) => s.matchStatus === "matched").length;
  const fetchFailCount =
    upcomingStations.filter((s) => s.matchStatus === "fetch-failed").length +
    (currentWeatherItem?.matchStatus === "fetch-failed" ? 1 : 0);

  if (fetchFailCount > 0) {
    warnings.push(
      `${fetchFailCount} location request${fetchFailCount === 1 ? "" : "s"} could not be refreshed; available cached or partial forecasts are preserved.`
    );
  }
  if (journey.isDemo) {
    warnings.push(
      "Mixed-data verification: Weather observations and forecasts are real OpenWeather responses; the railway journey and arrival times are simulated for illustration."
    );
  }

  const requestsUsedThisCall = quotaState.upstreamCallsCount - startUpstreamCount;
  const highlights = generateWeatherInsights({
    upcomingStations,
    destinationForecast,
    currentWeather: currentWeatherItem,
  });

  return {
    trainNumber: journey.trainNumber,
    departureDate: journey.departureDate,
    journeyStatus: journey.status,
    evaluatedAtIso: new Date(nowMs).toISOString(),
    isSimulated: false,
    isMixedVerification: journey.isDemo === true ? true : undefined,
    positionContext: {
      kind: plan.positionKind,
      locationLabel: plan.positionLabel,
      isStaleRailTelemetry:
        journey.isStale ||
        journey.freshnessTier === "stale" ||
        journey.freshnessTier === "outdated",
      railObservedAtIso: journey.lastUpdatedAt,
    },
    currentWeather: currentWeatherItem,
    destinationForecast,
    upcomingStations,
    extraEligibleStations: extraEligible,
    highlights,
    coverageSummary: {
      totalEligibleStops: plan.totalEligibleUpcomingCount,
      sampledStationsCount: upcomingStations.length,
      matchedForecastsCount: matchedCount,
      unavailableCount: upcomingStations.length - matchedCount,
      partialFailureCount: fetchFailCount,
      forecastHorizonStartIso:
        Number.isFinite(horizonStartMs) ? new Date(horizonStartMs).toISOString() : null,
      forecastHorizonEndIso:
        Number.isFinite(horizonEndMs) ? new Date(horizonEndMs).toISOString() : null,
    },
    warnings,
    attribution: {
      label: "Weather data provided by OpenWeather",
      url: "https://openweathermap.org/",
    },
    requestsUsedThisCall,
    cachedAll: requestsUsedThisCall === 0,
  };
}
