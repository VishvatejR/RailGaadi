import { BoundedCooldownMap, type QuotaStoreBackend } from "../quota-store";
import { RAILRADAR_CACHE_CONFIG } from "./polling";
import type {
  StaticRouteContext,
  TrainJourneyResponse,
  TrainRouteGeometryResponse,
  TrainSearchResult,
} from "./types";

const DEFAULT_CACHE_MAX_ENTRIES = 100;
const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 10;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const DEFAULT_RATE_LIMIT_MAX_CLIENTS = 500;
const DEFAULT_DEV_BUDGET_LIMIT = 20;

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAt: number;
}

/**
 * Bounded LRU + TTL cache using Map insertion order.
 */
export class BoundedTTLCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(
    maxEntries = DEFAULT_CACHE_MAX_ENTRIES,
    ttlMs = DEFAULT_CACHE_TTL_MS
  ) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  get(key: string, now = Date.now()): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }

    if (now >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }

    // Refresh recency order on hit.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, now = Date.now(), ttlOverrideMs?: number): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }

    const effectiveTtlMs =
      ttlOverrideMs !== undefined && Number.isFinite(ttlOverrideMs) && ttlOverrideMs > 0
        ? Math.min(this.ttlMs, ttlOverrideMs)
        : this.ttlMs;

    this.entries.set(key, {
      value,
      expiresAt: now + effectiveTtlMs,
    });
  }

  get size(): number {
    return this.entries.size;
  }
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

/**
 * Per-client sliding window rate limiter with bounded client tracking.
 */
export class SlidingWindowRateLimiter {
  private readonly hitsByClient = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxClients: number;

  constructor(
    maxRequests = DEFAULT_RATE_LIMIT_MAX_REQUESTS,
    windowMs = DEFAULT_RATE_LIMIT_WINDOW_MS,
    maxClients = DEFAULT_RATE_LIMIT_MAX_CLIENTS
  ) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.maxClients = maxClients;
  }

  consume(clientKey: string, now = Date.now()): RateLimitResult {
    const windowStart = now - this.windowMs;
    const existing = this.hitsByClient.get(clientKey) ?? [];
    const activeHits = existing.filter((timestamp) => timestamp > windowStart);

    if (activeHits.length >= this.maxRequests) {
      const oldestActive = activeHits[0] ?? now;
      const retryAfterMs = Math.max(1000, oldestActive + this.windowMs - now);
      this.hitsByClient.set(clientKey, activeHits);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    if (!this.hitsByClient.has(clientKey) && this.hitsByClient.size >= this.maxClients) {
      const oldestClient = this.hitsByClient.keys().next().value;
      if (oldestClient !== undefined) {
        this.hitsByClient.delete(oldestClient);
      }
    }

    activeHits.push(now);
    this.hitsByClient.delete(clientKey);
    this.hitsByClient.set(clientKey, activeHits);

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - activeHits.length),
      retryAfterSeconds: 0,
    };
  }
}

export const DEFAULT_STATIC_ROUTE_CONTEXT_TTL_MS = 60 * 60 * 1000; // 60 minutes

export interface RailRadarQuotaState {
  readonly cache: BoundedTTLCache<readonly TrainSearchResult[]>;
  readonly inFlight: Map<string, Promise<readonly TrainSearchResult[]>>;
  readonly liveCache: BoundedTTLCache<TrainJourneyResponse>;
  readonly liveInFlight: Map<string, Promise<TrainJourneyResponse>>;
  readonly staticRouteContextCache: BoundedTTLCache<StaticRouteContext>;
  readonly staticRouteContextTtlMs: number;
  readonly routeCache: BoundedTTLCache<TrainRouteGeometryResponse>;
  readonly routeInFlight: Map<string, Promise<TrainRouteGeometryResponse>>;
  readonly manualRefreshCooldowns: BoundedCooldownMap;
  readonly failureBackoffUntil: BoundedCooldownMap;
  readonly rateLimiter: SlidingWindowRateLimiter;
  readonly globalRateLimiter: SlidingWindowRateLimiter;
  upstreamCallsCount: number;
  readonly devBudgetLimit: number | null;
  upstreamMinuteBlockedUntil: number;
  upstreamMonthlyExhausted: boolean;
  readonly sharedBackend?: QuotaStoreBackend | null;
}

