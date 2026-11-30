import crypto from "node:crypto";

/**
 * Shared authoritative quota store contract & bounded process-local helpers.
 *
 * Architectural boundaries:
 * - When no external atomic backend is registered/configured, quota enforcement runs
 *   strictly in process-local memory (`isDurable: false`).
 * - `src/lib/quota-upstash.ts` provides a single-region Upstash Redis REST adapter
 *   with atomic Lua reservation scripts (`reserveUpstreamDispatch`, `recordProviderRestriction`,
 *   `rolloverAccountingPeriod`, `initializeAccountingPeriod`).
 * - Adapter readiness is distinct from deployed verification and production licensing approval:
 *   `src/lib/policy.ts` requires explicit deployed verification (`QUOTA_STORE_DEPLOYED_VERIFIED=1`)
 *   plus provider licensing/compliance switches before enabling public live routes.
 */

export type QuotaProviderId =
  | "railradar"
  | "opentopography"
  | "openweather"
  | "overpass";

export interface ProviderAccountingPeriodConfig {
  readonly periodId: string;
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  readonly limit: number;
  /** When true, missing initialization markers in external storage fail closed. */
  readonly requireInitialized: boolean;
}

export interface UpstreamShortWindowConfig {
  readonly maxRequests: number;
  readonly windowMs: number;
}

export interface UpstreamDispatchReservationRequest {
  readonly provider: QuotaProviderId;
  readonly accountScope: string;
  readonly units: number;
  readonly period: ProviderAccountingPeriodConfig;
  readonly shortWindow: UpstreamShortWindowConfig | null;
  readonly nowMs: number;
  readonly entityCooldown?: {
    readonly key: string;
    readonly minIntervalMs: number;
  };
}

export type UpstreamReservationDenyReason =
  | "provider-blocked"
  | "period-exhausted"
  | "short-window-exceeded"
  | "cooldown-active"
  | "period-uninitialized"
  | "period-expired"
  | "invalid-request"
  | "store-unavailable";

export type UpstreamDispatchReservationResult =
  | {
      readonly allowed: true;
      readonly periodCount: number;
      readonly periodRemaining: number;
      readonly shortWindowCount: number;
    }
  | {
      readonly allowed: false;
      readonly reason: UpstreamReservationDenyReason;
      readonly retryAfterSeconds?: number;
      readonly blockedUntilMs?: number;
      readonly blocksIndefinitely?: boolean;
      readonly message: string;
    };

export interface ProviderRestrictionRecordRequest {
  readonly provider: QuotaProviderId;
  readonly accountScope: string;
  readonly periodId: string;
  readonly nowMs: number;
  readonly blockedUntilMs?: number;
  readonly blocksIndefinitely?: boolean;
  readonly markPeriodExhausted?: boolean;
}

export interface AccountingPeriodRolloverRequest {
  readonly provider: QuotaProviderId;
  readonly accountScope: string;
  readonly previousPeriod: ProviderAccountingPeriodConfig;
  readonly nextPeriod: ProviderAccountingPeriodConfig;
  readonly nowMs: number;
  readonly mode: "scheduled-rollover" | "authorized-reconciliation";
  readonly startingCount?: number;
}

export interface AccountingPeriodRolloverResult {
  readonly rolledOver: boolean;
  readonly alreadyRolledOver: boolean;
  readonly previousFinalCount: number;
  readonly activePeriodId: string;
  readonly ledgerEntryRecorded: boolean;
}

export class QuotaStoreFailureError extends Error {
  readonly code:
    | "QUOTA_STORE_UNCONFIGURED"
    | "QUOTA_STORE_AUTH_ERROR"
    | "QUOTA_STORE_RATE_LIMITED"
    | "QUOTA_STORE_CAPACITY_EXCEEDED"
    | "QUOTA_STORE_TIMEOUT"
    | "QUOTA_STORE_CORRUPTED"
    | "QUOTA_STORE_UNAVAILABLE";
  readonly retryable = false;

  constructor(
    code: QuotaStoreFailureError["code"],
    message: string
  ) {
    super(message);
    this.name = "QuotaStoreFailureError";
    this.code = code;
  }
}

