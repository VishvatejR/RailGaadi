import type { TrainJourneyResponse } from "../railradar/types";
import { mapOpenWeatherConditionCode } from "./conditions";
import { matchForecastSlotToArrival } from "./forecast-matcher";
import { generateWeatherInsights } from "./insights";
import { selectWeatherLocationsForJourney } from "./location-selection";
import type {
  JourneyWeatherResponse,
  NormalizedWeatherMeasurement,
  OpenWeatherForecastSeries,
  StationWeatherForecastItem,
} from "./types";

function makeDemoSlot(params: {
  coords: { lng: number; lat: number };
  name: string;
  evaluatedAtMs: number;
  slotIso: string | null;
  tempC: number | null;
  feelsC: number | null;
  humidity: number | null;
  windKmh: number | null;
  windDeg: number | null;
  pressure: number | null;
  visKm: number | null;
  clouds: number | null;
  code: number | null;
  main: string | null;
  desc: string | null;
  icon: string | null;
  popPct: number | null;
  rainMm: number | null;
  isStale?: boolean;
}): NormalizedWeatherMeasurement {
  return {
    requestedCoords: params.coords,
    providerCoords: params.coords,
    providerLocationName: params.name,
    observedAtIso: new Date(params.evaluatedAtMs - (params.isStale ? 45 * 60_000 : 8 * 60_000)).toISOString(),
    fetchedAtIso: new Date(params.evaluatedAtMs).toISOString(),
    forecastForIso: params.slotIso,
    temperatureC: params.tempC,
    feelsLikeC: params.feelsC,
    humidityPercent: params.humidity,
    windSpeedKmh: params.windKmh,
    windDirectionDeg: params.windDeg,
    pressureHpa: params.pressure,
    visibilityKm: params.visKm,
    cloudCoverPercent: params.clouds,
    condition: mapOpenWeatherConditionCode(params.code, params.main, params.desc, params.icon),
    precipitationProbabilityPercent: params.popPct,
    rainAccumulationMm: params.rainMm,
    rainAccumulationPeriodHours: params.rainMm !== null ? 3 : null,
    snowAccumulationMm: null,
    snowAccumulationPeriodHours: null,
    source: "demo-fixture",
    cached: Boolean(params.isStale),
    freshnessTier: params.isStale ? "stale" : "recent",
    isStale: Boolean(params.isStale),
  };
}

function buildScenarioPreset(stationCode: string, variant: string) {
  const codeUpper = stationCode.toUpperCase();
  if (variant === "thunderstorm") {
    return { code: 211, main: "Thunderstorm", desc: "thunderstorm", icon: "11n", temp: 24.4, feels: 26.8, humidity: 88, wind: 29.5, pressure: 1004, vis: 4.5, clouds: 92, pop: 85, rain: 6.4 };
  }
  if (variant === "clear") {
    return { code: 800, main: "Clear", desc: "clear sky", icon: "01d", temp: 26.2, feels: 26.0, humidity: 38, wind: 11.2, pressure: 1015, vis: 10.0, clouds: 4, pop: 0, rain: null };
  }
  if (variant === "cloudy") {
    return { code: 803, main: "Clouds", desc: "broken clouds", icon: "04d", temp: 23.1, feels: 23.4, humidity: 64, wind: 16.0, pressure: 1012, vis: 9.0, clouds: 76, pop: 20, rain: null };
  }
  if (variant === "missing-data" || variant === "partial") {
    if (codeUpper === "BRC" || codeUpper === "RTM") {
      return { code: null, main: null, desc: null, icon: null, temp: 27.5, feels: null, humidity: 61, wind: 14.0, pressure: null, vis: null, clouds: 48, pop: null, rain: null };
    }
    return { code: 801, main: "Clouds", desc: "few clouds", icon: "02n", temp: 24.0, feels: 24.5, humidity: 58, wind: 12.2, pressure: 1013, vis: 8.5, clouds: 22, pop: null, rain: null };
  }
  if (variant === "rainy") {
    return { code: 501, main: "Rain", desc: "moderate rain", icon: "10n", temp: 25.1, feels: 26.9, humidity: 86, wind: 22.4, pressure: 1007, vis: 5.5, clouds: 88, pop: 80, rain: 4.2 };
  }

  // Realistic MMCT -> NDLS Mumbai-to-Delhi corridor gradient
  if (codeUpper === "ST" || codeUpper === "BRC" || codeUpper === "MMCT") {
    return { code: 500, main: "Rain", desc: "light rain", icon: "10n", temp: 27.6, feels: 29.8, humidity: 82, wind: 19.4, pressure: 1008, vis: 6.5, clouds: 75, pop: 72, rain: 2.3 };
  }
  if (codeUpper === "RTM" || codeUpper === "KOTA") {
    return { code: 802, main: "Clouds", desc: "scattered clouds", icon: "03n", temp: 21.8, feels: 21.5, humidity: 54, wind: 13.7, pressure: 1013, vis: 9.0, clouds: 42, pop: 15, rain: null };
  }
  if (codeUpper === "MTJ" || codeUpper === "NDLS") {
    return { code: 721, main: "Haze", desc: "haze and morning mist", icon: "50d", temp: 16.4, feels: 15.8, humidity: 68, wind: 9.4, pressure: 1017, vis: 4.0, clouds: 20, pop: 0, rain: null };
  }
  return { code: 801, main: "Clouds", desc: "few clouds", icon: "02n", temp: 23.0, feels: 23.2, humidity: 56, wind: 14.4, pressure: 1012, vis: 10.0, clouds: 24, pop: 10, rain: null };
}

