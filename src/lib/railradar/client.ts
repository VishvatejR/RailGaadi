import { requireServerEnv } from "@/lib/env";
import { getServerDeploymentPolicy } from "../policy";
import {
  QuotaStoreFailureError,
  reportProviderRestrictionToStore,
  reserveAuthoritativeProviderQuota,
  type QuotaStoreBackend,
} from "../quota-store";
import { getAuthoritativeSharedQuotaBackend } from "../quota-upstash";
import {
  isRejectedRedirectResponse,
  ProviderEndpointConfigError,
  validateProviderEndpointUrl,
} from "../security/provider-url";
import { RAILRADAR_CACHE_CONFIG } from "./polling";
import { persistSharedEnrichmentJourneyContext } from "./context";
import {
  buildLiveCacheKey,
  buildRouteCacheKey,
  buildSearchCacheKey,
  getSharedQuotaState,
  type RailRadarQuotaState,
} from "./quota";
import type {
  TrainJourneyResponse,
  TrainNotRunningDetails,
  TrainRouteGeometryResponse,
  TrainSearchErrorCode,
  TrainSearchResponse,
  TrainSearchResult,
} from "./types";
import {
  parseRailRadarErrorPayload,
  parseRailRadarLiveResponse,
  parseRailRadarRouteResponse,
  parseRailRadarSearchResponse,
  parseRailRadarTrainNotRunningDetails,
  QueryValidationError,
  UpstreamSchemaError,
  validateJourneyDate,
  validateSearchLimit,
  validateTrainNumber,
  validateTrainSearchQuery,
} from "./validation";

const DEFAULT_RAILRADAR_BASE_URL = "https://api.railradar.in";
const DEFAULT_REQUEST_TIMEOUT_MS = 8000;
const DEFAULT_TRANSIENT_FAILURE_BACKOFF_MS = 5000;
const DEFAULT_429_FALLBACK_RETRY_AFTER_MS = 60_000;
const MAX_DATE_EPOCH_MS = 8_640_000_000_000_000; // ECMAScript max representable Date timestamp

export function parseRetryAfterHeaderMs(
  rawHeader: string | null,
  nowMs: number
): {
  readonly retryAfterMs: number;
  readonly retryAfterSeconds: number;
  readonly isProviderDirected: boolean;
  readonly blocksIndefinitely: boolean;
} {
  const fallback = {
    retryAfterMs: DEFAULT_429_FALLBACK_RETRY_AFTER_MS,
    retryAfterSeconds: Math.ceil(DEFAULT_429_FALLBACK_RETRY_AFTER_MS / 1000),
    isProviderDirected: false,
    blocksIndefinitely: false,
  };

  if (!rawHeader) {
    return fallback;
  }

  const trimmed = rawHeader.trim();
  if (!trimmed) {
    return fallback;
  }

  // Case 1: HTTP delay-seconds (non-negative ASCII integer digits; preserves valid deadlines > 24h)
  if (/^\d+$/.test(trimmed)) {
    const parsedSec = Number(trimmed);
    const maxSafeAdditionalSec = Math.max(
      0,
      Math.floor((MAX_DATE_EPOCH_MS - Math.max(0, nowMs)) / 1000)
    );
    if (
      !Number.isSafeInteger(parsedSec) ||
      parsedSec > maxSafeAdditionalSec ||
      !Number.isSafeInteger(nowMs + parsedSec * 1000)
    ) {
      return {
        retryAfterMs: Number.MAX_SAFE_INTEGER,
        retryAfterSeconds: Number.MAX_SAFE_INTEGER,
        isProviderDirected: true,
        blocksIndefinitely: true,
      };
    }
    if (parsedSec === 0) {
      return {
        retryAfterMs: DEFAULT_TRANSIENT_FAILURE_BACKOFF_MS,
        retryAfterSeconds: Math.ceil(DEFAULT_TRANSIENT_FAILURE_BACKOFF_MS / 1000),
        isProviderDirected: false,
        blocksIndefinitely: false,
      };
    }
    return {
      retryAfterMs: parsedSec * 1000,
      retryAfterSeconds: parsedSec,
      isProviderDirected: true,
      blocksIndefinitely: false,
    };
  }

  // Reject bare signed numbers or mixed decimals before trying HTTP-date parsing
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
    return fallback;
  }

  // Case 2: HTTP-date format (e.g., "Wed, 21 Oct 2026 07:28:00 GMT")
  const parsedDateMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedDateMs)) {
    return fallback;
  }

  const deltaMs = parsedDateMs - nowMs;
  if (deltaMs <= 0) {
    // Expired or past Retry-After date -> short fallback backoff rather than zero lock
    return {
      retryAfterMs: DEFAULT_TRANSIENT_FAILURE_BACKOFF_MS,
      retryAfterSeconds: Math.ceil(DEFAULT_TRANSIENT_FAILURE_BACKOFF_MS / 1000),
      isProviderDirected: false,
      blocksIndefinitely: false,
    };
  }

  if (!Number.isSafeInteger(parsedDateMs) || deltaMs > Number.MAX_SAFE_INTEGER - nowMs) {
    return {
      retryAfterMs: Number.MAX_SAFE_INTEGER,
      retryAfterSeconds: Number.MAX_SAFE_INTEGER,
      isProviderDirected: true,
      blocksIndefinitely: true,
    };
  }

  return {
    retryAfterMs: deltaMs,
    retryAfterSeconds: Math.max(1, Math.ceil(deltaMs / 1000)),
    isProviderDirected: true,
    blocksIndefinitely: false,
  };
}