export interface QuotaStoreBackend {
  readonly isDurable: boolean;
  readonly kind: "process-local-memory" | "external-atomic";
  readonly implementationStage?: "adapter-implemented" | "deployed-store-verified";
  consumeRateLimit(params: {
    readonly scope: string;
    readonly key: string;
    readonly maxRequests: number;
    readonly windowMs: number;
    readonly nowMs: number;
  }): Promise<{
    readonly allowed: boolean;
    readonly remaining: number;
    readonly retryAfterSeconds: number;
  }>;
  incrementUpstreamBudget(params: {
    readonly provider: QuotaProviderId;
    readonly periodKey: string;
    readonly limit: number;
  }): Promise<{
    readonly allowed: boolean;
    readonly count: number;
  }>;
  getCooldownUntil(scope: string, key: string, nowMs: number): Promise<number | null>;
  setCooldownUntil(scope: string, key: string, untilMs: number): Promise<void>;
  reserveUpstreamDispatch?(
    params: UpstreamDispatchReservationRequest
  ): Promise<UpstreamDispatchReservationResult>;
  recordProviderRestriction?(
    params: ProviderRestrictionRecordRequest
  ): Promise<void>;
  rolloverAccountingPeriod?(
    params: AccountingPeriodRolloverRequest
  ): Promise<AccountingPeriodRolloverResult>;
  initializeAccountingPeriod?(params: {
    readonly provider: QuotaProviderId;
    readonly accountScope: string;
    readonly period: ProviderAccountingPeriodConfig;
    readonly initialCount: number;
    readonly nowMs: number;
  }): Promise<void>;
  readSharedJourneyContext?(params: {
    readonly liveKey: string;
    readonly staticKey: string;
  }): Promise<{
    readonly liveRaw: string | null;
    readonly staticRaw: string | null;
  }>;
  writeSharedJourneyContext?(params: {
    readonly liveKey: string;
    readonly liveJson: string;
    readonly liveTtlMs: number;
    readonly staticKey: string;
    readonly staticJson: string;
    readonly staticTtlMs: number;
  }): Promise<void>;
}

const PROCESS_LOCAL_BACKEND_INFO = Object.freeze({
  isDurable: false as const,
  kind: "process-local-memory" as const,
  implementationStage: "process-local-only" as const,
});

let registeredDurableBackend: QuotaStoreBackend | null = null;

/**
 * Registers an external shared atomic quota backend.
 * Refuses registration unless the adapter explicitly implements durable external semantics.
 */
export function registerDurableQuotaStoreBackend(backend: QuotaStoreBackend | null): void {
  if (typeof window !== "undefined") {
    throw new Error("Quota store backends cannot be registered in the browser.");
  }
  if (backend !== null && (!backend.isDurable || backend.kind !== "external-atomic")) {
    throw new Error("Refusing to register a non-durable quota store backend.");
  }
  registeredDurableBackend = backend;
}

export function getRegisteredDurableQuotaStoreBackend(): QuotaStoreBackend | null {
  if (typeof window !== "undefined") {
    throw new Error("Quota store backends cannot be accessed in the browser.");
  }
  return registeredDurableBackend;
}

export function getQuotaStoreBackendInfo(): {
  readonly isDurable: boolean;
  readonly kind: "process-local-memory" | "external-atomic";
  readonly implementationStage: "process-local-only" | "adapter-implemented" | "deployed-store-verified";
} {
  if (typeof window !== "undefined") {
    throw new Error("Quota store state cannot be inspected in the browser.");
  }
  if (registeredDurableBackend) {
    return {
      isDurable: registeredDurableBackend.isDurable,
      kind: registeredDurableBackend.kind,
      implementationStage:
        registeredDurableBackend.implementationStage ?? "adapter-implemented",
    };
  }
  return PROCESS_LOCAL_BACKEND_INFO;
}

const ACCOUNT_ID_REGEX = /^[A-Za-z0-9_.-]{1,40}$/;

/**
 * Returns true when an explicit, non-secret `*_ACCOUNT_ID` environment variable is
 * configured for the provider so quota scopes remain stable across credential rotation.
 */
export function hasStableProviderAccountScope(provider: QuotaProviderId): boolean {
  const configuredAccount = process.env[`${provider.toUpperCase()}_ACCOUNT_ID`]?.trim();
  return Boolean(configuredAccount && ACCOUNT_ID_REGEX.test(configuredAccount));
}

/**
 * Derives a non-secret account scope identifier from a configured account ID or (in
 * non-production environments) a provider credential hash so shared provider accounts
 * aggregate quota reliably. Production requires explicit `*_ACCOUNT_ID` so credential
 * rotation never splits or resets active quota counters.
 */