/**
 * Generates deterministic, explicitly simulated weather data aligned to a demo or offline
 * verification journey with zero external HTTP calls.
 */
export function buildDemoJourneyWeather(
  journey: TrainJourneyResponse,
  scenarioRaw: string | null | undefined,
  weatherVariantRaw?: string | null
): JourneyWeatherResponse {
  const variant = weatherVariantRaw ?? scenarioRaw ?? "running";
  const evalMs = journey.evaluatedAt ? Date.parse(journey.evaluatedAt) : Date.now();
  const plan = selectWeatherLocationsForJourney(journey);

  if (journey.status === "cancelled") {
    return {
      trainNumber: journey.trainNumber,
      departureDate: journey.departureDate,
      journeyStatus: "cancelled",
      evaluatedAtIso: new Date(evalMs).toISOString(),
      isSimulated: true,
      positionContext: {
        kind: "cancelled",
        locationLabel: null,
        isStaleRailTelemetry: false,
        railObservedAtIso: journey.lastUpdatedAt,
      },
      currentWeather: null,
      destinationForecast: null,
      upcomingStations: [],
      extraEligibleStations: [],
      highlights: [],
      coverageSummary: {
        totalEligibleStops: 0,
        sampledStationsCount: 0,
        matchedForecastsCount: 0,
        unavailableCount: 0,
        partialFailureCount: 0,
        forecastHorizonStartIso: null,
        forecastHorizonEndIso: null,
      },
      warnings: [
        "Simulated cancelled journey: upcoming weather outlook is withheld when service is cancelled.",
      ],
      attribution: {
        label: "Weather data provided by OpenWeather",
        url: "https://openweathermap.org/",
      },
      requestsUsedThisCall: 0,
      cachedAll: true,
    };
  }

  const isStaleWeather = variant === "stale";
  const horizonBaseMs = Math.floor(evalMs / (3 * 3600_000)) * (3 * 3600_000);
  const horizonSlotsMs = Array.from({ length: 16 }, (_, i) => horizonBaseMs + i * 3 * 3600_000);

  let currentWeather: StationWeatherForecastItem | null = null;
  if (plan.currentTarget?.coordinates) {
    const p = buildScenarioPreset(plan.currentTarget.stationCode, variant);
    currentWeather = {
      locationKey: plan.currentTarget.locationKey,
      spatialKey: plan.currentTarget.spatialKey,
      stationCode: plan.currentTarget.stationCode,
      stationName: plan.currentTarget.stationName,
      sequence: plan.currentTarget.sequence,
      distanceKm: plan.currentTarget.distanceKm,
      coordinates: plan.currentTarget.coordinates,
      kind: plan.currentTarget.kind,
      arrivalTimestampIso: null,
      arrivalProvenance: null,
      matchStatus: "matched",
      matchDeltaMinutes: null,
      weather: makeDemoSlot({
        coords: plan.currentTarget.coordinates,
        name: plan.currentTarget.stationName,
        evaluatedAtMs: evalMs,
        slotIso: null,
        tempC: p.temp,
        feelsC: p.feels,
        humidity: p.humidity,
        windKmh: p.wind,
        windDeg: 255,
        pressure: p.pressure,
        visKm: p.vis,
        clouds: p.clouds,
        code: p.code,
        main: p.main,
        desc: p.desc,
        icon: p.icon,
        popPct: null,
        rainMm: p.rain,
        isStale: isStaleWeather,
      }),
      cached: isStaleWeather,
      isCurrentLocalIndependentOfJourney:
        plan.currentTarget.isCurrentLocalIndependentOfJourney,
      errorNote: isStaleWeather ? "Simulated stale cached weather observation." : null,
    };
  }

  const upcomingStations: StationWeatherForecastItem[] = plan.upcomingTargets.map((target, idx) => {
    if (!target.coordinates || (variant === "missing-data" && idx === 1)) {
      return {
        locationKey: target.locationKey,
        spatialKey: target.spatialKey,
        stationCode: target.stationCode,
        stationName: target.stationName,
        sequence: target.sequence,
        distanceKm: target.distanceKm,
        coordinates: null,
        kind: target.kind,
        arrivalTimestampIso: target.arrivalTimestampIso,
        arrivalProvenance: target.arrivalProvenance,
        matchStatus: "location-unavailable",
        matchDeltaMinutes: null,
        weather: null,
        cached: false,
        errorNote: "Simulated missing station coordinates.",
      };
    }

    if (variant === "out-of-horizon" && target.kind === "destination") {
      return {
        locationKey: target.locationKey,
        spatialKey: target.spatialKey,
        stationCode: target.stationCode,
        stationName: target.stationName,
        sequence: target.sequence,
        distanceKm: target.distanceKm,
        coordinates: target.coordinates,
        kind: target.kind,
        arrivalTimestampIso: target.arrivalTimestampIso,
        arrivalProvenance: target.arrivalProvenance,
        matchStatus: "outside-horizon",
        matchDeltaMinutes: null,
        weather: null,
        cached: false,
        errorNote: "Forecast unavailable for arrival time (outside 5-day forecast horizon).",
      };
    }

    const p = buildScenarioPreset(target.stationCode, variant);
    const series: OpenWeatherForecastSeries = {
      spatialKey: target.spatialKey ?? target.locationKey,
      requestedCoords: target.coordinates,
      providerCoords: target.coordinates,
      providerLocationName: target.stationName,
      fetchedAtIso: new Date(evalMs).toISOString(),
      slots: horizonSlotsMs.map((slotMs) =>
        makeDemoSlot({
          coords: target.coordinates!,
          name: target.stationName,
          evaluatedAtMs: evalMs,
          slotIso: new Date(slotMs).toISOString(),
          tempC: p.temp,
          feelsC: p.feels,
          humidity: p.humidity,
          windKmh: p.wind,
          windDeg: 240,
          pressure: p.pressure,
          visKm: p.vis,
          clouds: p.clouds,
          code: p.code,
          main: p.main,
          desc: p.desc,
          icon: p.icon,
          popPct: p.pop,
          rainMm: p.rain,
          isStale: isStaleWeather,
        })
      ),
    };

    const match = matchForecastSlotToArrival({
      arrivalTimestampIso: target.arrivalTimestampIso,
      arrivalProvenance: target.arrivalProvenance,
      series,
      evaluatedAtMs: evalMs,
    });

    return {
      locationKey: target.locationKey,
      spatialKey: target.spatialKey,
      stationCode: target.stationCode,
      stationName: target.stationName,
      sequence: target.sequence,
      distanceKm: target.distanceKm,
      coordinates: target.coordinates,
      kind: target.kind,
      arrivalTimestampIso: target.arrivalTimestampIso,
      arrivalProvenance: target.arrivalProvenance,
      matchStatus: match.status,
      matchDeltaMinutes: match.deltaMinutes,
      weather: match.matchedSlot,
      cached: true,
      errorNote:
        match.status === "outside-horizon"
          ? "Forecast unavailable for arrival time."
          : null,
    };
  });

  const destinationForecast =
    upcomingStations.find((s) => s.kind === "destination") ?? null;

  const matchedCount = upcomingStations.filter((s) => s.matchStatus === "matched").length;
  const warnings: string[] = [
    "Simulated weather fixture active — for verification only (0 OpenWeather upstream calls).",
  ];
  if (journey.status === "completed") {
    warnings.push(
      "Journey completed: historical station forecasts omitted; destination card represents current local weather only."
    );
  }
  if (plan.positionKind === "last-reported") {
    warnings.push(
      "Weather near last reported location — rail telemetry is stale."
    );
  }

  return {
    trainNumber: journey.trainNumber,
    departureDate: journey.departureDate,
    journeyStatus: journey.status,
    evaluatedAtIso: new Date(evalMs).toISOString(),
    isSimulated: true,
    positionContext: {
      kind: plan.positionKind,
      locationLabel: plan.positionLabel,
      isStaleRailTelemetry:
        journey.isStale ||
        journey.freshnessTier === "stale" ||
        journey.freshnessTier === "outdated",
      railObservedAtIso: journey.lastUpdatedAt,
    },
    currentWeather,
    destinationForecast,
    upcomingStations,
    extraEligibleStations: plan.extraEligibleStations,
    highlights: generateWeatherInsights({
      upcomingStations,
      destinationForecast,
      currentWeather,
    }),
    coverageSummary: {
      totalEligibleStops: plan.totalEligibleUpcomingCount,
      sampledStationsCount: upcomingStations.length,
      matchedForecastsCount: matchedCount,
      unavailableCount: upcomingStations.length - matchedCount,
      partialFailureCount: 0,
      forecastHorizonStartIso: new Date(horizonSlotsMs[0]!).toISOString(),
      forecastHorizonEndIso: new Date(horizonSlotsMs[horizonSlotsMs.length - 1]!).toISOString(),
    },
    warnings,
    attribution: {
      label: "Weather data provided by OpenWeather",
      url: "https://openweathermap.org/",
    },
    requestsUsedThisCall: 0,
    cachedAll: true,
  };
}