function shouldApplyFailureBackoff(error: unknown): {
  readonly apply: boolean;
  readonly backoffMs: number;
} {
  if (!(error instanceof RailRadarServiceError)) {
    return { apply: true, backoffMs: DEFAULT_TRANSIENT_FAILURE_BACKOFF_MS };
  }
  switch (error.code) {
    case "UPSTREAM_TIMEOUT":
    case "UPSTREAM_ERROR":
    case "INVALID_UPSTREAM_RESPONSE":
    case "UPSTREAM_AUTH_ERROR":
    case "LIVE_DATA_UNAVAILABLE":
      return { apply: true, backoffMs: DEFAULT_TRANSIENT_FAILURE_BACKOFF_MS };
    case "RATE_LIMITED": {
      const sec = error.retryAfterSeconds ?? 5;
      if (!Number.isFinite(sec) || sec >= Number.MAX_SAFE_INTEGER / 1000) {
        return { apply: true, backoffMs: Number.MAX_SAFE_INTEGER };
      }
      return {
        apply: true,
        backoffMs: Math.max(1000, sec * 1000),
      };
    }
    case "CONFIG_ERROR":
    case "INVALID_QUERY":
    case "INVALID_TRAIN_NUMBER":
    case "INVALID_DATE":
    case "TRAIN_NOT_FOUND":
    case "TRAIN_NOT_RUNNING":
    case "HISTORICAL_NOT_INCLUDED":
    case "QUOTA_EXCEEDED":
    case "BUDGET_EXCEEDED":
    case "DEMO_DISABLED":
    case "FEATURE_DISABLED":
    default:
      return { apply: false, backoffMs: 0 };
  }
}

export class RailRadarServiceError extends Error {
  readonly code: TrainSearchErrorCode;
  readonly httpStatus: number;
  readonly retryAfterSeconds?: number;
  readonly details?: TrainNotRunningDetails;

  constructor(
    code: TrainSearchErrorCode,
    httpStatus: number,
    message: string,
    retryAfterSeconds?: number,
    details?: TrainNotRunningDetails
  ) {
    super(message);
    this.name = "RailRadarServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryAfterSeconds = retryAfterSeconds;
    this.details = details;
  }
}

export interface RailRadarDependencies {
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly fetchFn?: typeof fetch;
  readonly timeoutMs?: number;
  readonly quotaState?: RailRadarQuotaState;
  readonly quotaStoreBackend?: QuotaStoreBackend | null;
  readonly now?: () => number;
}

export type SearchTrainsDependencies = RailRadarDependencies;

export interface SearchTrainsParams {
  readonly query: string | null | undefined;
  readonly limit?: string | number | null;
  readonly clientKey?: string;
}

export interface LiveTrainParams {
  readonly number: string | null | undefined;
  readonly date: string | null | undefined;
  readonly refresh?: boolean;
  readonly clientKey?: string;
  readonly includeGeometry?: boolean;
}

