import { NextResponse, type NextRequest } from "next/server";
import {
  isSupportedDemoJourneyScenario,
  isSupportedDemoJourneyTrainNumber,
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
import type { TrainJourneyResponse, ValidatedRouteGeometry } from "../railradar/types";
import {
  QueryValidationError,
  validateJourneyDate,
  validateTrainNumber,
} from "../railradar/validation";
import {
  ElevationServiceError,
  getRouteElevationProfile,
  type ElevationServiceDependencies,
} from "./client";
import { buildDemoElevationProfile } from "./demo-elevation";

export interface ElevationRouteHandlerDeps extends ElevationServiceDependencies {
  readonly railRadarQuotaState?: RailRadarQuotaState;
  readonly now?: () => number;
}

function buildElevationErrorJson(
  error: unknown,
  fallbackMessage: string
): NextResponse {
  if (error instanceof QueryValidationError) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_QUERY",
          message: error.message,
        },
      },
      { status: 400, headers: createNoStoreHeaders() }
    );
  }

  if (error instanceof ElevationServiceError) {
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
    {
      error: {
        code: "PROVIDER_ERROR",
        message: fallbackMessage,
      },
    },
    { status: 502, headers: createNoStoreHeaders() }
  );
}

/**
 * Handles `GET /api/trains/[number]/elevation?date=YYYY-MM-DD[&demo=...]` using ONLY
 * trusted server-side cached journey/route geometry or explicit demo fixtures — never triggering
 * automatic RailRadar upstream calls.
 */
export async function handleTrainElevationGet(
  request: NextRequest,
  rawNumber: string,
  deps: ElevationRouteHandlerDeps = {}
): Promise<NextResponse> {
  const rawDate = request.nextUrl.searchParams.get("date");
  const hasDemoParam = request.nextUrl.searchParams.has("demo");
  const demoScenario = request.nextUrl.searchParams.get("demo");
  const clientKey = extractClientKey(request);

  try {
    const trainNumber = validateTrainNumber(rawNumber);
    const departureDate = validateJourneyDate(rawDate);
    const policy = getServerDeploymentPolicy({
      hasOpenTopoKeyOverride: Boolean(deps.apiKey),
      allowNonCommercialElevationLocal: deps.allowNonCommercialLocal,
    });

    if (
      request.nextUrl.searchParams.has("weather") ||
      request.nextUrl.searchParams.has("discover")
    ) {
      throw new ElevationServiceError(
        "INVALID_QUERY",
        400,
        "Unsupported verification query parameters for elevation endpoint."
      );
    }

    if (hasDemoParam) {
      if (!policy.demo.enabled) {
        throw new ElevationServiceError(
          "DEMO_DISABLED",
          403,
          policy.demo.message
        );
      }
      if (!isSupportedDemoJourneyScenario(demoScenario)) {
        throw new ElevationServiceError(
          "INVALID_QUERY",
          400,
          "Unsupported demo elevation scenario requested."
        );
      }
      if (!isSupportedDemoJourneyTrainNumber(trainNumber)) {
        throw new ElevationServiceError(
          "INVALID_QUERY",
          400,
          "Demo fixtures are limited to designated verification train 12951."
        );
      }
      const demoJourney = buildDemoJourneyFixture(demoScenario, trainNumber, departureDate);
      if (!demoJourney) {
        throw new ElevationServiceError(
          "INVALID_QUERY",
          400,
          "Unsupported demo elevation scenario requested."
        );
      }
      const demoElevation = buildDemoElevationProfile(demoJourney, demoScenario);
      return NextResponse.json(demoElevation, {
        status: 200,
        headers: createNoStoreHeaders(),
      });
    }

    if (!policy.elevation.enabled && !(deps.fetchFn !== undefined && policy.mode === "test")) {
      throw new ElevationServiceError(
        policy.elevation.reason === "missing-commercial-approval"
          ? "COMMERCIAL_DISABLED"
          : "FEATURE_DISABLED",
        policy.elevation.reason === "missing-commercial-approval" ? 403 : 503,
        policy.elevation.message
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
        throw new ElevationServiceError(
          "PROVIDER_ERROR",
          503,
          "Shared railway route context store is temporarily unavailable. Please try again shortly."
        );
      }
      throw err;
    }

    if (!resolvedContext) {
      throw new ElevationServiceError(
        "JOURNEY_GEOMETRY_EXPIRED",
        409,
        "Validated railway route geometry is unavailable or expired on the server. Reload the journey page first before generating terrain elevation."
      );
    }

    const trustedJourney: TrainJourneyResponse = resolvedContext.journey;
    const geometryOverride: ValidatedRouteGeometry | null =
      trustedJourney.routeGeometry?.scheduledRoute ?? null;

    const elevationProfile = await getRouteElevationProfile(
      {
        journey: trustedJourney,
        geometryOverride,
        clientKey,
      },
      deps
    );

    return NextResponse.json(elevationProfile, {
      status: 200,
      headers: createNoStoreHeaders(),
    });
  } catch (error) {
    return buildElevationErrorJson(
      error,
      "Unable to generate terrain elevation profile right now."
    );
  }
}
