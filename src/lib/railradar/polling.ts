import type { JourneyPollingConfig } from "./types";

const DEFAULT_LIVE_CACHE_TTL_MS = 120_000; // 2 minutes
const DEFAULT_MANUAL_REFRESH_COOLDOWN_MS = 30_000; // 30 seconds
const DEFAULT_POLLING_INTERVAL_MS = 60_000;

/**
 * Returns polling configuration.
 * Automatic background polling remains disabled during Sandbox development
 * unless explicitly enabled for a higher-allowance environment.
 */
export function getJourneyPollingConfig(): JourneyPollingConfig {
  const isEnabled =
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PUBLIC_RAILRADAR_AUTO_POLLING === "true";

  return {
    enabled: isEnabled,
    intervalMs: isEnabled ? DEFAULT_POLLING_INTERVAL_MS : null,
    manualRefreshCooldownMs: DEFAULT_MANUAL_REFRESH_COOLDOWN_MS,
  };
}

export const RAILRADAR_CACHE_CONFIG = {
  liveCacheTtlMs: DEFAULT_LIVE_CACHE_TTL_MS,
  manualRefreshCooldownMs: DEFAULT_MANUAL_REFRESH_COOLDOWN_MS,
} as const;