export interface RouteGeometryParams {
  readonly number: string | null | undefined;
  readonly clientKey?: string;
}

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error("RailRadar server client cannot be used in browser code.");
  }
}

function resolveApiKey(overrideKey?: string): string {
  if (overrideKey !== undefined) {
    const trimmed = overrideKey.trim();
    if (!trimmed) {
      throw new RailRadarServiceError(
        "CONFIG_ERROR",
        500,
        "RailRadar service is not configured."
      );
    }
    return trimmed;
  }

  try {
    return requireServerEnv("RAILRADAR_API_KEY");
  } catch {
    throw new RailRadarServiceError(
      "CONFIG_ERROR",
      500,
      "RailRadar service is not configured."
    );
  }
}

function resolveBaseUrl(overrideBaseUrl?: string): string {
  const raw =
    overrideBaseUrl ?? process.env.RAILRADAR_API_BASE_URL ?? DEFAULT_RAILRADAR_BASE_URL;
  try {
    return validateProviderEndpointUrl(raw, {
      provider: "RailRadar",
      allowedHosts: ["api.railradar.in"],
      expectedExactPath: "/",
    }).url;
  } catch (err) {
    if (err instanceof ProviderEndpointConfigError) {
      throw new RailRadarServiceError(
        "CONFIG_ERROR",
        500,
        "RailRadar service configuration is invalid."
      );
    }
    throw new RailRadarServiceError(
      "CONFIG_ERROR",
      500,
      "RailRadar service configuration is invalid."
    );
  }
}

function updateRateLimitFromHeaders(
  headers: Headers,
  quotaState: RailRadarQuotaState,
  nowMs: number
): { monthlyExhausted: boolean; minuteExhausted: boolean } {
  const remainingMonth = headers.get("x-ratelimit-remaining-month");
  const remainingMin = headers.get("x-ratelimit-remaining-min");

  const monthlyExhausted = remainingMonth === "0";
  const minuteExhausted = remainingMin === "0";

  if (monthlyExhausted) {
    quotaState.upstreamMonthlyExhausted = true;
  }

  if (minuteExhausted) {
    quotaState.upstreamMinuteBlockedUntil = Math.max(
      quotaState.upstreamMinuteBlockedUntil,
      nowMs + 60_000
    );
  }

  return { monthlyExhausted, minuteExhausted };
}

