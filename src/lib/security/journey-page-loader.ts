import {
  isSupportedDemoJourneyScenario,
  isSupportedDemoJourneyTrainNumber,
  isSupportedDiscoveryDemoVariant,
  isSupportedWeatherDemoVariant,
  type PublicFeatureCapabilities,
} from "../capabilities";
import { getPublicFeatureCapabilities, getServerDeploymentPolicy } from "../policy";
import { getTrainLiveStatus, RailRadarServiceError } from "../railradar/client";
import { buildDemoJourneyFixture } from "../railradar/demo-fixtures";
import { extractClientKeyFromHeaders, type HeaderLookup } from "../railradar/http";
import type { TrainJourneyResponse, TrainNotRunningDetails, TrainSearchErrorCode } from "../railradar/types";
import {
  QueryValidationError,
  validateJourneyDate,
  validateTrainNumber,
} from "../railradar/validation";

export interface JourneyPageInitialError {
  readonly code: TrainSearchErrorCode;
  readonly message: string;
  readonly retryAfterSeconds?: number;
  readonly details?: TrainNotRunningDetails;
}

export interface ResolvedJourneyPageData {
  readonly capabilities: PublicFeatureCapabilities;
  readonly demoScenario: string | null;
  readonly weatherScenario: string | null;
  readonly discoverScenario: string | null;
  readonly initialJourney: TrainJourneyResponse | null;
  readonly initialError: JourneyPageInitialError | null;
}

function readSingleQueryParam(
  searchParams: Record<string, string | string[] | undefined>,
  key: string
): {
  readonly present: boolean;
  readonly value: string | null;
  readonly multiple: boolean;
} {
  if (!Object.prototype.hasOwnProperty.call(searchParams, key)) {
    return { present: false, value: null, multiple: false };
  }
  const raw = searchParams[key];
  if (raw === undefined) {
    return { present: false, value: null, multiple: false };
  }
  if (Array.isArray(raw)) {
    return { present: true, value: null, multiple: true };
  }
  return { present: true, value: raw, multiple: false };
}

/**
 * Resolves SSR journey page state under strict centralized deployment & demo policies.
 * Never falls through to live RailRadar calls when any demo/verification parameter is
 * rejected or when live tracking is disabled by deployment policy.
 */
