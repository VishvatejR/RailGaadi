import {
  getRegisteredDurableQuotaStoreBackend,
  QuotaStoreFailureError,
  validateAccountingPeriodConfig,
  validateNonOverlappingAccountingPeriods,
  type AccountingPeriodRolloverRequest,
  type AccountingPeriodRolloverResult,
  type ProviderAccountingPeriodConfig,
  type ProviderRestrictionRecordRequest,
  type QuotaProviderId,
  type QuotaStoreBackend,
  type UpstreamDispatchReservationRequest,
  type UpstreamDispatchReservationResult,
} from "./quota-store";
import { isRejectedRedirectResponse } from "./security/provider-url";

/**
 * Single-region Upstash Redis REST durable quota adapter (`QuotaStoreBackend`).
 *
 * Design & consistency model (verified against Upstash docs):
 * - Single-region primary endpoint (`noeviction` mode required — active quota keys must never be evicted).
 * - Atomic single-command Lua (`EVAL`) execution over HTTPS POST REST API (`["EVAL", script, numkeys, ...keys, ...args]`).
 * - Strictly fail-closed on missing config, network timeout (ambiguous reservation outcome), auth failure,
 *   rate-limited store (429), capacity/OOM exhaustion, corrupted/unexpected Lua tuples, or uninitialized periods.
 */

const DEFAULT_UPSTASH_TIMEOUT_MS = 2000;
const MIN_UPSTASH_TIMEOUT_MS = 500;
const MAX_UPSTASH_TIMEOUT_MS = 10_000;
const KEY_PREFIX = "railgaadi:quota:v1";
const CONTEXT_KEY_PREFIX = "railgaadi:ctx:v1";
const MAX_CONTEXT_JSON_BYTES = 1_500_000;
const MAX_SHARED_LIVE_TTL_MS = 5 * 60 * 1000;
const MAX_SHARED_STATIC_TTL_MS = 60 * 60 * 1000;

export function buildSharedJourneyContextKeys(
  trainNumber: string,
  departureDate: string
): {
  readonly liveKey: string;
  readonly staticKey: string;
} {
  const safeTrain = encodeURIComponent(trainNumber.trim().toUpperCase());
  const safeDate = departureDate.trim();
  return {
    liveKey: `${CONTEXT_KEY_PREFIX}:live:${safeTrain}:${safeDate}`,
    staticKey: `${CONTEXT_KEY_PREFIX}:static:${safeTrain}:${safeDate}`,
  };
}

function validateSharedJourneyContextKey(key: string): void {
  if (
    !/^railgaadi:ctx:v1:(live|static):[A-Za-z0-9._%-]{1,80}:\d{4}-\d{2}-\d{2}$/.test(key) ||
    key.startsWith(KEY_PREFIX)
  ) {
    throw new QuotaStoreFailureError(
      "QUOTA_STORE_UNCONFIGURED",
      "Invalid shared journey context key namespace."
    );
  }
}

export const UPSTASH_WRITE_SHARED_CONTEXT_LUA = `
local liveTtlMs = tonumber(ARGV[2])
local staticTtlMs = tonumber(ARGV[4])
if not liveTtlMs or liveTtlMs < 1000 or not staticTtlMs or staticTtlMs < 1000 then
  return "ERR_INVALID_TTL"
end
redis.call("SET", KEYS[1], ARGV[1], "PX", liveTtlMs)
redis.call("SET", KEYS[2], ARGV[3], "PX", staticTtlMs)
return "OK"
`.trim();

/**
 * Atomic Lua check-and-reserve script (`1` Upstash REST command).
 *
 * KEYS[1] = periodCounterKey
 * KEYS[2] = periodInitKey
 * KEYS[3] = exhaustedKey
 * KEYS[4] = blockedUntilKey
 * KEYS[5] = shortWindowKey
 * KEYS[6] = cooldownKey
 *
 * ARGV[1] = nowMs
 * ARGV[2] = units
 * ARGV[3] = periodLimit
 * ARGV[4] = periodStartsAtMs
 * ARGV[5] = periodEndsAtMs
 * ARGV[6] = requireInitialized ("1" | "0")
 * ARGV[7] = shortWindowMax ("0" disables)
 * ARGV[8] = shortWindowMs
 * ARGV[9] = entityCooldownMinMs ("0" disables)
 */
