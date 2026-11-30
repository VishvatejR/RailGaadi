import { NextResponse, type NextRequest } from "next/server";
import { getServerDeploymentPolicy } from "../policy";
import { getTrainRouteGeometry, RailRadarServiceError, type RailRadarDependencies } from "./client";
import {
  buildRailRadarErrorResponse,
  createNoStoreHeaders,
  extractClientKey,
} from "./http";

/**
 * Handles `GET /api/trains/[number]/route` using shared quota, caching, and error mapping.
 */
export async function handleTrainRouteGet(
  request: NextRequest,
  rawNumber: string,
  deps?: RailRadarDependencies
): Promise<NextResponse> {
  const clientKey = extractClientKey(request);

  try {
    const policy = getServerDeploymentPolicy({
      hasRailRadarKeyOverride: Boolean(deps?.apiKey),
    });

    if (
      request.nextUrl.searchParams.has("demo") ||
      request.nextUrl.searchParams.has("weather") ||
      request.nextUrl.searchParams.has("discover")
    ) {
      throw new RailRadarServiceError(
        policy.demo.enabled ? "INVALID_QUERY" : "DEMO_DISABLED",
        policy.demo.enabled ? 400 : 403,
        policy.demo.enabled
          ? "Verification parameters are not supported on route geometry API."
          : policy.demo.message
      );
    }

    if (!policy.liveTracking.enabled && !(deps?.fetchFn !== undefined && policy.mode === "test")) {
      throw new RailRadarServiceError(
        "FEATURE_DISABLED",
        503,
        policy.liveTracking.message
      );
    }

    const payload = await getTrainRouteGeometry(
      {
        number: rawNumber,
        clientKey,
      },
      deps
    );

    return NextResponse.json(payload, {
      status: 200,
      headers: createNoStoreHeaders(),
    });
  } catch (error) {
    return buildRailRadarErrorResponse(
      error,
      "Unable to load train route geometry right now."
    );
  }
}
