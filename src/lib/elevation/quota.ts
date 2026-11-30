import type { QuotaStoreBackend } from "../quota-store";
import { BoundedTTLCache, SlidingWindowRateLimiter } from "../railradar/quota";
import type { ElevationProfileResponse } from "./types";

const DEFAULT_ELEVATION_CACHE_MAX_ENTRIES = 40;
const DEFAULT_ELEVATION_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // Static terrain cache (24h)
const DEFAULT_ELEVATION_RATE_LIMIT_MAX_REQUESTS = 15;
const DEFAULT_ELEVATION_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const DEFAULT_OPENTOPO_DEV_BUDGET_LIMIT = 12;

export interface ElevationQuotaState {
  readonly cache: BoundedTTLCache<ElevationProfileResponse>;
  readonly inFlight: Map<string, Promise<ElevationProfileResponse>>;
  readonly rateLimiter: SlidingWindowRateLimiter;
  readonly globalRateLimiter: SlidingWindowRateLimiter;
  activeUpstreamProfiles: number;
  upstreamCallsCount: number;
  readonly devBudgetLimit: number | null;
  readonly sharedBackend?: QuotaStoreBackend | null;
}

function resolveOpenTopoDevBudgetLimit(): number | null {
  const configured = process.env.OPENTOPOGRAPHY_DEV_BUDGET;
  if (configured) {
    const parsed = Number.parseInt(configured, 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }

  return process.env.NODE_ENV === "production"
    ? null
    : DEFAULT_OPENTOPO_DEV_BUDGET_LIMIT;
}

export function createElevationQuotaState(options?: {
  readonly maxCacheEntries?: number;
  readonly cacheTtlMs?: number;
  readonly maxRateLimitRequests?: number;
  readonly rateLimitWindowMs?: number;
  readonly devBudgetLimit?: number | null;
  readonly sharedBackend?: QuotaStoreBackend | null;
}): ElevationQuotaState {
  return {
    cache: new BoundedTTLCache<ElevationProfileResponse>(
      options?.maxCacheEntries ?? DEFAULT_ELEVATION_CACHE_MAX_ENTRIES,
      options?.cacheTtlMs ?? DEFAULT_ELEVATION_CACHE_TTL_MS
    ),
    inFlight: new Map<string, Promise<ElevationProfileResponse>>(),
    rateLimiter: new SlidingWindowRateLimiter(
      options?.maxRateLimitRequests ?? DEFAULT_ELEVATION_RATE_LIMIT_MAX_REQUESTS,
      options?.rateLimitWindowMs ?? DEFAULT_ELEVATION_RATE_LIMIT_WINDOW_MS
    ),
    globalRateLimiter: new SlidingWindowRateLimiter(
      Math.max(30, (options?.maxRateLimitRequests ?? DEFAULT_ELEVATION_RATE_LIMIT_MAX_REQUESTS) * 2),
      options?.rateLimitWindowMs ?? DEFAULT_ELEVATION_RATE_LIMIT_WINDOW_MS,
      1
    ),
    activeUpstreamProfiles: 0,
    upstreamCallsCount: 0,
    devBudgetLimit:
      options?.devBudgetLimit !== undefined
        ? options.devBudgetLimit
        : resolveOpenTopoDevBudgetLimit(),
    sharedBackend: options?.sharedBackend,
  };
}

declare global {
  var __railgaadiElevationQuotaState: ElevationQuotaState | undefined;
}

/**
 * Process-wide singleton holding static DEM profile caches and OpenTopography request caps.
 */
export function getSharedElevationQuotaState(): ElevationQuotaState {
  if (typeof window !== "undefined") {
    throw new Error("Elevation quota state cannot be accessed in the browser.");
  }

  if (!globalThis.__railgaadiElevationQuotaState) {
    globalThis.__railgaadiElevationQuotaState = createElevationQuotaState();
  }

  return globalThis.__railgaadiElevationQuotaState;
}

export function buildElevationCacheKey(params: {
  readonly geometryRevision: string;
  readonly dataset: string;
  /** DEM dataset release/version identifier when available from provider/spec. */
  readonly datasetVersion?: string;
  readonly samplingIntervalKm: number;
  readonly algorithmVersion: string;
  /**
   * Interpolation method is part of cache identity: bilinear and nearest produce
   * different elevation values from the same raster so they must not share entries.
   */
  readonly samplingMethod: string;
}): string {
  const versionPart = params.datasetVersion?.trim() || "default";
  return `${params.geometryRevision}::${params.dataset}@${versionPart}::${params.samplingIntervalKm.toFixed(2)}::${params.algorithmVersion}::${params.samplingMethod}`;
}