export const UPSTASH_RESERVE_UPSTREAM_LUA = `
local nowMs = tonumber(ARGV[1])
local units = tonumber(ARGV[2])
local periodLimit = tonumber(ARGV[3])
local periodStartsAtMs = tonumber(ARGV[4])
local periodEndsAtMs = tonumber(ARGV[5])
local requireInit = ARGV[6] == "1"
local shortMax = tonumber(ARGV[7])
local shortWinMs = tonumber(ARGV[8])
local cooldownMinMs = tonumber(ARGV[9])

if not nowMs or not units or units <= 0 or not periodLimit or periodLimit <= 0 or not periodEndsAtMs then
  return {"DENY", "invalid-request", "0", "0"}
end

local blockedRaw = redis.call("GET", KEYS[4])
if blockedRaw == "INF" then
  return {"DENY", "provider-blocked", "INF", "0"}
end
if blockedRaw then
  local blockedUntil = tonumber(blockedRaw)
  if not blockedUntil then
    return {"DENY", "corrupted-record", "0", "0"}
  end
  if blockedUntil > nowMs then
    return {"DENY", "provider-blocked", tostring(blockedUntil), "0"}
  end
end

local exhaustedRaw = redis.call("GET", KEYS[3])
if exhaustedRaw == "1" then
  return {"DENY", "period-exhausted", "0", "0"}
end

if nowMs < periodStartsAtMs or nowMs >= periodEndsAtMs then
  return {"DENY", "period-expired", tostring(periodEndsAtMs), "0"}
end

if cooldownMinMs and cooldownMinMs > 0 then
  local cdRaw = redis.call("GET", KEYS[6])
  if cdRaw then
    local cdUntil = tonumber(cdRaw)
    if not cdUntil then
      return {"DENY", "corrupted-record", "0", "0"}
    end
    if cdUntil > nowMs then
      return {"DENY", "cooldown-active", tostring(cdUntil), "0"}
    end
  end
end

local initExists = redis.call("EXISTS", KEYS[2])
if requireInit and initExists == 0 then
  return {"DENY", "period-uninitialized", "0", "0"}
end

local serverTime = redis.call("TIME")
local serverNowMs = tonumber(serverTime[1]) * 1000 + math.floor(tonumber(serverTime[2]) / 1000)

local curShort = 0
if shortMax and shortMax > 0 then
  if not shortWinMs or shortWinMs < 1000 then
    return {"DENY", "invalid-request", "0", "0"}
  end
  local shortKeyType = redis.call("TYPE", KEYS[5])["ok"]
  if shortKeyType ~= "none" and shortKeyType ~= "zset" then
    return {"DENY", "corrupted-record", "0", "0"}
  end
  local cutoffScore = serverNowMs - shortWinMs
  redis.call("ZREMRANGEBYSCORE", KEYS[5], "-inf", cutoffScore)
  curShort = redis.call("ZCARD", KEYS[5])
  if curShort + units > shortMax then
    local oldest = redis.call("ZRANGE", KEYS[5], 0, 0, "WITHSCORES")
    local pttl = shortWinMs
    if oldest and oldest[2] then
      local oldestScore = tonumber(oldest[2])
      if oldestScore then
        pttl = (oldestScore + shortWinMs) - serverNowMs
        if pttl < 1 then pttl = 1 end
      end
    end
    return {"DENY", "short-window-exceeded", tostring(pttl), tostring(curShort)}
  end
end

local curPeriod = 0
local rawPeriod = redis.call("GET", KEYS[1])
if rawPeriod then
  curPeriod = tonumber(rawPeriod)
  if not curPeriod then
    return {"DENY", "corrupted-record", "0", "0"}
  end
end

if curPeriod + units > periodLimit then
  redis.call("SET", KEYS[3], "1")
  return {"DENY", "period-exhausted", tostring(curPeriod), "0"}
end

if initExists == 0 then
  redis.call("SET", KEYS[2], tostring(nowMs))
end

local newPeriod = redis.call("INCRBY", KEYS[1], units)
if newPeriod >= periodLimit then
  redis.call("SET", KEYS[3], "1")
end

local newShort = 0
if shortMax and shortMax > 0 then
  for i = 1, units do
    redis.call("ZADD", KEYS[5], serverNowMs, tostring(serverNowMs) .. ":" .. tostring(newPeriod) .. ":" .. tostring(i))
  end
  redis.call("PEXPIRE", KEYS[5], shortWinMs)
  newShort = curShort + units
end

if cooldownMinMs and cooldownMinMs > 0 then
  local untilMs = nowMs + cooldownMinMs
  redis.call("SET", KEYS[6], tostring(untilMs), "PX", cooldownMinMs)
end

local remaining = periodLimit - newPeriod
if remaining < 0 then remaining = 0 end
return {"ALLOW", tostring(newPeriod), tostring(remaining), tostring(newShort)}
`.trim();

/**
 * Atomic monotonic restriction recorder (`1` Upstash command).
 * KEYS[1] = blockedUntilKey, KEYS[2] = exhaustedKey
 * ARGV[1] = newBlockedUntil ("INF" or epoch ms string or "")
 * ARGV[2] = markExhausted ("1" | "0")
 */