export function deriveProviderAccountScope(
  provider: QuotaProviderId,
  apiKeyOrAccount?: string | null,
  options?: { readonly requireExplicitInProduction?: boolean }
): string {
  const configuredAccount = process.env[`${provider.toUpperCase()}_ACCOUNT_ID`]?.trim();
  if (configuredAccount && ACCOUNT_ID_REGEX.test(configuredAccount)) {
    return `${provider}:${configuredAccount}`;
  }
  const enforceExplicit =
    options?.requireExplicitInProduction ?? process.env.NODE_ENV === "production";
  if (enforceExplicit) {
    throw new QuotaStoreFailureError(
      "QUOTA_STORE_UNCONFIGURED",
      `Explicit stable ${provider.toUpperCase()}_ACCOUNT_ID is required in production so API key rotation never splits quota namespaces.`
    );
  }
  const secret = apiKeyOrAccount?.trim();
  if (!secret) {
    return `${provider}:default`;
  }
  const digest = crypto.createHash("sha256").update(`${provider}:${secret}`).digest("hex").slice(0, 12);
  return `${provider}:key_${digest}`;
}

export function validateAccountingPeriodConfig(
  period: ProviderAccountingPeriodConfig
): string | null {
  if (!period.periodId || !/^[A-Za-z0-9:_-]{1,64}$/.test(period.periodId)) {
    return "Invalid accounting period identifier.";
  }
  if (
    !Number.isFinite(period.startsAtMs) ||
    !Number.isFinite(period.endsAtMs) ||
    period.endsAtMs <= period.startsAtMs
  ) {
    return "Accounting period start/end timestamps are missing, malformed, or inverted.";
  }
  if (!Number.isInteger(period.limit) || period.limit <= 0) {
    return "Accounting period request limit must be a positive integer.";
  }
  return null;
}

export function validateNonOverlappingAccountingPeriods(
  previousPeriod: ProviderAccountingPeriodConfig,
  nextPeriod: ProviderAccountingPeriodConfig
): string | null {
  const errPrev = validateAccountingPeriodConfig(previousPeriod);
  if (errPrev) return errPrev;
  const errNext = validateAccountingPeriodConfig(nextPeriod);
  if (errNext) return errNext;
  if (previousPeriod.periodId === nextPeriod.periodId) {
    return "Next accounting period must have a distinct periodId.";
  }
  if (nextPeriod.startsAtMs < previousPeriod.endsAtMs) {
    return "Accounting periods must not overlap (next.startsAtMs < previous.endsAtMs).";
  }
  return null;
}

