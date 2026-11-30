import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createNoStoreHeaders } from "@/lib/railradar/http";
import { QuotaStoreFailureError } from "@/lib/quota-store";
import {
  buildQuotaStorageKeys,
  UpstashRestQuotaStoreBackend,
} from "@/lib/quota-upstash";

const MIN_DIAGNOSTIC_TOKEN_LENGTH = 24;

function isDiagnosticEnabled(): boolean {
  const raw = process.env.UPSTASH_RUNTIME_VERIFY_ENABLED?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

function timingSafeTokenMatches(candidate: string | null, expected: string | undefined): boolean {
  if (!candidate || !expected) {
    return false;
  }
  const trimmedCandidate = candidate.trim();
  const trimmedExpected = expected.trim();
  if (trimmedExpected.length < MIN_DIAGNOSTIC_TOKEN_LENGTH) {
    return false;
  }
  const a = Buffer.from(trimmedCandidate, "utf8");
  const b = Buffer.from(trimmedExpected, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function extractVerifyToken(request: NextRequest): string | null {
  const headerToken = request.headers.get("x-quota-verify-token");
  if (headerToken && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  const auth = request.headers.get("authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return null;
}

export interface QuotaRuntimeVerifyDeps {
  readonly fetchFn?: typeof fetch;
  readonly restUrlOverride?: string;
  readonly restTokenOverride?: string;
}

/**
 * Isolated, disabled-by-default server diagnostic handler for verifying deployed
 * Vercel -> Upstash Redis connectivity, Lua sliding-window reservation, and fail-closed cleanup.
 */
export async function handleQuotaRuntimeVerifyPost(
  request: NextRequest,
  deps: QuotaRuntimeVerifyDeps = {}
): Promise<NextResponse> {
  if (!isDiagnosticEnabled()) {
    return NextResponse.json(
      { ok: false, error: "Diagnostic endpoint disabled." },
      { status: 404, headers: createNoStoreHeaders() }
    );
  }

  const providedToken = extractVerifyToken(request);
  if (!timingSafeTokenMatches(providedToken, process.env.UPSTASH_RUNTIME_VERIFY_TOKEN)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized diagnostic request." },
      { status: 403, headers: createNoStoreHeaders() }
    );
  }

  const restUrl = deps.restUrlOverride ?? process.env.UPSTASH_REDIS_REST_URL?.trim();
  const restToken = deps.restTokenOverride ?? process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!restUrl || !restToken) {
    return NextResponse.json(
      {
        ok: false,
        error: "Upstash Redis credentials are not configured in this runtime environment.",
      },
      { status: 503, headers: createNoStoreHeaders() }
    );
  }

  const startedAtMs = Date.now();
  const randomSuffix = crypto.randomBytes(6).toString("hex");
  const accountScope = `railradar:vercel_runtime_verify_${randomSuffix}`;
  const periodId = `vercel-rt-${randomSuffix}`;
  const period = {
    periodId,
    startsAtMs: startedAtMs - 60_000,
    endsAtMs: startedAtMs + 3_600_000,
    limit: 2,
    requireInitialized: true,
  } as const;
  const shortWindow = { maxRequests: 2, windowMs: 60_000 } as const;

  const keys = buildQuotaStorageKeys({
    provider: "railradar",
    accountScope,
    periodId,
  });
  const syntheticKeysToDelete = [
    keys.activePeriodKey,
    keys.periodCounterKey,
    keys.periodInitKey,
    keys.exhaustedKey,
    keys.blockedUntilKey,
    keys.shortWindowKey,
    keys.ledgerHashKey,
  ];

  let backend: UpstashRestQuotaStoreBackend;
  try {
    backend = new UpstashRestQuotaStoreBackend({
      restUrl,
      restToken,
      fetchFn: deps.fetchFn,
      implementationStage: "adapter-implemented",
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof QuotaStoreFailureError
            ? "Configured Upstash Redis settings failed validation."
            : "Failed to initialize Redis diagnostic adapter.",
      },
      { status: 503, headers: createNoStoreHeaders() }
    );
  }

  let cleanupDeletedKeys = 0;
  try {
    await backend.initializeAccountingPeriod({
      provider: "railradar",
      accountScope,
      period,
      initialCount: 0,
      nowMs: startedAtMs,
    });

    const r1 = await backend.reserveUpstreamDispatch({
      provider: "railradar",
      accountScope,
      units: 1,
      period,
      shortWindow,
      nowMs: startedAtMs,
    });
    const r2 = await backend.reserveUpstreamDispatch({
      provider: "railradar",
      accountScope,
      units: 1,
      period,
      shortWindow,
      nowMs: startedAtMs + 1,
    });
    const r3 = await backend.reserveUpstreamDispatch({
      provider: "railradar",
      accountScope,
      units: 1,
      period,
      shortWindow,
      nowMs: startedAtMs + 2,
    });

    const passed =
      r1.allowed &&
      r1.periodCount === 1 &&
      r2.allowed &&
      r2.periodCount === 2 &&
      !r3.allowed &&
      r3.reason === "period-exhausted";

    cleanupDeletedKeys = await backend.deleteSyntheticVerificationKeys(syntheticKeysToDelete);

    return NextResponse.json(
      {
        ok: passed,
        checkedAtIso: new Date().toISOString(),
        runtimeVerified: passed,
        latencyMs: Date.now() - startedAtMs,
        checks: {
          initializePeriod: "pass",
          firstReserve: r1.allowed ? "pass" : "fail",
          secondReserve: r2.allowed ? "pass" : "fail",
          exhaustionReject: !r3.allowed && r3.reason === "period-exhausted" ? "pass" : "fail",
          cleanupDeletedKeys,
        },
        note: "Disable UPSTASH_RUNTIME_VERIFY_ENABLED immediately after confirming verification.",
      },
      { status: passed ? 200 : 500, headers: createNoStoreHeaders() }
    );
  } catch (err) {
    try {
      cleanupDeletedKeys = await backend.deleteSyntheticVerificationKeys(syntheticKeysToDelete);
    } catch {
      // ignore secondary cleanup failure
    }
    return NextResponse.json(
      {
        ok: false,
        runtimeVerified: false,
        errorCode: err instanceof QuotaStoreFailureError ? err.code : "QUOTA_VERIFY_FAILED",
        cleanupDeletedKeys,
      },
      { status: 503, headers: createNoStoreHeaders() }
    );
  }
}