export const UPSTASH_RECORD_RESTRICTION_LUA = `
local newBlocked = ARGV[1]
local markExhausted = ARGV[2] == "1"

if newBlocked == "INF" then
  redis.call("SET", KEYS[1], "INF")
elseif newBlocked ~= "" then
  local incoming = tonumber(newBlocked)
  if incoming then
    local cur = redis.call("GET", KEYS[1])
    if cur ~= "INF" then
      local curNum = cur and tonumber(cur) or 0
      if not curNum or incoming > curNum then
        redis.call("SET", KEYS[1], tostring(incoming))
      end
    end
  end
end

if markExhausted then
  redis.call("SET", KEYS[2], "1")
end
return {"OK"}
`.trim();

/**
 * Atomic accounting-period rollover / reconciliation script (`1` Upstash command).
 * Prevents concurrent callers from double-resetting counters and separates historical
 * verification ledgers from active production quota counters.
 *
 * KEYS[1] = activePeriodMetaKey
 * KEYS[2] = prevCounterKey
 * KEYS[3] = prevInitKey
 * KEYS[4] = prevExhaustedKey
 * KEYS[5] = nextCounterKey
 * KEYS[6] = nextInitKey
 * KEYS[7] = nextExhaustedKey
 * KEYS[8] = historicalLedgerHashKey
 *
 * ARGV[1] = prevPeriodId
 * ARGV[2] = prevEndsAtMs
 * ARGV[3] = nextPeriodId
 * ARGV[4] = nextLimit
 * ARGV[5] = startingCount
 * ARGV[6] = nowMs
 * ARGV[7] = mode ("scheduled-rollover" | "authorized-reconciliation")
 */
export const UPSTASH_ROLLOVER_PERIOD_LUA = `
local prevId = ARGV[1]
local prevEndsAt = tonumber(ARGV[2])
local nextId = ARGV[3]
local nextLimit = tonumber(ARGV[4])
local startCount = tonumber(ARGV[5]) or 0
local nowMs = tonumber(ARGV[6])
local mode = ARGV[7]

local currentActive = redis.call("GET", KEYS[1])
if currentActive == nextId then
  local existingNext = tonumber(redis.call("GET", KEYS[5]) or "0") or 0
  local prevFinal = tonumber(redis.call("GET", KEYS[2]) or "0") or 0
  return {"ALREADY_ROLLED_OVER", tostring(prevFinal), tostring(existingNext)}
end

if mode == "scheduled-rollover" then
  if not nowMs or not prevEndsAt or nowMs < prevEndsAt then
    return {"DENY", "period-not-ended", "0"}
  end
end

local prevCount = tonumber(redis.call("GET", KEYS[2]) or "0") or 0
redis.call("HSET", KEYS[8], prevId, tostring(prevCount) .. "@" .. tostring(nowMs))
redis.call("SET", KEYS[5], tostring(startCount))
redis.call("SET", KEYS[6], tostring(nowMs))
if startCount >= nextLimit then
  redis.call("SET", KEYS[7], "1")
else
  redis.call("DEL", KEYS[7])
end
redis.call("SET", KEYS[1], nextId)
return {"ROLLED_OVER", tostring(prevCount), tostring(startCount)}
`.trim();

export interface UpstashQuotaStoreConfig {
  readonly restUrl: string;
  readonly restToken: string;
  readonly timeoutMs: number;
  readonly fetchFn?: typeof fetch;
  readonly implementationStage?: "adapter-implemented" | "deployed-store-verified";
  readonly allowInsecureLocalhostForTest?: boolean;
}

export function buildQuotaStorageKeys(params: {
  readonly provider: QuotaProviderId;
  readonly accountScope: string;
  readonly periodId: string;
}) {
  const base = `${KEY_PREFIX}:${params.accountScope}`;
  return {
    activePeriodKey: `${base}:active-period`,
    periodCounterKey: `${base}:period:${params.periodId}:count`,
    periodInitKey: `${base}:period:${params.periodId}:init`,
    exhaustedKey: `${base}:period:${params.periodId}:exhausted`,
    blockedUntilKey: `${base}:blocked-until`,
    shortWindowKey: `${base}:short-window`,
    ledgerHashKey: `${base}:ledger`,
  };
}

export function validateUpstashRestEndpointUrl(
  rawUrl: string | undefined,
  options?: { readonly allowInsecureLocalhostForTest?: boolean }
): string {
  if (!rawUrl || !rawUrl.trim()) {
    throw new QuotaStoreFailureError(
      "QUOTA_STORE_UNCONFIGURED",
      "Upstash Redis REST URL is not configured."
    );
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new QuotaStoreFailureError(
      "QUOTA_STORE_UNCONFIGURED",
      "Upstash Redis REST URL is invalid."
    );
  }

  if (
    options?.allowInsecureLocalhostForTest &&
    process.env.NODE_ENV === "test"
  ) {
    if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "::1") {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_UNCONFIGURED",
        "Test loopback Upstash override only allows 127.0.0.1 / ::1."
      );
    }
    return parsed.origin;
  }

  if (
    parsed.protocol !== "https:" ||
    Boolean(parsed.username) ||
    Boolean(parsed.password) ||
    parsed.port !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !parsed.hostname.endsWith(".upstash.io")
  ) {
    throw new QuotaStoreFailureError(
      "QUOTA_STORE_UNCONFIGURED",
      "Upstash Redis REST endpoint must be a clean https://*.upstash.io URL without credentials, query strings, or custom ports."
    );
  }

  return parsed.origin;
}