function mapUpstreamHttpError(
  status: number,
  headers: Headers,
  payload: unknown,
  quotaState: RailRadarQuotaState,
  nowMs: number
): RailRadarServiceError {
  const rateState = updateRateLimitFromHeaders(headers, quotaState, nowMs);
  const parsedError = parseRailRadarErrorPayload(payload);

  if (status === 400 || parsedError.code === "VALIDATION_ERROR") {
    return new RailRadarServiceError(
      "INVALID_QUERY",
      400,
      "The requested train parameters were rejected by the provider."
    );
  }

  if (status === 401) {
    return new RailRadarServiceError(
      "UPSTREAM_AUTH_ERROR",
      502,
      "RailRadar API credentials could not be verified."
    );
  }

  if (status === 403) {
    if (parsedError.code === "HISTORICAL_NOT_INCLUDED") {
      return new RailRadarServiceError(
        "HISTORICAL_NOT_INCLUDED",
        403,
        "Live tracking is unavailable for journeys more than 30 days before today (IST)."
      );
    }

    return new RailRadarServiceError(
      "UPSTREAM_AUTH_ERROR",
      502,
      "RailRadar API credentials are inactive or lack access to this endpoint."
    );
  }

  if (status === 404) {
    if (parsedError.code === "LIVE_DATA_UNAVAILABLE") {
      return new RailRadarServiceError(
        "LIVE_DATA_UNAVAILABLE",
        404,
        "Live tracking data is unavailable for this train and departure date."
      );
    }

    return new RailRadarServiceError(
      "TRAIN_NOT_FOUND",
      404,
      "No Indian Railways train was found with that train number."
    );
  }

  if (status === 422 || parsedError.code === "TRAIN_NOT_RUNNING") {
    const details = parseRailRadarTrainNotRunningDetails(payload);
    return new RailRadarServiceError(
      "TRAIN_NOT_RUNNING",
      422,
      "This train does not depart its origin on the selected IST date.",
      undefined,
      details
    );
  }

  if (status === 429 || parsedError.code === "TOO_MANY_REQUESTS") {
    if (rateState.monthlyExhausted) {
      return new RailRadarServiceError(
        "QUOTA_EXCEEDED",
        429,
        "Monthly RailRadar API quota has been reached. Requests are temporarily paused."
      );
    }

    const parsedRetry = parseRetryAfterHeaderMs(headers.get("retry-after"), nowMs);
    const nextAllowedMs = parsedRetry.blocksIndefinitely
      ? Number.MAX_SAFE_INTEGER
      : nowMs + parsedRetry.retryAfterMs;
    if (Number.isSafeInteger(nextAllowedMs)) {
      quotaState.upstreamMinuteBlockedUntil = Math.max(
        quotaState.upstreamMinuteBlockedUntil,
        nextAllowedMs
      );
    } else {
      quotaState.upstreamMinuteBlockedUntil = Number.MAX_SAFE_INTEGER;
    }

    if (parsedRetry.blocksIndefinitely) {
      return new RailRadarServiceError(
        "RATE_LIMITED",
        429,
        "RailRadar returned an extended provider-directed retry lock. Live requests are conservatively paused."
      );
    }

    return new RailRadarServiceError(
      "RATE_LIMITED",
      429,
      parsedRetry.retryAfterSeconds >= 120
        ? `RailRadar rate limit reached. Provider requested waiting ${Math.ceil(parsedRetry.retryAfterSeconds / 60)} min (${parsedRetry.retryAfterSeconds}s) before retrying.`
        : `RailRadar rate limit reached. Please wait ${parsedRetry.retryAfterSeconds}s and try again.`,
      parsedRetry.retryAfterSeconds
    );
  }

  if (status === 503) {
    return new RailRadarServiceError(
      "UPSTREAM_ERROR",
      503,
      "RailRadar service is temporarily unavailable. Please try again shortly."
    );
  }

  return new RailRadarServiceError(
    "UPSTREAM_ERROR",
    502,
    "Unable to reach RailRadar right now. Please try again."
  );
}

function assertLiveTrackingFeatureAllowed(deps: RailRadarDependencies): void {
  const policy = getServerDeploymentPolicy({
    hasRailRadarKeyOverride: Boolean(deps.apiKey),
  });
  if (!policy.liveTracking.enabled) {
    if (deps.fetchFn !== undefined && policy.mode === "test") {
      return;
    }
    throw new RailRadarServiceError(
      "FEATURE_DISABLED",
      503,
      policy.liveTracking.message
    );
  }
}

function assertQuotaAndRateLimits(
  clientKey: string,
  quotaState: RailRadarQuotaState,
  nowMs: number
): void {
  const globalLimit = quotaState.globalRateLimiter.consume("global", nowMs);
  if (!globalLimit.allowed) {
    throw new RailRadarServiceError(
      "RATE_LIMITED",
      429,
      `Service request capacity temporarily reached. Please wait ${globalLimit.retryAfterSeconds}s and try again.`,
      globalLimit.retryAfterSeconds
    );
  }

  const rateLimit = quotaState.rateLimiter.consume(clientKey, nowMs);
  if (!rateLimit.allowed) {
    throw new RailRadarServiceError(
      "RATE_LIMITED",
      429,
      `Too many requests. Please wait ${rateLimit.retryAfterSeconds}s and try again.`,
      rateLimit.retryAfterSeconds
    );
  }
}

