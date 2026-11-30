import { NextResponse, type NextRequest } from "next/server";
import {
  isSupportedDemoJourneyScenario,
  isSupportedDemoJourneyTrainNumber,
  isSupportedDiscoveryDemoVariant,
} from "../capabilities";
import { getServerDeploymentPolicy } from "../policy";
import { QuotaStoreFailureError } from "../quota-store";
import { resolveSharedEnrichmentJourneyContext } from "../railradar/context";
import { buildDemoJourneyFixture } from "../railradar/demo-fixtures";
import { createNoStoreHeaders, extractClientKey } from "../railradar/http";
import {
  getSharedQuotaState,
  type RailRadarQuotaState,
} from "../railradar/quota";
import {
  QueryValidationError,
  validateJourneyDate,
  validateTrainNumber,
} from "../railradar/validation";
import {
  DiscoveryServiceError,
  getJourneyGeographicalDiscovery,
  type DiscoveryServiceDependencies,
} from "./client";
import { buildDemoJourneyDiscovery } from "./demo-discovery";
import type { DiscoveryFilterGroup } from "./types";

export interface DiscoveryRouteHandlerDeps extends DiscoveryServiceDependencies {
  readonly railRadarQuotaState?: RailRadarQuotaState;
  readonly now?: () => number;
}

function buildDiscoveryErrorJson(error: unknown, fallback: string): NextResponse {
  if (error instanceof QueryValidationError) {
    return NextResponse.json(
      { error: { code: "INVALID_QUERY", message: error.message } },
      { status: 400, headers: createNoStoreHeaders() }
    );
  }
  if (error instanceof DiscoveryServiceError) {
    const headers = new Headers(createNoStoreHeaders());
    if (error.retryAfterSeconds) {
      headers.set("Retry-After", String(error.retryAfterSeconds));
    }
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.retryAfterSeconds
            ? { retryAfterSeconds: error.retryAfterSeconds }
            : {}),
        },
      },
      { status: error.httpStatus, headers }
    );
  }
  return NextResponse.json(
    { error: { code: "PROVIDER_ERROR", message: fallback } },
    { status: 502, headers: createNoStoreHeaders() }
  );
}

function parseFilterGroupsParam(
  raw: string | null
): readonly Exclude<DiscoveryFilterGroup, "all">[] | undefined {
  if (!raw || raw.trim() === "" || raw.trim() === "all") {
    return undefined;
  }
  const allowed = new Set<Exclude<DiscoveryFilterGroup, "all">>([
    "nature",
    "landmarks",
    "railway",
    "cities",
  ]);
  const parts = raw
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter((p): p is Exclude<DiscoveryFilterGroup, "all"> =>
      allowed.has(p as Exclude<DiscoveryFilterGroup, "all">)
    );
  return parts.length > 0 ? parts : undefined;
}

/**
 * Handles `GET /api/trains/[number]/discovery?date=YYYY-MM-DD[&section=N][&radius=M][&categories=...][&refresh=1][&demo=...]`
 * strictly reusing cached RailRadar coordinates or explicit demo fixtures (`0` extra RailRadar calls).
 */
