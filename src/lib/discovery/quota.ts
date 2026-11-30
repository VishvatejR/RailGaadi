import { BoundedCooldownMap, type QuotaStoreBackend } from "../quota-store";
import { BoundedTTLCache, SlidingWindowRateLimiter } from "../railradar/quota";
import {
  DISCOVERY_SCHEMA_VERSION,
  type DiscoveredGeoFeature,
  type DiscoveryPipelineDiagnostics,
  type DiscoveryQueryStrategy,
} from "./types";

export const DEFAULT_DISCOVERY_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours static OSM cache
export const DEFAULT_DISCOVERY_COOLDOWN_MS = 60 * 1000; // 60s manual refresh cooldown per section
const DEFAULT_DISCOVERY_CACHE_MAX_ENTRIES = 60;
const DEFAULT_DISCOVERY_CLIENT_RATE_MAX = 15;
const DEFAULT_DISCOVERY_CLIENT_RATE_WINDOW_MS = 60 * 1000;
const DEFAULT_OVERPASS_DEV_BUDGET = 4;

export interface CachedStaticDiscoveryResult {
  readonly cachedAtIso: string;
  readonly osmDataTimestampIso: string | null;
  readonly providerEndpointLabel: string;
  readonly copyrightNotice: string | null;
  readonly remark: string | null;
  readonly remarkIndicatesIncomplete: boolean;
  readonly features: readonly DiscoveredGeoFeature[];
  readonly diagnostics: DiscoveryPipelineDiagnostics;
}

export interface DiscoveryQuotaState {
  readonly cache: BoundedTTLCache<CachedStaticDiscoveryResult>;
  readonly inFlight: Map<string, Promise<CachedStaticDiscoveryResult>>;
  readonly clientRateLimiter: SlidingWindowRateLimiter;
  readonly globalRateLimiter: SlidingWindowRateLimiter;
  readonly lastManualFetchAtByKey: BoundedCooldownMap;
  activeUpstreamCount: number;
  upstreamCallsCount: number;
  readonly devBudgetLimit: number | null;
  readonly sharedBackend?: QuotaStoreBackend | null;
}

function resolveOverpassDevBudgetLimit(): number | null {
  const configured = process.env.OVERPASS_DEV_BUDGET;
  if (configured) {
    const parsed = Number.parseInt(configured, 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return process.env.NODE_ENV === "production" ? null : DEFAULT_OVERPASS_DEV_BUDGET;
}

export function createDiscoveryQuotaState(options?: {
  readonly maxCacheEntries?: number;
  readonly cacheTtlMs?: number;
  readonly clientRateMax?: number;
  readonly clientRateWindowMs?: number;
  readonly devBudgetLimit?: number | null;
  readonly sharedBackend?: QuotaStoreBackend | null;
}): DiscoveryQuotaState {
  return {
    cache: new BoundedTTLCache<CachedStaticDiscoveryResult>(
      options?.maxCacheEntries ?? DEFAULT_DISCOVERY_CACHE_MAX_ENTRIES,
      options?.cacheTtlMs ?? DEFAULT_DISCOVERY_CACHE_TTL_MS
    ),
    inFlight: new Map<string, Promise<CachedStaticDiscoveryResult>>(),
    clientRateLimiter: new SlidingWindowRateLimiter(
      options?.clientRateMax ?? DEFAULT_DISCOVERY_CLIENT_RATE_MAX,
      options?.clientRateWindowMs ?? DEFAULT_DISCOVERY_CLIENT_RATE_WINDOW_MS
    ),
    globalRateLimiter: new SlidingWindowRateLimiter(
      Math.max(30, (options?.clientRateMax ?? DEFAULT_DISCOVERY_CLIENT_RATE_MAX) * 2),
      options?.clientRateWindowMs ?? DEFAULT_DISCOVERY_CLIENT_RATE_WINDOW_MS,
      1
    ),
    lastManualFetchAtByKey: new BoundedCooldownMap(500),
    activeUpstreamCount: 0,
    upstreamCallsCount: 0,
    devBudgetLimit:
      options?.devBudgetLimit !== undefined
        ? options.devBudgetLimit
        : resolveOverpassDevBudgetLimit(),
    sharedBackend: options?.sharedBackend,
  };
}

declare global {
  var __railgaadiDiscoveryQuotaState: DiscoveryQuotaState | undefined;
}

export function getSharedDiscoveryQuotaState(): DiscoveryQuotaState {
  if (typeof window !== "undefined") {
    throw new Error("Discovery quota state cannot be accessed in browser code.");
  }
  if (!globalThis.__railgaadiDiscoveryQuotaState) {
    globalThis.__railgaadiDiscoveryQuotaState = createDiscoveryQuotaState();
  }
  return globalThis.__railgaadiDiscoveryQuotaState;
}

/**
 * Builds static discovery cache identity strictly from immutable corridor geometry & query scope,
 * ensuring distinct sections and strategies remain isolated while dynamic telemetry never busts cache.
 */
export function buildDiscoveryCacheKey(params: {
  readonly geometryFingerprint: string;
  readonly sectionIndex: number;
  readonly effectiveRadiusMeters: number;
  readonly categoriesKey: string;
  readonly providerHost: string;
  readonly strategy?: DiscoveryQueryStrategy;
  readonly schemaVersion?: string;
}): string {
  const version = params.schemaVersion ?? DISCOVERY_SCHEMA_VERSION;
  const strategy = params.strategy ?? "compact-bbox";
  return `${params.geometryFingerprint}::S${params.sectionIndex}::${strategy}::R${params.effectiveRadiusMeters}::C[${params.categoriesKey}]::${params.providerHost}::${version}`;
}