function assertUpstreamBudgetAvailable(
  quotaState: RailRadarQuotaState,
  nowMs: number
): void {
  if (quotaState.upstreamMonthlyExhausted) {
    throw new RailRadarServiceError(
      "QUOTA_EXCEEDED",
      429,
      "Monthly RailRadar API quota has been reached. Requests are temporarily paused."
    );
  }

  if (nowMs < quotaState.upstreamMinuteBlockedUntil) {
    if (quotaState.upstreamMinuteBlockedUntil >= MAX_DATE_EPOCH_MS) {
      throw new RailRadarServiceError(
        "RATE_LIMITED",
        429,
        "RailRadar requests are paused due to an extended provider retry lock."
      );
    }
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((quotaState.upstreamMinuteBlockedUntil - nowMs) / 1000)
    );
    throw new RailRadarServiceError(
      "RATE_LIMITED",
      429,
      `RailRadar rate limit cooldown active. Please wait ${retryAfterSeconds}s and try again.`,
      retryAfterSeconds
    );
  }

  if (
    quotaState.devBudgetLimit !== null &&
    quotaState.upstreamCallsCount >= quotaState.devBudgetLimit
  ) {
    throw new RailRadarServiceError(
      "BUDGET_EXCEEDED",
      429,
      "Development request budget reached to protect your RailRadar API quota."
    );
  }
}

async function performRailRadarGet(
  url: URL,
  deps: RailRadarDependencies,
  quotaState: RailRadarQuotaState
): Promise<{ payload: unknown; responseTime: number }> {
  if (
    !deps.fetchFn &&
    (process.env.RAILRADAR_DISABLE_UPSTREAM === "1" || process.env.NODE_ENV === "test")
  ) {
    throw new RailRadarServiceError(
      "BUDGET_EXCEEDED",
      429,
      "Upstream RailRadar network requests are disabled in verification/test mode."
    );
  }

  const apiKey = resolveApiKey(deps.apiKey);
  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const nowFn = deps.now ?? Date.now;
  const dispatchTime = nowFn();

  let activeBackend: QuotaStoreBackend | null = null;
  try {
    activeBackend = getAuthoritativeSharedQuotaBackend(
      deps.quotaStoreBackend ?? quotaState.sharedBackend
    );
  } catch (storeErr) {
    throw new RailRadarServiceError(
      "QUOTA_EXCEEDED",
      503,
      storeErr instanceof QuotaStoreFailureError
        ? storeErr.message
        : "Durable quota store configuration is invalid."
    );
  }

  if (activeBackend) {
    const reservation = await reserveAuthoritativeProviderQuota({
      backend: activeBackend,
      provider: "railradar",
      apiKeyOrAccount: apiKey,
      nowMs: dispatchTime,
      units: 1,
    });
    if (reservation && !reservation.allowed) {
      if (reservation.reason === "period-exhausted" || reservation.reason === "period-expired") {
        quotaState.upstreamMonthlyExhausted = true;
        throw new RailRadarServiceError("QUOTA_EXCEEDED", 429, reservation.message);
      }
      if (
        reservation.reason === "provider-blocked" ||
        reservation.reason === "short-window-exceeded" ||
        reservation.reason === "cooldown-active"
      ) {
        if (reservation.blocksIndefinitely) {
          quotaState.upstreamMinuteBlockedUntil = Number.MAX_SAFE_INTEGER;
        } else if (reservation.blockedUntilMs) {
          quotaState.upstreamMinuteBlockedUntil = Math.max(
            quotaState.upstreamMinuteBlockedUntil,
            reservation.blockedUntilMs
          );
        }
        throw new RailRadarServiceError(
          "RATE_LIMITED",
          429,
          reservation.message,
          reservation.blocksIndefinitely ? undefined : reservation.retryAfterSeconds
        );
      }
      throw new RailRadarServiceError("UPSTREAM_ERROR", 503, reservation.message);
    }
  }

  quotaState.upstreamCallsCount += 1;

  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });

    if (isRejectedRedirectResponse(response)) {
      throw new RailRadarServiceError(
        "UPSTREAM_ERROR",
        502,
        "RailRadar upstream redirect was rejected."
      );
    }

    const responseTime = nowFn();
    let jsonPayload: unknown = null;
    try {
      jsonPayload = await response.json();
    } catch {
      if (!response.ok) {
        throw mapUpstreamHttpError(
          response.status,
          response.headers,
          null,
          quotaState,
          responseTime
        );
      }
      throw new RailRadarServiceError(
        "INVALID_UPSTREAM_RESPONSE",
        502,
        "Received an unreadable response from RailRadar."
      );
    }

    if (!response.ok) {
      const mapped = mapUpstreamHttpError(
        response.status,
        response.headers,
        jsonPayload,
        quotaState,
        responseTime
      );
      if (activeBackend && (response.status === 429 || quotaState.upstreamMonthlyExhausted)) {
        await reportProviderRestrictionToStore({
          backend: activeBackend,
          provider: "railradar",
          apiKeyOrAccount: apiKey,
          nowMs: responseTime,
          blockedUntilMs: quotaState.upstreamMinuteBlockedUntil,
          blocksIndefinitely: quotaState.upstreamMinuteBlockedUntil >= MAX_DATE_EPOCH_MS,
          markPeriodExhausted: quotaState.upstreamMonthlyExhausted,
        });
      }
      throw mapped;
    }

    const headerState = updateRateLimitFromHeaders(response.headers, quotaState, responseTime);
    if (activeBackend && (headerState.monthlyExhausted || headerState.minuteExhausted)) {
      await reportProviderRestrictionToStore({
        backend: activeBackend,
        provider: "railradar",
        apiKeyOrAccount: apiKey,
        nowMs: responseTime,
        blockedUntilMs: quotaState.upstreamMinuteBlockedUntil,
        blocksIndefinitely: quotaState.upstreamMinuteBlockedUntil >= MAX_DATE_EPOCH_MS,
        markPeriodExhausted: headerState.monthlyExhausted,
      });
    }
    return { payload: jsonPayload, responseTime };
  } catch (error) {
    if (error instanceof RailRadarServiceError) {
      throw error;
    }

    if (error instanceof Error && error.name === "AbortError") {
      throw new RailRadarServiceError(
        "UPSTREAM_TIMEOUT",
        504,
        "RailRadar request timed out. Please try again."
      );
    }

    throw new RailRadarServiceError(
      "UPSTREAM_ERROR",
      502,
      "Unable to reach RailRadar right now. Please try again."
    );
  } finally {
    clearTimeout(timeoutHandle);
  }
}