export async function resolveJourneyPageInitialData(params: {
  readonly trainNumber: string;
  readonly departureDate: string;
  readonly searchParams: Record<string, string | string[] | undefined>;
  readonly headers: HeaderLookup;
  readonly allowMixedSubParams?: boolean;
}): Promise<ResolvedJourneyPageData> {
  const policy = getServerDeploymentPolicy();
  const capabilities = getPublicFeatureCapabilities(policy);

  const demoQ = readSingleQueryParam(params.searchParams, "demo");
  const weatherQ = readSingleQueryParam(params.searchParams, "weather");
  const discoverQ = readSingleQueryParam(params.searchParams, "discover");

  const hasAnyVerificationParam =
    demoQ.present || weatherQ.present || discoverQ.present;

  if (hasAnyVerificationParam) {
    if (!policy.demo.enabled) {
      return {
        capabilities,
        demoScenario: null,
        weatherScenario: null,
        discoverScenario: null,
        initialJourney: null,
        initialError: {
          code: "DEMO_DISABLED",
          message: policy.demo.message,
        },
      };
    }

    if (
      demoQ.multiple ||
      weatherQ.multiple ||
      discoverQ.multiple ||
      !demoQ.present ||
      !isSupportedDemoJourneyScenario(demoQ.value)
    ) {
      return {
        capabilities,
        demoScenario: null,
        weatherScenario: null,
        discoverScenario: null,
        initialJourney: null,
        initialError: {
          code: "INVALID_QUERY",
          message: "Unsupported or conflicting demo scenario parameters.",
        },
      };
    }

    if (params.allowMixedSubParams === false && (weatherQ.present || discoverQ.present)) {
      return {
        capabilities,
        demoScenario: null,
        weatherScenario: null,
        discoverScenario: null,
        initialJourney: null,
        initialError: {
          code: "INVALID_QUERY",
          message: "Unsupported verification query parameters on this view.",
        },
      };
    }

    if (weatherQ.present && !isSupportedWeatherDemoVariant(weatherQ.value)) {
      return {
        capabilities,
        demoScenario: null,
        weatherScenario: null,
        discoverScenario: null,
        initialJourney: null,
        initialError: {
          code: "INVALID_QUERY",
          message: "Unsupported demo weather variant requested.",
        },
      };
    }

    if (discoverQ.present && !isSupportedDiscoveryDemoVariant(discoverQ.value)) {
      return {
        capabilities,
        demoScenario: null,
        weatherScenario: null,
        discoverScenario: null,
        initialJourney: null,
        initialError: {
          code: "INVALID_QUERY",
          message: "Unsupported demo discovery variant requested.",
        },
      };
    }

    if (!isSupportedDemoJourneyTrainNumber(params.trainNumber)) {
      return {
        capabilities,
        demoScenario: null,
        weatherScenario: null,
        discoverScenario: null,
        initialJourney: null,
        initialError: {
          code: "INVALID_QUERY",
          message: "Demo fixtures are restricted to designated verification train 12951.",
        },
      };
    }

    const demoFixture = buildDemoJourneyFixture(
      demoQ.value,
      params.trainNumber,
      params.departureDate
    );

    if (!demoFixture) {
      return {
        capabilities,
        demoScenario: null,
        weatherScenario: null,
        discoverScenario: null,
        initialJourney: null,
        initialError: {
          code: "INVALID_QUERY",
          message: "Unable to load requested demo journey scenario.",
        },
      };
    }

    return {
      capabilities,
      demoScenario: demoQ.value,
      weatherScenario: weatherQ.value,
      discoverScenario: discoverQ.value,
      initialJourney: demoFixture,
      initialError: null,
    };
  }

  if (!policy.liveTracking.enabled) {
    if (policy.mode === "portfolio") {
      try {
        const canonicalTrainNumber = validateTrainNumber(params.trainNumber);
        const canonicalDate = validateJourneyDate(params.departureDate);
        if (isSupportedDemoJourneyTrainNumber(canonicalTrainNumber)) {
          const curatedFixture = buildDemoJourneyFixture(
            "running",
            canonicalTrainNumber,
            canonicalDate
          );
          if (curatedFixture) {
            return {
              capabilities,
              demoScenario: "running",
              weatherScenario: null,
              discoverScenario: null,
              initialJourney: curatedFixture,
              initialError: null,
            };
          }
        }
        return {
          capabilities,
          demoScenario: null,
          weatherScenario: null,
          discoverScenario: null,
          initialJourney: null,
          initialError: {
            code: "FEATURE_DISABLED",
            message:
              "Portfolio mode includes curated sample trains 12951 and 02951 only. Arbitrary live train lookup is disabled.",
          },
        };
      } catch (err) {
        return {
          capabilities,
          demoScenario: null,
          weatherScenario: null,
          discoverScenario: null,
          initialJourney: null,
          initialError: {
            code: "INVALID_QUERY",
            message:
              err instanceof QueryValidationError
                ? err.message
                : "Invalid train number or origin departure date.",
          },
        };
      }
    }

    return {
      capabilities,
      demoScenario: null,
      weatherScenario: null,
      discoverScenario: null,
      initialJourney: null,
      initialError: {
        code: "FEATURE_DISABLED",
        message: policy.liveTracking.message,
      },
    };
  }

  const clientKey = extractClientKeyFromHeaders(params.headers, { isSsr: true });
  try {
    const initialJourney = await getTrainLiveStatus({
      number: params.trainNumber,
      date: params.departureDate,
      clientKey,
    });
    return {
      capabilities,
      demoScenario: null,
      weatherScenario: null,
      discoverScenario: null,
      initialJourney,
      initialError: null,
    };
  } catch (error) {
    if (error instanceof RailRadarServiceError) {
      return {
        capabilities,
        demoScenario: null,
        weatherScenario: null,
        discoverScenario: null,
        initialJourney: null,
        initialError: {
          code: error.code,
          message: error.message,
          retryAfterSeconds: error.retryAfterSeconds,
          details: error.details,
        },
      };
    }
    return {
      capabilities,
      demoScenario: null,
      weatherScenario: null,
      discoverScenario: null,
      initialJourney: null,
      initialError: {
        code: "UPSTREAM_ERROR",
        message: "Unable to load live journey information right now.",
      },
    };
  }
}
