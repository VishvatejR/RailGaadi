import { NextResponse, type NextRequest } from "next/server";
import {
  isSupportedDemoJourneyScenario,
  isSupportedDemoJourneyTrainNumber,
  isSupportedWeatherDemoVariant,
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
  getJourneyWeather,
  WeatherServiceError,
  type WeatherServiceDependencies,
} from "./client";
import { buildDemoJourneyWeather } from "./demo-weather";

export interface WeatherRouteHandlerDeps extends WeatherServiceDependencies {
  readonly railRadarQuotaState?: RailRadarQuotaState;
  readonly now?: () => number;
}

function buildWeatherErrorJson(error: unknown, fallback: string): NextResponse {
  if (error instanceof QueryValidationError) {
    return NextResponse.json(
      { error: { code: "INVALID_QUERY", message: error.message } },
      { status: 400, headers: createNoStoreHeaders() }
    );
  }
  if (error instanceof WeatherServiceError) {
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

/**
 * Handles `GET /api/trains/[number]/weather?date=YYYY-MM-DD[&demo=...][&weather=...][&station=CODE][&refresh=1]`
 * strictly using already-cached RailRadar coordinates or explicit demo fixtures.
 * Never triggers upstream RailRadar requests solely for weather.
 */
export async function handleTrainWeatherGet(
  request: NextRequest,
  rawNumber: string,
  deps: WeatherRouteHandlerDeps = {}
): Promise<NextResponse> {
  const rawDate = request.nextUrl.searchParams.get("date");
  const hasDemoParam = request.nextUrl.searchParams.has("demo");
  const demoScenario = request.nextUrl.searchParams.get("demo");
  const hasWeatherVar = request.nextUrl.searchParams.has("weather");
  const weatherVariant = request.nextUrl.searchParams.get("weather");
  const stationParam = request.nextUrl.searchParams.get("station");
  const sequenceParam = request.nextUrl.searchParams.get("sequence");
  const forceRefresh = request.nextUrl.searchParams.get("refresh") === "1";
  const clientKey = extractClientKey(request);

  try {
    const trainNumber = validateTrainNumber(rawNumber);
    const departureDate = validateJourneyDate(rawDate);
    const policy = getServerDeploymentPolicy({
      hasOpenWeatherKeyOverride: Boolean(deps.apiKey),
    });

    if (request.nextUrl.searchParams.has("discover")) {
      throw new WeatherServiceError(
        "INVALID_QUERY",
        400,
        "Unsupported discovery query parameter on weather endpoint."
      );
    }

    if (hasWeatherVar && !hasDemoParam) {
      throw new WeatherServiceError(
        policy.demo.enabled ? "INVALID_QUERY" : "DEMO_DISABLED",
        policy.demo.enabled ? 400 : 403,
        policy.demo.enabled
          ? "The `weather` verification variant parameter requires an authorized `demo` scenario."
          : policy.demo.message
      );
    }

    let parsedSequence: number | undefined;
    if (sequenceParam !== null && sequenceParam.trim() !== "") {
      const seqNum = Number.parseInt(sequenceParam.trim(), 10);
      if (!Number.isInteger(seqNum) || seqNum <= 0 || String(seqNum) !== sequenceParam.trim()) {
        throw new WeatherServiceError(
          "INVALID_QUERY",
          400,
          "Invalid station stop sequence number."
        );
      }
      parsedSequence = seqNum;
    }

    if (hasDemoParam) {
      if (!policy.demo.enabled) {
        throw new WeatherServiceError(
          "DEMO_DISABLED",
          403,
          policy.demo.message
        );
      }
      if (!isSupportedDemoJourneyScenario(demoScenario)) {
        throw new WeatherServiceError(
          "INVALID_QUERY",
          400,
          "Unsupported demo journey scenario requested for weather."
        );
      }
      if (!isSupportedDemoJourneyTrainNumber(trainNumber)) {
        throw new WeatherServiceError(
          "INVALID_QUERY",
          400,
          "Demo fixtures are limited to designated verification train 12951."
        );
      }
      if (hasWeatherVar && !isSupportedWeatherDemoVariant(weatherVariant)) {
        throw new WeatherServiceError(
          "INVALID_QUERY",
          400,
          "Unsupported demo weather variant requested."
        );
      }
      const demoJourney = buildDemoJourneyFixture(demoScenario, trainNumber, departureDate);
      if (!demoJourney) {
        throw new WeatherServiceError(
          "INVALID_QUERY",
          400,
          "Unsupported demo journey scenario requested for weather."
        );
      }
      const demoWeather = buildDemoJourneyWeather(demoJourney, demoScenario, weatherVariant);
      return NextResponse.json(demoWeather, {
        status: 200,
        headers: createNoStoreHeaders(),
      });
    }

    if (!policy.weather.enabled && !(deps.fetchFn !== undefined && policy.mode === "test")) {
      throw new WeatherServiceError(
        "FEATURE_DISABLED",
        503,
        policy.weather.message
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
        throw new WeatherServiceError(
          "PROVIDER_ERROR",
          503,
          "Shared railway route context store is temporarily unavailable. Please try again shortly."
        );
      }
      throw err;
    }

    if (!resolvedContext) {
      throw new WeatherServiceError(
        "JOURNEY_EXPIRED",
        409,
        "Journey route context is unavailable or expired on the server. Reload the journey page first to refresh railway coordinates before requesting weather."
      );
    }

    const weatherData = await getJourneyWeather(resolvedContext.journey, {
      ...deps,
      clientKey,
      forceRefresh,
      singleStationCode: stationParam !== null ? stationParam.trim() : undefined,
      singleStationSequence: parsedSequence,
    });

    return NextResponse.json(weatherData, {
      status: 200,
      headers: createNoStoreHeaders(),
    });
  } catch (error) {
    return buildWeatherErrorJson(error, "Unable to load journey weather right now.");
  }
}
