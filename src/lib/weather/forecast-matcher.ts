import type {
  NormalizedWeatherMeasurement,
  OpenWeatherForecastSeries,
  WeatherForecastMatchStatus,
} from "./types";

export const DEFAULT_FORECAST_MATCH_TOLERANCE_MINUTES = 90;

export interface ForecastMatchResult {
  readonly status: WeatherForecastMatchStatus;
  readonly matchedSlot: NormalizedWeatherMeasurement | null;
  readonly deltaMinutes: number | null;
}

/**
 * Matches an eligible upcoming UTC arrival timestamp against OpenWeather's discrete 3-hour
 * forecast slots.
 *
 * Separation of rules:
 * - Past observed arrivals always return `"past-arrival"` (never receive future forecasts).
 * - Scheduled/estimated arrivals earlier than `evaluatedAtMs` return `"eta-outdated"`
 *   (not treated as future even if <90 minutes ago).
 * - The `±90-minute` tolerance applies strictly to finding the closest provider forecast
 *   timestamp around an eligible (`>= evaluatedAtMs`) arrival inside the available horizon.
 */
export function matchForecastSlotToArrival(params: {
  readonly arrivalTimestampIso: string | null;
  readonly arrivalProvenance?: "estimated" | "scheduled" | "observed" | null;
  readonly series: OpenWeatherForecastSeries | null;
  readonly evaluatedAtMs?: number;
  readonly maxToleranceMinutes?: number;
}): ForecastMatchResult {
  const { arrivalTimestampIso, arrivalProvenance = null, series } = params;
  const evaluatedAtMs = params.evaluatedAtMs ?? Date.now();
  const maxToleranceMs =
    (params.maxToleranceMinutes ?? DEFAULT_FORECAST_MATCH_TOLERANCE_MINUTES) * 60_000;

  if (arrivalProvenance === "observed") {
    return { status: "past-arrival", matchedSlot: null, deltaMinutes: null };
  }

  if (!arrivalTimestampIso) {
    return { status: "arrival-unavailable", matchedSlot: null, deltaMinutes: null };
  }

  const arrivalMs = Date.parse(arrivalTimestampIso);
  if (!Number.isFinite(arrivalMs)) {
    return { status: "arrival-unavailable", matchedSlot: null, deltaMinutes: null };
  }

  // Arrivals strictly in the past relative to evaluation time are ineligible for future forecasts.
  if (arrivalMs < evaluatedAtMs) {
    return { status: "eta-outdated", matchedSlot: null, deltaMinutes: null };
  }

  if (!series || series.slots.length === 0) {
    return { status: "outside-horizon", matchedSlot: null, deltaMinutes: null };
  }

  let bestSlot: NormalizedWeatherMeasurement | null = null;
  let bestAbsDiffMs = Infinity;
  let bestSignedDiffMs = 0;

  for (const slot of series.slots) {
    if (!slot.forecastForIso) {
      continue;
    }
    const slotMs = Date.parse(slot.forecastForIso);
    if (!Number.isFinite(slotMs)) {
      continue;
    }
    const signedDiff = slotMs - arrivalMs;
    const absDiff = Math.abs(signedDiff);
    if (absDiff < bestAbsDiffMs) {
      bestAbsDiffMs = absDiff;
      bestSignedDiffMs = signedDiff;
      bestSlot = slot;
    }
  }

  if (!bestSlot || bestAbsDiffMs > maxToleranceMs) {
    return { status: "outside-horizon", matchedSlot: null, deltaMinutes: null };
  }

  return {
    status: "matched",
    matchedSlot: bestSlot,
    deltaMinutes: Math.round(bestSignedDiffMs / 60_000),
  };
}