export async function handleTrainDiscoveryGet(
  request: NextRequest,
  rawNumber: string,
  deps: DiscoveryRouteHandlerDeps = {}
): Promise<NextResponse> {
  const rawDate = request.nextUrl.searchParams.get("date");
  const hasDemoParam = request.nextUrl.searchParams.has("demo");
  const demoScenario = request.nextUrl.searchParams.get("demo");
  const hasDiscoverVar = request.nextUrl.searchParams.has("discover");
  const discoveryVariant = request.nextUrl.searchParams.get("discover");
  const sectionParam = request.nextUrl.searchParams.get("section");
  const radiusParam = request.nextUrl.searchParams.get("radius");
  const categoriesParam = request.nextUrl.searchParams.get("categories");
  const forceRefresh = request.nextUrl.searchParams.get("refresh") === "1";
  const clientKey = extractClientKey(request);

  try {
    const trainNumber = validateTrainNumber(rawNumber);
    const departureDate = validateJourneyDate(rawDate);
    const policy = getServerDeploymentPolicy({
      allowNonCommercialDiscoveryLocal: deps.allowNonCommercialLocal,
    });

    if (request.nextUrl.searchParams.has("weather")) {
      throw new DiscoveryServiceError(
        "INVALID_QUERY",
        400,
        "Unsupported weather query parameter on discovery endpoint."
      );
    }

    if (hasDiscoverVar && !hasDemoParam) {
      throw new DiscoveryServiceError(
        policy.demo.enabled ? "INVALID_QUERY" : "DEMO_DISABLED",
        policy.demo.enabled ? 400 : 403,
        policy.demo.enabled
          ? "The `discover` verification variant parameter requires an authorized `demo` scenario."
          : policy.demo.message
      );
    }

    let sectionIndex: number | undefined;
    if (sectionParam !== null && sectionParam.trim() !== "") {
      const parsed = Number.parseInt(sectionParam.trim(), 10);
      if (!Number.isInteger(parsed) || parsed < 0 || String(parsed) !== sectionParam.trim()) {
        throw new DiscoveryServiceError(
          "INVALID_QUERY",
          400,
          "Invalid discovery corridor section index."
        );
      }
      sectionIndex = parsed;
    }

    let radiusMeters: number | undefined;
    if (radiusParam !== null && radiusParam.trim() !== "") {
      const parsed = Number.parseInt(radiusParam.trim(), 10);
      if (!Number.isInteger(parsed) || parsed < 500 || parsed > 8_000) {
        throw new DiscoveryServiceError(
          "INVALID_QUERY",
          400,
          "Corridor search radius must be between 500 and 8,000 meters."
        );
      }
      radiusMeters = parsed;
    }

    const filterGroups = parseFilterGroupsParam(categoriesParam);

    if (hasDemoParam) {
      if (!policy.demo.enabled) {
        throw new DiscoveryServiceError(
          "DEMO_DISABLED",
          403,
          policy.demo.message
        );
      }
      if (!isSupportedDemoJourneyScenario(demoScenario)) {
        throw new DiscoveryServiceError(
          "INVALID_QUERY",
          400,
          "Unsupported demo journey scenario requested for discovery."
        );
      }
      if (!isSupportedDemoJourneyTrainNumber(trainNumber)) {
        throw new DiscoveryServiceError(
          "INVALID_QUERY",
          400,
          "Demo fixtures are limited to designated verification train 12951."
        );
      }
      if (hasDiscoverVar && !isSupportedDiscoveryDemoVariant(discoveryVariant)) {
        throw new DiscoveryServiceError(
          "INVALID_QUERY",
          400,
          "Unsupported demo discovery variant requested."
        );
      }
      const demoJourney = buildDemoJourneyFixture(demoScenario, trainNumber, departureDate);
      if (!demoJourney) {
        throw new DiscoveryServiceError(
          "INVALID_QUERY",
          400,
          "Unsupported demo journey scenario requested for discovery."
        );
      }

      const demoResult = buildDemoJourneyDiscovery(demoJourney, demoScenario, {
        variant: discoveryVariant,
        sectionIndex,
      });

      if (!demoResult) {
        throw new DiscoveryServiceError(
          "GEOMETRY_UNAVAILABLE",
          422,
          demoJourney.status === "cancelled" || demoJourney.routeGeometry?.hasSchematicFallback
            ? "Validated railway track geometry is unavailable for schematic or cancelled journeys."
            : "Validated track geometry is unavailable for this scenario."
        );
      }

      return NextResponse.json(demoResult, {
        status: 200,
        headers: createNoStoreHeaders(),
      });
    }

    if (!policy.discovery.enabled && !(deps.fetchFn !== undefined && policy.mode === "test")) {
      throw new DiscoveryServiceError(
        "FEATURE_DISABLED",
        503,
        policy.discovery.message
      );
    }

    const railQuota = deps.railRadarQuotaState ?? getSharedQuotaState();
    const nowMs = deps.now?.() ?? Date.now();
    let resolvedContext = null;
    try {
      resolvedContext = await resolveSharedEnrichmentJourneyContext({
        quotaState: railQuota,
        trainNumber,
        departureDate,
        backend: deps.quotaStoreBackend,
        nowMs,
      });
    } catch (err) {
      if (err instanceof QuotaStoreFailureError) {
        throw new DiscoveryServiceError(
          "PROVIDER_ERROR",
          503,
          "Shared railway route context store is temporarily unavailable. Please try again shortly."
        );
      }
      throw err;
    }

    if (!resolvedContext) {
      throw new DiscoveryServiceError(
        "JOURNEY_EXPIRED",
        409,
        "Journey route context is unavailable or expired on the server. Reload the journey page first before loading geographical discovery."
      );
    }

    const result = await getJourneyGeographicalDiscovery(resolvedContext.journey, {
      ...deps,
      clientKey,
      sectionIndex,
      radiusMeters,
      filterGroups,
      forceRefresh,
    });

    return NextResponse.json(result, {
      status: 200,
      headers: createNoStoreHeaders(),
    });
  } catch (error) {
    return buildDiscoveryErrorJson(
      error,
      "Unable to load OpenStreetMap geographical discovery right now."
    );
  }
}