/**
 * Executes a train search against RailRadar with validation, bounded caching,
 * in-flight request deduplication, per-client rate limiting, and shared budget protection.
 */
export async function searchTrains(
  params: SearchTrainsParams,
  deps: SearchTrainsDependencies = {}
): Promise<TrainSearchResponse> {
  assertServerOnly();
  assertLiveTrackingFeatureAllowed(deps);

  const quotaState = deps.quotaState ?? getSharedQuotaState();
  const nowFn = deps.now ?? Date.now;
  const currentTime = nowFn();

  let normalizedQuery: string;
  let limit: number;
  try {
    normalizedQuery = validateTrainSearchQuery(params.query);
    limit = validateSearchLimit(params.limit);
  } catch (error) {
    const message =
      error instanceof QueryValidationError
        ? error.message
        : "Invalid train search query.";
    throw new RailRadarServiceError("INVALID_QUERY", 400, message);
  }

  assertQuotaAndRateLimits(params.clientKey ?? "untrusted:direct", quotaState, currentTime);

  const cacheKey = buildSearchCacheKey(normalizedQuery, limit);
  const cachedResults = quotaState.cache.get(cacheKey, currentTime);
  if (cachedResults !== undefined) {
    return {
      query: normalizedQuery,
      results: cachedResults,
      totalCount: cachedResults.length,
      cached: true,
    };
  }

  const existingInFlight = quotaState.inFlight.get(cacheKey);
  if (existingInFlight) {
    const results = await existingInFlight;
    return {
      query: normalizedQuery,
      results,
      totalCount: results.length,
      cached: false,
    };
  }

  assertUpstreamBudgetAvailable(quotaState, currentTime);
  const baseUrl = resolveBaseUrl(deps.baseUrl);

  const upstreamPromise = (async (): Promise<readonly TrainSearchResult[]> => {
    const url = new URL("/v1/lookup/search/trains", baseUrl);
    url.searchParams.set("q", normalizedQuery);
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("lang", "en");

    const { payload, responseTime } = await performRailRadarGet(url, deps, quotaState);

    try {
      const parsedResults = parseRailRadarSearchResponse(payload);
      quotaState.cache.set(cacheKey, parsedResults, responseTime);
      return parsedResults;
    } catch (error) {
      if (error instanceof UpstreamSchemaError) {
        throw new RailRadarServiceError(
          "INVALID_UPSTREAM_RESPONSE",
          502,
          "Received an unexpected response format from the train search service."
        );
      }
      throw error;
    }
  })();

  quotaState.inFlight.set(cacheKey, upstreamPromise);

  try {
    const results = await upstreamPromise;
    return {
      query: normalizedQuery,
      results,
      totalCount: results.length,
      cached: false,
    };
  } finally {
    quotaState.inFlight.delete(cacheKey);
  }
}

