import { NextResponse, type NextRequest } from "next/server";
import { getServerDeploymentPolicy } from "../policy";
import { RailRadarServiceError, searchTrains, type SearchTrainsDependencies } from "./client";
import {
  buildRailRadarErrorResponse,
  createNoStoreHeaders,
  extractClientKey,
} from "./http";

/**
 * Handles `GET /api/trains/search` with injectable dependencies for deterministic unit testing.
 */
export async function handleTrainSearchGet(
  request: NextRequest,
  deps?: SearchTrainsDependencies
): Promise<NextResponse> {
  const query = request.nextUrl.searchParams.get("q");
  const limit = request.nextUrl.searchParams.get("limit");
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
          ? "Verification parameters are not supported on train search endpoint."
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

    const payload = await searchTrains({ query, limit, clientKey }, deps);

    return NextResponse.json(payload, {
      status: 200,
      headers: createNoStoreHeaders(),
    });
  } catch (error) {
    return buildRailRadarErrorResponse(
      error,
      "Unable to complete train search right now."
    );
  }
}