function parseIsoMsOrNull(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

const RATE_LIMIT_MAX_UPPER_BOUND = 1000;
const RATE_LIMIT_MIN_WINDOW_MS = 1000;
const RATE_LIMIT_MAX_WINDOW_MS = 3_600_000;

function parseBoundedStrictPositiveInt(
  raw: string | undefined,
  minValue: number,
  maxValue: number
): { readonly value: number | null; readonly invalid: boolean } {
  if (raw === undefined) {
    return { value: null, invalid: false };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { value: null, invalid: false };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { value: null, invalid: true };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < minValue ||
    parsed > maxValue ||
    String(parsed) !== trimmed
  ) {
    return { value: null, invalid: true };
  }
  return { value: parsed, invalid: false };
}

/**
 * Resolves explicit configured accounting period schedule per provider.
 * Critically, RailRadar NEVER assumes midnight on the 1st calendar day of a month
 * when its billing cycle reset schedule has not been explicitly verified/configured:
 * without explicit dates, RailRadar uses a conservative open-ended verification/billing period
 * that preserves exhaustion until explicitly reconciled or rolled over.
 */
export function resolveProviderAccountingPolicy(
  provider: QuotaProviderId,
  nowMs = Date.now()
): {
  readonly period: ProviderAccountingPeriodConfig;
  readonly shortWindow: UpstreamShortWindowConfig | null;
  readonly hasInvalidPeriodConfig: boolean;
} {
  const prefix = provider.toUpperCase();
  const explicitPeriodId = process.env[`${prefix}_PERIOD_ID`]?.trim();
  const explicitStartIso = process.env[`${prefix}_PERIOD_START_ISO`]?.trim();
  const explicitEndIso = process.env[`${prefix}_PERIOD_END_ISO`]?.trim();
  const explicitLimitRaw = process.env[`${prefix}_PERIOD_LIMIT`]?.trim();

  const defaultLimits: Record<QuotaProviderId, number> = {
    railradar: 500,
    // Free non-academic OpenTopography accounts allow 50 req/24h; default conservatively to 30/24h.
    opentopography: 30,
    openweather: 50_000,
    overpass: 1_000,
  };
  const defaultShortWindows: Record<QuotaProviderId, UpstreamShortWindowConfig> = {
    // Conservative 5 req / 60s sliding-window default respects RailRadar 10 req/min Hobby limit cleanly.
    railradar: { maxRequests: 5, windowMs: 60_000 },
    opentopography: { maxRequests: 12, windowMs: 60_000 },
    openweather: { maxRequests: 50, windowMs: 60_000 },
    overpass: { maxRequests: 10, windowMs: 60_000 },
  };

  let limit = defaultLimits[provider];
  let hasInvalidPeriodConfig = false;
  if (explicitLimitRaw) {
    const parsed = Number.parseInt(explicitLimitRaw, 10);
    if (!Number.isInteger(parsed) || parsed <= 0 || String(parsed) !== explicitLimitRaw) {
      hasInvalidPeriodConfig = true;
    } else if (
      provider === "opentopography" &&
      process.env.OPENTOPOGRAPHY_COMMERCIAL_APPROVED?.trim() !== "1" &&
      parsed > 50
    ) {
      // Unapproved commercial free accounts cannot safely exceed the 50 req/24h provider cap.
      hasInvalidPeriodConfig = true;
    } else {
      limit = parsed;
    }
  }

  const parsedRateMax = parseBoundedStrictPositiveInt(
    process.env[`${prefix}_RATE_LIMIT_MAX_REQUESTS`],
    1,
    RATE_LIMIT_MAX_UPPER_BOUND
  );
  const parsedRateWindowMs = parseBoundedStrictPositiveInt(
    process.env[`${prefix}_RATE_LIMIT_WINDOW_MS`],
    RATE_LIMIT_MIN_WINDOW_MS,
    RATE_LIMIT_MAX_WINDOW_MS
  );
  if (parsedRateMax.invalid || parsedRateWindowMs.invalid) {
    hasInvalidPeriodConfig = true;
  }
  const baseShortWindow = defaultShortWindows[provider];
  const shortWindow: UpstreamShortWindowConfig = {
    maxRequests: parsedRateMax.value ?? baseShortWindow.maxRequests,
    windowMs: parsedRateWindowMs.value ?? baseShortWindow.windowMs,
  };

  // Require full paired start+end when configuring an explicit schedule.
  if (explicitStartIso || explicitEndIso) {
    const startMs = parseIsoMsOrNull(explicitStartIso);
    const endMs = parseIsoMsOrNull(explicitEndIso);
    if (startMs === null || endMs === null || endMs <= startMs) {
      hasInvalidPeriodConfig = true;
    } else {
      const period: ProviderAccountingPeriodConfig = {
        periodId: explicitPeriodId || `${provider}-${explicitStartIso}`,
        startsAtMs: startMs,
        endsAtMs: endMs,
        limit,
        requireInitialized: process.env.NODE_ENV === "production",
      };
      if (validateAccountingPeriodConfig(period) !== null) {
        hasInvalidPeriodConfig = true;
      } else {
        return {
          period,
          shortWindow,
          hasInvalidPeriodConfig,
        };
      }
    }
  }

  // Fallback conservative schedule: never assumes calendar 1st rollover for RailRadar/unconfigured plans.
  const utcDate = new Date(nowMs);
  const utcDayId = utcDate.toISOString().slice(0, 10);
  const fallbackPeriod: ProviderAccountingPeriodConfig =
    provider === "opentopography" || provider === "openweather"
      ? {
          periodId: explicitPeriodId || `${provider}-utc-${utcDayId}`,
          startsAtMs: Date.UTC(
            utcDate.getUTCFullYear(),
            utcDate.getUTCMonth(),
            utcDate.getUTCDate()
          ),
          endsAtMs: Date.UTC(
            utcDate.getUTCFullYear(),
            utcDate.getUTCMonth(),
            utcDate.getUTCDate() + 1
          ),
          limit,
          requireInitialized: process.env.NODE_ENV === "production",
        }
      : {
          periodId: explicitPeriodId || `${provider}-active-period`,
          startsAtMs: 0,
          endsAtMs: Number.MAX_SAFE_INTEGER,
          limit,
          requireInitialized: process.env.NODE_ENV === "production",
        };

  return {
    period: fallbackPeriod,
    shortWindow,
    hasInvalidPeriodConfig,
  };
}

/**
 * Shared atomic authorization gate executed strictly BEFORE actual external HTTP dispatch.
 * Never invoked for cache hits, in-flight coalesced calls, or gated/invalid requests.
 */
export async function reserveAuthoritativeProviderQuota(params: {
  readonly backend: QuotaStoreBackend | null | undefined;
  readonly provider: QuotaProviderId;
  readonly apiKeyOrAccount?: string | null;
  readonly nowMs: number;
  readonly units?: number;
  readonly periodOverride?: ProviderAccountingPeriodConfig;
  readonly shortWindowOverride?: UpstreamShortWindowConfig | null;
}): Promise<UpstreamDispatchReservationResult | null> {
  const backend = params.backend ?? registeredDurableBackend;
  if (!backend) {
    return null;
  }

  const policy = resolveProviderAccountingPolicy(params.provider, params.nowMs);
  if (policy.hasInvalidPeriodConfig && !params.periodOverride) {
    return {
      allowed: false,
      reason: "store-unavailable",
      message: `Accounting period configuration for ${params.provider} is invalid; upstream dispatch blocked fail-closed.`,
    };
  }

  const period = params.periodOverride ?? policy.period;
  const periodErr = validateAccountingPeriodConfig(period);
  if (periodErr) {
    return {
      allowed: false,
      reason: "invalid-request",
      message: periodErr,
    };
  }

  if (typeof backend.reserveUpstreamDispatch !== "function") {
    return {
      allowed: false,
      reason: "store-unavailable",
      message: "Configured quota backend does not implement atomic dispatch reservation.",
    };
  }

  const accountScope = deriveProviderAccountScope(params.provider, params.apiKeyOrAccount);
  try {
    return await backend.reserveUpstreamDispatch({
      provider: params.provider,
      accountScope,
      units: params.units ?? 1,
      period,
      shortWindow:
        params.shortWindowOverride !== undefined
          ? params.shortWindowOverride
          : policy.shortWindow,
      nowMs: params.nowMs,
    });
  } catch (err) {
    const msg =
      err instanceof QuotaStoreFailureError
        ? err.message
        : "Durable quota store reservation failed or timed out; upstream dispatch blocked fail-closed.";
    return {
      allowed: false,
      reason: "store-unavailable",
      message: msg,
    };
  }
}

export async function reportProviderRestrictionToStore(params: {
  readonly backend?: QuotaStoreBackend | null;
  readonly provider: QuotaProviderId;
  readonly apiKeyOrAccount?: string | null;
  readonly nowMs: number;
  readonly blockedUntilMs?: number;
  readonly blocksIndefinitely?: boolean;
  readonly markPeriodExhausted?: boolean;
  readonly periodIdOverride?: string;
}): Promise<void> {
  const backend = params.backend ?? registeredDurableBackend;
  if (!backend || typeof backend.recordProviderRestriction !== "function") {
    return;
  }
  const policy = resolveProviderAccountingPolicy(params.provider, params.nowMs);
  const periodId = params.periodIdOverride ?? policy.period.periodId;
  try {
    const accountScope = deriveProviderAccountScope(params.provider, params.apiKeyOrAccount);
    await backend.recordProviderRestriction({
      provider: params.provider,
      accountScope,
      periodId,
      nowMs: params.nowMs,
      blockedUntilMs: params.blockedUntilMs,
      blocksIndefinitely: params.blocksIndefinitely,
      markPeriodExhausted: params.markPeriodExhausted,
    });
  } catch {
    // Store failures stay fail-closed on subsequent reserve calls; never leak store errors in 429 response mapping.
  }
}

const DEFAULT_MAX_COOLDOWN_ENTRIES = 500;

/**
 * Bounded LRU cooldown tracker keyed by `(train/corridor/section)` identifiers so
 * repeated requests for unique keys cannot trigger unbounded process memory growth.
 */
export class BoundedCooldownMap {
  private readonly entries = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_MAX_COOLDOWN_ENTRIES) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: string): number | undefined {
    const val = this.entries.get(key);
    if (val === undefined) {
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, val);
    return val;
  }

  set(key: string, timestampMs: number): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, timestampMs);
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  get size(): number {
    return this.entries.size;
  }
}