/**
 * Fetches live running status and route stops for a train run identified by
 * train number and IST origin departure date (`YYYY-MM-DD`).
 */
export async function getTrainLiveStatus(
  params: LiveTrainParams,
  deps: RailRadarDependencies = {}
): Promise<TrainJourneyResponse> {
  assertServerOnly();
  assertLiveTrackingFeatureAllowed(deps);

  const quotaState = deps.quotaState ?? getSharedQuotaState();
  const nowFn = deps.now ?? Date.now;
  const currentTime = nowFn();

  let trainNumber: string;
  let departureDate: string;
  try {
    trainNumber = validateTrainNumber(params.number);
    departureDate = validateJourneyDate(params.date);
  } catch (error) {
    if (error instanceof QueryValidationError) {
      const code = error.kind === "date" ? "INVALID_DATE" : "INVALID_TRAIN_NUMBER";
      throw new RailRadarServiceError(code, 400, error.message);
    }
    throw new RailRadarServiceError(
      "INVALID_QUERY",
      400,
      "Invalid train number or departure date."
    );
  }

  assertQuotaAndRateLimits(params.clientKey ?? "untrusted:direct", quotaState, currentTime);

  const cacheKey = buildLiveCacheKey(trainNumber, departureDate);
  const cachedJourney = quotaState.liveCache.get(cacheKey, currentTime);

  // Respect bounded server cache, success cooldowns, and transient failure backoffs.
  if (params.refresh) {
    const lastUpstreamSuccessAt = quotaState.manualRefreshCooldowns.get(cacheKey) ?? 0;
    const elapsedMs = currentTime - lastUpstreamSuccessAt;
    if (
      lastUpstreamSuccessAt > 0 &&
      elapsedMs < RAILRADAR_CACHE_CONFIG.manualRefreshCooldownMs
    ) {
      if (cachedJourney !== undefined) {
        return {
          ...cachedJourney,
          cached: true,
        };
      }
      const waitSeconds = Math.max(
        1,
        Math.ceil(
          (RAILRADAR_CACHE_CONFIG.manualRefreshCooldownMs - elapsedMs) / 1000
        )
      );
      throw new RailRadarServiceError(
        "RATE_LIMITED",
        429,
        `Refresh cooldown active. Please wait ${waitSeconds}s before requesting another live update.`,
        waitSeconds
      );
    }

    const failureUntil = quotaState.failureBackoffUntil.get(cacheKey) ?? 0;
    if (failureUntil > currentTime) {
      const waitSeconds = Math.max(1, Math.ceil((failureUntil - currentTime) / 1000));
      throw new RailRadarServiceError(
        "RATE_LIMITED",
        429,
        `Recent live refresh failed. Please wait ${waitSeconds}s before retrying.`,
        waitSeconds
      );
    }
  } else if (cachedJourney !== undefined) {
    return {
      ...cachedJourney,
      cached: true,
    };
  }

  const existingInFlight = quotaState.liveInFlight.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  if (!params.refresh) {
    const failureUntil = quotaState.failureBackoffUntil.get(cacheKey) ?? 0;
    if (failureUntil > currentTime) {
      const waitSeconds = Math.max(1, Math.ceil((failureUntil - currentTime) / 1000));
      throw new RailRadarServiceError(
        "RATE_LIMITED",
        429,
        `Recent upstream journey load failed. Please wait ${waitSeconds}s before retrying.`,
        waitSeconds
      );
    }
  }

  assertUpstreamBudgetAvailable(quotaState, currentTime);
  const baseUrl = resolveBaseUrl(deps.baseUrl);

  const includeGeometry = params.includeGeometry !== false;
  const upstreamPromise = (async (): Promise<TrainJourneyResponse> => {
    const url = new URL(
      `/v1/trains/${encodeURIComponent(trainNumber)}/live`,
      baseUrl
    );
    url.searchParams.set("date", departureDate);
    url.searchParams.set("haltsOnly", "false");
    if (includeGeometry) {
      url.searchParams.set("geometry", "true");
      url.searchParams.set("format", "geojson");
      url.searchParams.set("includeCoordinates", "true");
    }
    url.searchParams.set("lang", "en");

    try {
      const { payload, responseTime } = await performRailRadarGet(url, deps, quotaState);
      const parsedJourney = parseRailRadarLiveResponse(payload, {
        nowMs: responseTime,
      });
      quotaState.liveCache.set(cacheKey, parsedJourney, responseTime);
      quotaState.manualRefreshCooldowns.set(cacheKey, responseTime);
      quotaState.failureBackoffUntil.delete(cacheKey);
      await persistSharedEnrichmentJourneyContext({
        quotaState,
        journey: parsedJourney,
        backend: deps.quotaStoreBackend,
        nowMs: responseTime,
      });
      return parsedJourney;
    } catch (error) {
      const normalizedError =
        error instanceof UpstreamSchemaError
          ? new RailRadarServiceError(
              "INVALID_UPSTREAM_RESPONSE",
              502,
              "Received an unexpected live journey response from RailRadar."
            )
          : error;

      const backoff = shouldApplyFailureBackoff(normalizedError);
      if (backoff.apply) {
        quotaState.failureBackoffUntil.set(cacheKey, nowFn() + backoff.backoffMs);
      }
      throw normalizedError;
    }
  })();

  quotaState.liveInFlight.set(cacheKey, upstreamPromise);

  try {
    return await upstreamPromise;
  } finally {
    quotaState.liveInFlight.delete(cacheKey);
  }
}