function resolveDevBudgetLimit(): number | null {
  const configured = process.env.RAILRADAR_DEV_BUDGET;
  if (configured) {
    const parsed = Number.parseInt(configured, 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }

  return process.env.NODE_ENV === "production" ? null : DEFAULT_DEV_BUDGET_LIMIT;
}

export function createQuotaState(options?: {
  maxCacheEntries?: number;
  cacheTtlMs?: number;
  liveCacheTtlMs?: number;
  staticContextTtlMs?: number;
  maxRateLimitRequests?: number;
  maxGlobalRateLimitRequests?: number;
  rateLimitWindowMs?: number;
  devBudgetLimit?: number | null;
  sharedBackend?: QuotaStoreBackend | null;
}): RailRadarQuotaState {
  const perClientMax = options?.maxRateLimitRequests ?? DEFAULT_RATE_LIMIT_MAX_REQUESTS;
  const globalMax =
    options?.maxGlobalRateLimitRequests ?? Math.max(30, perClientMax * 3);
  const staticContextTtlMs =
    options?.staticContextTtlMs ?? options?.cacheTtlMs ?? DEFAULT_STATIC_ROUTE_CONTEXT_TTL_MS;
  return {
    cache: new BoundedTTLCache<readonly TrainSearchResult[]>(
      options?.maxCacheEntries,
      options?.cacheTtlMs
    ),
    inFlight: new Map<string, Promise<readonly TrainSearchResult[]>>(),
    liveCache: new BoundedTTLCache<TrainJourneyResponse>(
      options?.maxCacheEntries,
      options?.liveCacheTtlMs ?? RAILRADAR_CACHE_CONFIG.liveCacheTtlMs
    ),
    liveInFlight: new Map<string, Promise<TrainJourneyResponse>>(),
    staticRouteContextCache: new BoundedTTLCache<StaticRouteContext>(
      options?.maxCacheEntries,
      staticContextTtlMs
    ),
    staticRouteContextTtlMs: staticContextTtlMs,
    routeCache: new BoundedTTLCache<TrainRouteGeometryResponse>(
      options?.maxCacheEntries,
      options?.cacheTtlMs ?? DEFAULT_STATIC_ROUTE_CONTEXT_TTL_MS
    ),
    routeInFlight: new Map<string, Promise<TrainRouteGeometryResponse>>(),
    manualRefreshCooldowns: new BoundedCooldownMap(500),
    failureBackoffUntil: new BoundedCooldownMap(500),
    rateLimiter: new SlidingWindowRateLimiter(
      options?.maxRateLimitRequests,
      options?.rateLimitWindowMs
    ),
    globalRateLimiter: new SlidingWindowRateLimiter(
      globalMax,
      options?.rateLimitWindowMs,
      1
    ),
    upstreamCallsCount: 0,
    devBudgetLimit:
      options?.devBudgetLimit !== undefined
        ? options.devBudgetLimit
        : resolveDevBudgetLimit(),
    upstreamMinuteBlockedUntil: 0,
    upstreamMonthlyExhausted: false,
    sharedBackend: options?.sharedBackend,
  };
}

declare global {
  var __railgaadiRailRadarQuotaState: RailRadarQuotaState | undefined;
}

/**
 * Returns a process-wide singleton persisted across Next.js dev HMR reloads
 * so shared upstream request budgets and caches persist across all RailRadar endpoints.
 */
export function getSharedQuotaState(): RailRadarQuotaState {
  if (typeof window !== "undefined") {
    throw new Error("RailRadar quota state cannot be accessed in the browser.");
  }

  if (!globalThis.__railgaadiRailRadarQuotaState) {
    globalThis.__railgaadiRailRadarQuotaState = createQuotaState();
  }

  return globalThis.__railgaadiRailRadarQuotaState;
}

export function buildSearchCacheKey(query: string, limit: number): string {
  return `${query.toLowerCase()}::${limit}`;
}

export function buildLiveCacheKey(trainNumber: string, departureDate: string): string {
  return `${trainNumber.trim().toUpperCase()}::${departureDate}`;
}

export function buildRouteCacheKey(trainNumber: string): string {
  return `${trainNumber.trim().toUpperCase()}::route`;
}

export function buildStaticRouteContextKey(
  trainNumber: string,
  departureDate: string
): string {
  return `${trainNumber.trim().toUpperCase()}::${departureDate}::static-context`;
}
