import { BoundedCooldownMap, type QuotaStoreBackend } from "../quota-store";
import { SlidingWindowRateLimiter } from "../railradar/quota";
import type { GeoCoordinate } from "../railradar/types";
import type {
  NormalizedWeatherMeasurement,
  OpenWeatherForecastSeries,
} from "./types";

export const DEFAULT_WEATHER_CURRENT_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_WEATHER_FORECAST_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_WEATHER_STALE_GRACE_MS = 60 * 60 * 1000; // Up to 60m stale fallback on refresh failure
export const DEFAULT_WEATHER_COOLDOWN_MS = 60 * 1000; // 60 seconds manual refresh cooldown per journey
const DEFAULT_WEATHER_CACHE_MAX_ENTRIES = 120;
const DEFAULT_WEATHER_CLIENT_RATE_MAX = 20;
const DEFAULT_WEATHER_CLIENT_RATE_WINDOW_MS = 60 * 1000;
const DEFAULT_OPENWEATHER_MINUTE_CAP = 50; // Safely below OpenWeather 60 calls/min free cap
const DEFAULT_OPENWEATHER_DEV_BUDGET = 12;

export interface StaleAwareCacheEntry<T> {
  readonly value: T;
  readonly cachedAtMs: number;
  readonly freshUntilMs: number;
  readonly staleUntilMs: number;
}

/**
 * Bounded LRU cache supporting separate fresh TTL and temporary stale fallback retention
 * so partial/transient provider failures preserve prior valid weather with `isStale: true`.
 */
export class WeatherCacheStore<T> {
  private readonly map = new Map<string, StaleAwareCacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly freshTtlMs: number;
  private readonly staleGraceMs: number;

  constructor(
    maxEntries = DEFAULT_WEATHER_CACHE_MAX_ENTRIES,
    freshTtlMs = DEFAULT_WEATHER_CURRENT_TTL_MS,
    staleGraceMs = DEFAULT_WEATHER_STALE_GRACE_MS
  ) {
    this.maxEntries = maxEntries;
    this.freshTtlMs = freshTtlMs;
    this.staleGraceMs = staleGraceMs;
  }

  getFresh(key: string, now = Date.now()): T | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      return undefined;
    }
    if (now >= entry.staleUntilMs) {
      this.map.delete(key);
      return undefined;
    }
    if (now >= entry.freshUntilMs) {
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  getStaleFallback(key: string, now = Date.now()): T | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      return undefined;
    }
    if (now >= entry.staleUntilMs) {
      this.map.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, now = Date.now()): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, {
      value,
      cachedAtMs: now,
      freshUntilMs: now + this.freshTtlMs,
      staleUntilMs: now + this.freshTtlMs + this.staleGraceMs,
    });
  }

  get size(): number {
    return this.map.size;
  }
}

export interface WeatherQuotaState {
  readonly currentCache: WeatherCacheStore<NormalizedWeatherMeasurement>;
  readonly forecastCache: WeatherCacheStore<OpenWeatherForecastSeries>;
  readonly inFlightCurrent: Map<string, Promise<NormalizedWeatherMeasurement>>;
  readonly inFlightForecast: Map<string, Promise<OpenWeatherForecastSeries>>;
  readonly clientRateLimiter: SlidingWindowRateLimiter;
  readonly globalProviderMinuteLimiter: SlidingWindowRateLimiter;
  readonly journeyRefreshCooldowns: BoundedCooldownMap;
  upstreamCallsCount: number;
  readonly devBudgetLimit: number | null;
  readonly sharedBackend?: QuotaStoreBackend | null;
}

export function resolveConfiguredTtlMs(envName: string, fallbackMs: number): number {
  const raw = process.env[envName];
  if (raw) {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (Number.isInteger(parsed) && parsed >= 10_000 && parsed <= 24 * 60 * 60 * 1000) {
      return parsed;
    }
  }
  return fallbackMs;
}

function resolveOpenWeatherDevBudgetLimit(): number | null {
  const configured = process.env.OPENWEATHER_DEV_BUDGET;
  if (configured) {
    const parsed = Number.parseInt(configured.trim(), 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return process.env.NODE_ENV === "production" ? null : DEFAULT_OPENWEATHER_DEV_BUDGET;
}

export function createWeatherQuotaState(options?: {
  readonly currentTtlMs?: number;
  readonly forecastTtlMs?: number;
  readonly staleGraceMs?: number;
  readonly maxEntries?: number;
  readonly devBudgetLimit?: number | null;
  readonly sharedBackend?: QuotaStoreBackend | null;
}): WeatherQuotaState {
  const currentTtl =
    options?.currentTtlMs ??
    resolveConfiguredTtlMs("OPENWEATHER_CURRENT_TTL_MS", DEFAULT_WEATHER_CURRENT_TTL_MS);
  const forecastTtl =
    options?.forecastTtlMs ??
    resolveConfiguredTtlMs("OPENWEATHER_FORECAST_TTL_MS", DEFAULT_WEATHER_FORECAST_TTL_MS);

  return {
    currentCache: new WeatherCacheStore<NormalizedWeatherMeasurement>(
      options?.maxEntries ?? DEFAULT_WEATHER_CACHE_MAX_ENTRIES,
      currentTtl,
      options?.staleGraceMs ?? DEFAULT_WEATHER_STALE_GRACE_MS
    ),
    forecastCache: new WeatherCacheStore<OpenWeatherForecastSeries>(
      options?.maxEntries ?? DEFAULT_WEATHER_CACHE_MAX_ENTRIES,
      forecastTtl,
      options?.staleGraceMs ?? DEFAULT_WEATHER_STALE_GRACE_MS
    ),
    inFlightCurrent: new Map(),
    inFlightForecast: new Map(),
    clientRateLimiter: new SlidingWindowRateLimiter(
      DEFAULT_WEATHER_CLIENT_RATE_MAX,
      DEFAULT_WEATHER_CLIENT_RATE_WINDOW_MS
    ),
    globalProviderMinuteLimiter: new SlidingWindowRateLimiter(
      DEFAULT_OPENWEATHER_MINUTE_CAP,
      60 * 1000
    ),
    journeyRefreshCooldowns: new BoundedCooldownMap(500),
    upstreamCallsCount: 0,
    devBudgetLimit:
      options?.devBudgetLimit !== undefined
        ? options.devBudgetLimit
        : resolveOpenWeatherDevBudgetLimit(),
    sharedBackend: options?.sharedBackend,
  };
}

declare global {
  var __railgaadiWeatherQuotaState: WeatherQuotaState | undefined;
}

/**
 * Shared server-only singleton holding bounded current-weather & 3h-forecast caches
 * and OpenWeather rate/budget guards.
 */
export function getSharedWeatherQuotaState(): WeatherQuotaState {
  if (typeof window !== "undefined") {
    throw new Error("Weather quota state cannot be accessed in the browser.");
  }
  if (!globalThis.__railgaadiWeatherQuotaState) {
    globalThis.__railgaadiWeatherQuotaState = createWeatherQuotaState();
  }
  return globalThis.__railgaadiWeatherQuotaState;
}

/**
 * Spatial grid key rounding coordinates to `0.02°` (~2.2 km) so spatially proximate
 * stations and updated train ETAs reuse the same cached weather series independently of train ID.
 */
export function buildWeatherSpatialKey(coords: GeoCoordinate): string {
  const latBucket = (Math.round(coords.lat * 50) / 50).toFixed(2);
  const lngBucket = (Math.round(coords.lng * 50) / 50).toFixed(2);
  return `wx_${latBucket}_${lngBucket}`;
}