/**
 * Fetches dedicated route geometry (`/v1/trains/{number}/route?format=geojson&stops=true`)
 * using the shared quota budget, cache, in-flight deduplication, and error mapping.
 */
export async function getTrainRouteGeometry(
  params: RouteGeometryParams,
  deps: RailRadarDependencies = {}
): Promise<TrainRouteGeometryResponse> {
  assertServerOnly();
  assertLiveTrackingFeatureAllowed(deps);

  const quotaState = deps.quotaState ?? getSharedQuotaState();
  const nowFn = deps.now ?? Date.now;
  const currentTime = nowFn();

  let trainNumber: string;
  try {
    trainNumber = validateTrainNumber(params.number);
  } catch (error) {
    const message =
      error instanceof QueryValidationError
        ? error.message
        : "Enter a valid train number.";
    throw new RailRadarServiceError("INVALID_TRAIN_NUMBER", 400, message);
  }

  assertQuotaAndRateLimits(params.clientKey ?? "untrusted:direct", quotaState, currentTime);

  const cacheKey = buildRouteCacheKey(trainNumber);
  const cachedRoute = quotaState.routeCache.get(cacheKey, currentTime);
  if (cachedRoute !== undefined) {
    return {
      ...cachedRoute,
      cached: true,
    };
  }

  const existingInFlight = quotaState.routeInFlight.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  assertUpstreamBudgetAvailable(quotaState, currentTime);
  const baseUrl = resolveBaseUrl(deps.baseUrl);

  const upstreamPromise = (async (): Promise<TrainRouteGeometryResponse> => {
    const url = new URL(
      `/v1/trains/${encodeURIComponent(trainNumber)}/route`,
      baseUrl
    );
    url.searchParams.set("format", "geojson");
    url.searchParams.set("stops", "true");

    const { payload, responseTime } = await performRailRadarGet(url, deps, quotaState);

    try {
      const parsedRoute = parseRailRadarRouteResponse(payload, trainNumber);
      quotaState.routeCache.set(cacheKey, parsedRoute, responseTime);
      return parsedRoute;
    } catch (error) {
      if (error instanceof UpstreamSchemaError) {
        throw new RailRadarServiceError(
          "INVALID_UPSTREAM_RESPONSE",
          502,
          "Received an unexpected route geometry format from RailRadar."
        );
      }
      throw error;
    }
  })();

  quotaState.routeInFlight.set(cacheKey, upstreamPromise);

  try {
    return await upstreamPromise;
  } finally {
    quotaState.routeInFlight.delete(cacheKey);
  }
}