export function resolveUpstashTimeoutMs(rawOverride?: number): number {
  const candidate =
    rawOverride ??
    (process.env.UPSTASH_REDIS_TIMEOUT_MS
      ? Number.parseInt(process.env.UPSTASH_REDIS_TIMEOUT_MS.trim(), 10)
      : DEFAULT_UPSTASH_TIMEOUT_MS);
  if (!Number.isFinite(candidate) || !Number.isInteger(candidate)) {
    return DEFAULT_UPSTASH_TIMEOUT_MS;
  }
  return Math.min(MAX_UPSTASH_TIMEOUT_MS, Math.max(MIN_UPSTASH_TIMEOUT_MS, candidate));
}

export class UpstashRestQuotaStoreBackend implements QuotaStoreBackend {
  readonly isDurable = true as const;
  readonly kind = "external-atomic" as const;
  readonly implementationStage: "adapter-implemented" | "deployed-store-verified";

  private readonly restUrl: string;
  private readonly restToken: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: {
    readonly restUrl: string;
    readonly restToken: string;
    readonly timeoutMs?: number;
    readonly fetchFn?: typeof fetch;
    readonly implementationStage?: "adapter-implemented" | "deployed-store-verified";
    readonly allowInsecureLocalhostForTest?: boolean;
  }) {
    const validatedOrigin = validateUpstashRestEndpointUrl(config.restUrl, {
      allowInsecureLocalhostForTest: config.allowInsecureLocalhostForTest,
    });
    const token = config.restToken?.trim();
    if (!token || /\s/.test(token)) {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_UNCONFIGURED",
        "Upstash Redis REST token is missing or invalid."
      );
    }
    this.restUrl = validatedOrigin;
    this.restToken = token;
    this.timeoutMs = resolveUpstashTimeoutMs(config.timeoutMs);
    this.fetchFn = config.fetchFn ?? fetch;
    this.implementationStage = config.implementationStage ?? "adapter-implemented";
  }

  private async executeCommand(commandParts: readonly (string | number)[]): Promise<unknown> {
    if (typeof window !== "undefined") {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_UNAVAILABLE",
        "Upstash quota store commands cannot execute in browser code."
      );
    }

    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(this.restUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.restToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(commandParts.map((part) => String(part))),
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      });

      if (isRejectedRedirectResponse(response)) {
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_UNAVAILABLE",
          "Upstash REST endpoint attempted a redirect; failing closed."
        );
      }

      if (response.status === 401 || response.status === 403) {
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_AUTH_ERROR",
          "Quota store authentication failed; blocking live dispatch."
        );
      }

      if (response.status === 429) {
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_RATE_LIMITED",
          "Upstash Redis command limit reached (HTTP 429); blocking live dispatch fail-closed."
        );
      }

      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_CORRUPTED",
          "Upstash Redis returned an unreadable non-JSON response; failing closed."
        );
      }

      if (
        typeof payload !== "object" ||
        payload === null ||
        Array.isArray(payload)
      ) {
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_CORRUPTED",
          "Upstash Redis response envelope was malformed."
        );
      }

      const envelope = payload as { readonly result?: unknown; readonly error?: unknown };
      if (typeof envelope.error === "string" && envelope.error.length > 0) {
        if (/oom|max data size|quota|capacity/i.test(envelope.error)) {
          throw new QuotaStoreFailureError(
            "QUOTA_STORE_CAPACITY_EXCEEDED",
            "Upstash Redis storage capacity reached; blocking dispatch fail-closed."
          );
        }
        if (/rate limit|max daily|max monthly|command limit/i.test(envelope.error)) {
          throw new QuotaStoreFailureError(
            "QUOTA_STORE_RATE_LIMITED",
            "Upstash Redis command limit reached; blocking dispatch fail-closed."
          );
        }
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_UNAVAILABLE",
          `Quota store rejected atomic operation.`
        );
      }

      if (!response.ok || !("result" in envelope)) {
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_UNAVAILABLE",
          "Quota store returned an incomplete response; failing closed."
        );
      }

      return envelope.result;
    } catch (err) {
      if (err instanceof QuotaStoreFailureError) {
        throw err;
      }
      if (
        controller.signal.aborted ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_TIMEOUT",
          "Quota store reservation timed out (ambiguous outcome); blocking upstream dispatch fail-closed."
        );
      }
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_UNAVAILABLE",
        "Quota store unreachable; blocking upstream dispatch fail-closed."
      );
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  async consumeRateLimit(params: {
    readonly scope: string;
    readonly key: string;
    readonly maxRequests: number;
    readonly windowMs: number;
    readonly nowMs: number;
  }): Promise<{
    readonly allowed: boolean;
    readonly remaining: number;
    readonly retryAfterSeconds: number;
  }> {
    const windowBucket = Math.floor(params.nowMs / Math.max(1000, params.windowMs));
    const redisKey = `${KEY_PREFIX}:rl:${params.scope}:${params.key}:${windowBucket}`;
    const script = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("PEXPIRE", KEYS[1], tonumber(ARGV[2])) end
local pttl = redis.call("PTTL", KEYS[1])
if pttl < 1 then pttl = tonumber(ARGV[2]) end
return {tostring(count), tostring(pttl)}
`.trim();

    const raw = await this.executeCommand([
      "EVAL",
      script,
      1,
      redisKey,
      params.maxRequests,
      params.windowMs,
    ]);
    if (!Array.isArray(raw) || raw.length < 2) {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_CORRUPTED",
        "Unexpected rate-limit response from Upstash Redis."
      );
    }
    const count = Number.parseInt(String(raw[0]), 10);
    const pttl = Number.parseInt(String(raw[1]), 10);
    if (!Number.isInteger(count) || !Number.isInteger(pttl)) {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_CORRUPTED",
        "Malformed rate-limit counter values from Upstash Redis."
      );
    }
    const allowed = count <= params.maxRequests;
    return {
      allowed,
      remaining: Math.max(0, params.maxRequests - count),
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(pttl / 1000)),
    };
  }

  async incrementUpstreamBudget(params: {
    readonly provider: QuotaProviderId;
    readonly periodKey: string;
    readonly limit: number;
  }): Promise<{
    readonly allowed: boolean;
    readonly count: number;
  }> {
    const keys = buildQuotaStorageKeys({
      provider: params.provider,
      accountScope: `${params.provider}:default`,
      periodId: params.periodKey,
    });
    const script = `
local cur = tonumber(redis.call("GET", KEYS[1]) or "0")
if not cur then return {"CORRUPT", "0"} end
if cur >= tonumber(ARGV[1]) then return {"DENY", tostring(cur)} end
local nextVal = redis.call("INCR", KEYS[1])
return {"ALLOW", tostring(nextVal)}
`.trim();
    const raw = await this.executeCommand(["EVAL", script, 1, keys.periodCounterKey, params.limit]);
    if (!Array.isArray(raw) || raw.length < 2 || raw[0] === "CORRUPT") {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_CORRUPTED",
        "Corrupted upstream budget counter in Upstash Redis."
      );
    }
    const count = Number.parseInt(String(raw[1]), 10);
    if (!Number.isInteger(count)) {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_CORRUPTED",
        "Non-integer upstream budget counter in Upstash Redis."
      );
    }
    return {
      allowed: raw[0] === "ALLOW",
      count,
    };
  }

  async getCooldownUntil(
    scope: string,
    key: string,
    nowMs: number
  ): Promise<number | null> {
    const raw = await this.executeCommand([
      "GET",
      `${KEY_PREFIX}:cd:${scope}:${key}`,
    ]);
    if (raw === null || raw === undefined) {
      return null;
    }
    const parsed = Number.parseInt(String(raw), 10);
    if (!Number.isFinite(parsed)) {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_CORRUPTED",
        "Corrupted cooldown timestamp in Upstash Redis."
      );
    }
    return parsed > nowMs ? parsed : null;
  }

  async setCooldownUntil(
    scope: string,
    key: string,
    untilMs: number
  ): Promise<void> {
    const ttlMs = Math.max(1000, untilMs - Date.now());
    await this.executeCommand([
      "SET",
      `${KEY_PREFIX}:cd:${scope}:${key}`,
      String(untilMs),
      "PX",
      ttlMs,
    ]);
  }

  async initializeAccountingPeriod(params: {
    readonly provider: QuotaProviderId;
    readonly accountScope: string;
    readonly period: ProviderAccountingPeriodConfig;
    readonly initialCount: number;
    readonly nowMs: number;
  }): Promise<void> {
    const validationErr = validateAccountingPeriodConfig(params.period);
    if (validationErr) {
      throw new QuotaStoreFailureError("QUOTA_STORE_UNCONFIGURED", validationErr);
    }
    if (!Number.isInteger(params.initialCount) || params.initialCount < 0) {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_UNCONFIGURED",
        "Initial period count must be a non-negative integer."
      );
    }
    const keys = buildQuotaStorageKeys({
      provider: params.provider,
      accountScope: params.accountScope,
      periodId: params.period.periodId,
    });
    const script = `
redis.call("SET", KEYS[1], ARGV[1])
redis.call("SET", KEYS[2], ARGV[2])
if tonumber(ARGV[1]) >= tonumber(ARGV[3]) then
  redis.call("SET", KEYS[3], "1")
else
  redis.call("DEL", KEYS[3])
end
redis.call("SET", KEYS[4], ARGV[4])
return {"OK"}
`.trim();

    await this.executeCommand([
      "EVAL",
      script,
      4,
      keys.periodCounterKey,
      keys.periodInitKey,
      keys.exhaustedKey,
      keys.activePeriodKey,
      params.initialCount,
      params.nowMs,
      params.period.limit,
      params.period.periodId,
    ]);
  }

  async reserveUpstreamDispatch(
    params: UpstreamDispatchReservationRequest
  ): Promise<UpstreamDispatchReservationResult> {
    const validationErr = validateAccountingPeriodConfig(params.period);
    if (validationErr) {
      return {
        allowed: false,
        reason: "invalid-request",
        message: validationErr,
      };
    }

    const keys = buildQuotaStorageKeys({
      provider: params.provider,
      accountScope: params.accountScope,
      periodId: params.period.periodId,
    });
    const cooldownKey = params.entityCooldown
      ? `${KEY_PREFIX}:cd:${params.accountScope}:${params.entityCooldown.key}`
      : `${KEY_PREFIX}:cd:${params.accountScope}:__none`;

    const raw = await this.executeCommand([
      "EVAL",
      UPSTASH_RESERVE_UPSTREAM_LUA,
      6,
      keys.periodCounterKey,
      keys.periodInitKey,
      keys.exhaustedKey,
      keys.blockedUntilKey,
      keys.shortWindowKey,
      cooldownKey,
      params.nowMs,
      params.units,
      params.period.limit,
      params.period.startsAtMs,
      params.period.endsAtMs,
      params.period.requireInitialized ? "1" : "0",
      params.shortWindow?.maxRequests ?? 0,
      params.shortWindow?.windowMs ?? 0,
      params.entityCooldown?.minIntervalMs ?? 0,
    ]);

    if (!Array.isArray(raw) || raw.length < 4) {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_CORRUPTED",
        "Unexpected atomic reservation response from Upstash Redis."
      );
    }

    const status = String(raw[0]);
    if (status === "ALLOW") {
      const periodCount = Number.parseInt(String(raw[1]), 10);
      const periodRemaining = Number.parseInt(String(raw[2]), 10);
      const shortWindowCount = Number.parseInt(String(raw[3]), 10);
      if (
        !Number.isInteger(periodCount) ||
        !Number.isInteger(periodRemaining) ||
        !Number.isInteger(shortWindowCount)
      ) {
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_CORRUPTED",
          "Malformed ALLOW counter tuple from Upstash Redis."
        );
      }
      return {
        allowed: true,
        periodCount,
        periodRemaining,
        shortWindowCount,
      };
    }

    if (status !== "DENY") {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_CORRUPTED",
        "Unrecognized atomic reservation status from Upstash Redis."
      );
    }

    const denyCode = String(raw[1]);
    const argA = String(raw[2]);

    switch (denyCode) {
      case "provider-blocked": {
        if (argA === "INF") {
          return {
            allowed: false,
            reason: "provider-blocked",
            blocksIndefinitely: true,
            message: `${params.provider} requests are paused due to an extended provider retry lock.`,
          };
        }
        const blockedUntilMs = Number.parseInt(argA, 10);
        if (!Number.isFinite(blockedUntilMs)) {
          throw new QuotaStoreFailureError(
            "QUOTA_STORE_CORRUPTED",
            "Corrupted provider blocked-until timestamp in Upstash Redis."
          );
        }
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((blockedUntilMs - params.nowMs) / 1000)
        );
        return {
          allowed: false,
          reason: "provider-blocked",
          blockedUntilMs,
          retryAfterSeconds,
          message: `${params.provider} provider restriction active. Wait ${retryAfterSeconds}s.`,
        };
      }
      case "period-exhausted":
        return {
          allowed: false,
          reason: "period-exhausted",
          message: `Shared ${params.provider} accounting period quota has been exhausted.`,
        };
      case "period-uninitialized":
        return {
          allowed: false,
          reason: "period-uninitialized",
          message: `Shared ${params.provider} quota period is uninitialized or was cleared; blocking upstream dispatch fail-closed.`,
        };
      case "period-expired":
        return {
          allowed: false,
          reason: "period-expired",
          message: `Configured ${params.provider} accounting period is not active; explicit rollover or reconciliation required.`,
        };
      case "short-window-exceeded": {
        const pttl = Number.parseInt(argA, 10);
        const retryAfterSeconds =
          Number.isFinite(pttl) && pttl > 0 ? Math.max(1, Math.ceil(pttl / 1000)) : 60;
        return {
          allowed: false,
          reason: "short-window-exceeded",
          retryAfterSeconds,
          message: `Shared ${params.provider} short-window rate cap reached. Wait ${retryAfterSeconds}s.`,
        };
      }
      case "cooldown-active": {
        const untilMs = Number.parseInt(argA, 10);
        const retryAfterSeconds =
          Number.isFinite(untilMs) && untilMs > params.nowMs
            ? Math.max(1, Math.ceil((untilMs - params.nowMs) / 1000))
            : 30;
        return {
          allowed: false,
          reason: "cooldown-active",
          retryAfterSeconds,
          message: `Entity cooldown active. Wait ${retryAfterSeconds}s.`,
        };
      }
      case "corrupted-record":
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_CORRUPTED",
          `Corrupted quota state detected for ${params.provider}; blocking dispatch fail-closed.`
        );
      default:
        return {
          allowed: false,
          reason: "invalid-request",
          message: `Quota reservation rejected (${denyCode}).`,
        };
    }
  }

  async recordProviderRestriction(
    params: ProviderRestrictionRecordRequest
  ): Promise<void> {
    const keys = buildQuotaStorageKeys({
      provider: params.provider,
      accountScope: params.accountScope,
      periodId: params.periodId,
    });
    const blockedArg = params.blocksIndefinitely
      ? "INF"
      : typeof params.blockedUntilMs === "number" &&
          Number.isSafeInteger(params.blockedUntilMs) &&
          params.blockedUntilMs > params.nowMs
        ? String(params.blockedUntilMs)
        : "";
    await this.executeCommand([
      "EVAL",
      UPSTASH_RECORD_RESTRICTION_LUA,
      2,
      keys.blockedUntilKey,
      keys.exhaustedKey,
      blockedArg,
      params.markPeriodExhausted ? "1" : "0",
    ]);
  }

  async rolloverAccountingPeriod(
    params: AccountingPeriodRolloverRequest
  ): Promise<AccountingPeriodRolloverResult> {
    const scheduleErr = validateNonOverlappingAccountingPeriods(
      params.previousPeriod,
      params.nextPeriod
    );
    if (scheduleErr) {
      throw new QuotaStoreFailureError("QUOTA_STORE_UNCONFIGURED", scheduleErr);
    }

    const prevKeys = buildQuotaStorageKeys({
      provider: params.provider,
      accountScope: params.accountScope,
      periodId: params.previousPeriod.periodId,
    });
    const nextKeys = buildQuotaStorageKeys({
      provider: params.provider,
      accountScope: params.accountScope,
      periodId: params.nextPeriod.periodId,
    });

    const raw = await this.executeCommand([
      "EVAL",
      UPSTASH_ROLLOVER_PERIOD_LUA,
      8,
      prevKeys.activePeriodKey,
      prevKeys.periodCounterKey,
      prevKeys.periodInitKey,
      prevKeys.exhaustedKey,
      nextKeys.periodCounterKey,
      nextKeys.periodInitKey,
      nextKeys.exhaustedKey,
      prevKeys.ledgerHashKey,
      params.previousPeriod.periodId,
      params.previousPeriod.endsAtMs,
      params.nextPeriod.periodId,
      params.nextPeriod.limit,
      params.startingCount ?? 0,
      params.nowMs,
      params.mode,
    ]);

    if (!Array.isArray(raw) || raw.length < 3) {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_CORRUPTED",
        "Unexpected accounting rollover response from Upstash Redis."
      );
    }

    const code = String(raw[0]);
    if (code === "DENY") {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_UNCONFIGURED",
        `Accounting period rollover denied: ${String(raw[1])}`
      );
    }

    const prevFinal = Number.parseInt(String(raw[1]), 10) || 0;
    return {
      rolledOver: code === "ROLLED_OVER",
      alreadyRolledOver: code === "ALREADY_ROLLED_OVER",
      previousFinalCount: prevFinal,
      activePeriodId: params.nextPeriod.periodId,
      ledgerEntryRecorded: code === "ROLLED_OVER",
    };
  }

  /**
   * Deletes ONLY explicitly prefixed isolated synthetic verification keys.
   * Refuses any key outside `railgaadi:quota:v1:railradar:vercel_runtime_verify_*`.
   */
  async deleteSyntheticVerificationKeys(keys: readonly string[]): Promise<number> {
    if (keys.length === 0) {
      return 0;
    }
    for (const key of keys) {
      if (!/^railgaadi:quota:v1:railradar:vercel_runtime_verify_[a-z0-9_]+:/.test(key)) {
        throw new QuotaStoreFailureError(
          "QUOTA_STORE_UNCONFIGURED",
          "Refusing to delete non-synthetic quota storage key during diagnostic cleanup."
        );
      }
    }
    const deleted = await this.executeCommand(["DEL", ...keys]);
    return typeof deleted === "number" ? deleted : Number.parseInt(String(deleted ?? "0"), 10) || 0;
  }

  /**
   * Reads versioned ephemeral shared journey context snapshots (`live` and `static`)
   * in 1 atomic Redis `MGET` without touching quota accounting namespaces.
   */
  async readSharedJourneyContext(params: {
    readonly liveKey: string;
    readonly staticKey: string;
  }): Promise<{
    readonly liveRaw: string | null;
    readonly staticRaw: string | null;
  }> {
    validateSharedJourneyContextKey(params.liveKey);
    validateSharedJourneyContextKey(params.staticKey);

    const raw = await this.executeCommand(["MGET", params.liveKey, params.staticKey]);
    if (!Array.isArray(raw) || raw.length < 2) {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_CORRUPTED",
        "Unexpected shared context response from Upstash Redis."
      );
    }
    return {
      liveRaw: typeof raw[0] === "string" ? raw[0] : null,
      staticRaw: typeof raw[1] === "string" ? raw[1] : null,
    };
  }

  /**
   * Atomically persists bounded-TTL validated live and static journey context snapshots
   * in 1 Redis Lua command strictly inside the isolated `railgaadi:ctx:v1:*` namespace.
   */
  async writeSharedJourneyContext(params: {
    readonly liveKey: string;
    readonly liveJson: string;
    readonly liveTtlMs: number;
    readonly staticKey: string;
    readonly staticJson: string;
    readonly staticTtlMs: number;
  }): Promise<void> {
    validateSharedJourneyContextKey(params.liveKey);
    validateSharedJourneyContextKey(params.staticKey);

    if (
      Buffer.byteLength(params.liveJson, "utf8") > MAX_CONTEXT_JSON_BYTES ||
      Buffer.byteLength(params.staticJson, "utf8") > MAX_CONTEXT_JSON_BYTES
    ) {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_UNCONFIGURED",
        "Serialized journey context exceeds safe storage ceiling."
      );
    }

    const boundedLiveTtlMs = Math.max(
      1000,
      Math.min(MAX_SHARED_LIVE_TTL_MS, Math.floor(params.liveTtlMs))
    );
    const boundedStaticTtlMs = Math.max(
      1000,
      Math.min(MAX_SHARED_STATIC_TTL_MS, Math.floor(params.staticTtlMs))
    );

    const result = await this.executeCommand([
      "EVAL",
      UPSTASH_WRITE_SHARED_CONTEXT_LUA,
      2,
      params.liveKey,
      params.staticKey,
      params.liveJson,
      boundedLiveTtlMs,
      params.staticJson,
      boundedStaticTtlMs,
    ]);
    if (result !== "OK") {
      throw new QuotaStoreFailureError(
        "QUOTA_STORE_CORRUPTED",
        "Unexpected shared context write status from Upstash Redis."
      );
    }
  }
}

/**
 * Inspects environment variables for configured Upstash credentials WITHOUT throwing or mutating secrets.
 * Distinguishes configured adapter from deployed store verification (`QUOTA_STORE_DEPLOYED_VERIFIED=1`).
 */
export function resolveConfiguredUpstashBackend(): {
  readonly backend: UpstashRestQuotaStoreBackend | null;
  readonly configured: boolean;
  readonly malformedConfig: boolean;
  readonly deployedVerified: boolean;
} {
  const urlRaw = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const tokenRaw = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  const verifiedRaw = process.env.QUOTA_STORE_DEPLOYED_VERIFIED?.trim().toLowerCase();
  const deployedVerified = verifiedRaw === "1" || verifiedRaw === "true";

  if (!urlRaw && !tokenRaw) {
    return {
      backend: null,
      configured: false,
      malformedConfig: false,
      deployedVerified: false,
    };
  }

  try {
    const backend = new UpstashRestQuotaStoreBackend({
      restUrl: urlRaw ?? "",
      restToken: tokenRaw ?? "",
      implementationStage: deployedVerified
        ? "deployed-store-verified"
        : "adapter-implemented",
    });
    return {
      backend,
      configured: true,
      malformedConfig: false,
      deployedVerified,
    };
  } catch {
    return {
      backend: null,
      configured: true,
      malformedConfig: true,
      deployedVerified: false,
    };
  }
}

/**
 * Returns an explicitly registered external durable backend or auto-configured Upstash backend.
 * Throws fail-closed `QuotaStoreFailureError` if Upstash env credentials are present but malformed.
 */
export function getAuthoritativeSharedQuotaBackend(
  explicitBackend?: QuotaStoreBackend | null
): QuotaStoreBackend | null {
  if (explicitBackend) {
    return explicitBackend;
  }
  const registered = getRegisteredDurableQuotaStoreBackend();
  if (registered) {
    return registered;
  }
  const configured = resolveConfiguredUpstashBackend();
  if (configured.configured && configured.malformedConfig) {
    throw new QuotaStoreFailureError(
      "QUOTA_STORE_UNCONFIGURED",
      "Configured Upstash Redis credentials are invalid; failing closed."
    );
  }
  return configured.backend;
}
