import type { GeoCoordinate, JourneyStop, TrainJourneyResponse } from "../railradar/types";
import { buildWeatherSpatialKey } from "./quota";
import type {
  EligibleExtraWeatherStation,
  WeatherLocationTargetKind,
} from "./types";

export const MAX_INITIAL_UPCOMING_WEATHER_LOCATIONS = 6;

export interface SelectedWeatherTarget {
  readonly locationKey: string;
  readonly spatialKey: string | null;
  readonly stationCode: string;
  readonly stationName: string;
  readonly sequence: number | null;
  readonly distanceKm: number | null;
  readonly coordinates: GeoCoordinate | null;
  readonly kind: WeatherLocationTargetKind;
  readonly arrivalTimestampIso: string | null;
  readonly arrivalProvenance: "estimated" | "scheduled" | "observed" | null;
  readonly isCurrentLocalIndependentOfJourney?: boolean;
}

export interface WeatherLocationSelectionPlan {
  readonly positionKind:
    | "provider-reported"
    | "estimated"
    | "last-reported"
    | "completed"
    | "scheduled"
    | "cancelled"
    | "unavailable";
  readonly positionLabel: string | null;
  readonly currentTarget: SelectedWeatherTarget | null;
  readonly upcomingTargets: readonly SelectedWeatherTarget[];
  readonly extraEligibleStations: readonly EligibleExtraWeatherStation[];
  readonly totalEligibleUpcomingCount: number;
}

function getStopArrivalCandidate(stop: JourneyStop): {
  readonly iso: string | null;
  readonly provenance: "estimated" | "scheduled" | "observed" | null;
} {
  if (stop.actualOrEstimatedArrival) {
    return {
      iso: stop.actualOrEstimatedArrival,
      provenance: stop.provenance === "observed" ? "observed" : "estimated",
    };
  }
  if (stop.scheduledArrival) {
    return {
      iso: stop.scheduledArrival,
      provenance: "scheduled",
    };
  }
  if (stop.actualOrEstimatedDeparture) {
    return {
      iso: stop.actualOrEstimatedDeparture,
      provenance: stop.provenance === "observed" ? "observed" : "estimated",
    };
  }
  if (stop.scheduledDeparture) {
    return {
      iso: stop.scheduledDeparture,
      provenance: "scheduled",
    };
  }
  return { iso: null, provenance: null };
}

function selectCurrentLocationTarget(
  journey: TrainJourneyResponse
): {
  readonly positionKind: WeatherLocationSelectionPlan["positionKind"];
  readonly positionLabel: string | null;
  readonly target: SelectedWeatherTarget | null;
} {
  if (journey.status === "cancelled") {
    return {
      positionKind: "cancelled",
      positionLabel: null,
      target: null,
    };
  }

  if (journey.isStaticContextOnly && journey.status !== "completed") {
    return {
      positionKind: "unavailable",
      positionLabel: null,
      target: null,
    };
  }

  const destStop = journey.stops[journey.stops.length - 1] ?? null;

  if (journey.status === "completed") {
    if (destStop?.coordinates) {
      return {
        positionKind: "completed",
        positionLabel: `${destStop.stationName} (${destStop.stationCode})`,
        target: {
          locationKey: `current:${destStop.stationCode}`,
          spatialKey: buildWeatherSpatialKey(destStop.coordinates),
          stationCode: destStop.stationCode,
          stationName: destStop.stationName,
          sequence: destStop.sequence,
          distanceKm: destStop.distanceKm,
          coordinates: destStop.coordinates,
          kind: "destination",
          arrivalTimestampIso: null,
          arrivalProvenance: null,
          isCurrentLocalIndependentOfJourney: true,
        },
      };
    }
    return {
      positionKind: "completed",
      positionLabel: journey.destination.name,
      target: null,
    };
  }

  if (journey.status === "not-started") {
    const originStop = journey.stops[0] ?? null;
    return {
      positionKind: "scheduled",
      positionLabel: originStop
        ? `${originStop.stationName} (${originStop.stationCode})`
        : `${journey.origin.name} (${journey.origin.code})`,
      target: originStop?.coordinates
        ? {
            locationKey: `current:${originStop.stationCode}`,
            spatialKey: buildWeatherSpatialKey(originStop.coordinates),
            stationCode: originStop.stationCode,
            stationName: originStop.stationName,
            sequence: originStop.sequence,
            distanceKm: originStop.distanceKm,
            coordinates: originStop.coordinates,
            kind: "origin",
            arrivalTimestampIso: null,
            arrivalProvenance: null,
          }
        : null,
    };
  }

  // Running journey: prefer reliable train position coordinates, otherwise current/last-reported station
  const currentStation =
    journey.stops.find((s) => s.state === "current") ??
    journey.stops.find(
      (s) =>
        journey.progress.currentStationCode !== null &&
        s.stationCode.toUpperCase() === journey.progress.currentStationCode.toUpperCase()
    ) ??
    [...journey.stops].reverse().find((s) => s.state === "passed") ??
    null;

  const isStale = journey.isStale || journey.freshnessTier === "stale" || journey.freshnessTier === "outdated";
  const isEstimated = journey.trackingMode === "simulated" || journey.trackingMode === "none";

  const coords = journey.progress.coordinates ?? currentStation?.coordinates ?? null;
  const usingTrainCoords = Boolean(journey.progress.coordinates);

  const stationLabel =
    currentStation !== null
      ? `${currentStation.stationName} (${currentStation.stationCode})`
      : journey.progress.currentPositionLabel ?? journey.origin.name;

  if (!coords) {
    return {
      positionKind: "unavailable",
      positionLabel: stationLabel,
      target: null,
    };
  }

  const posKind: WeatherLocationSelectionPlan["positionKind"] = isStale
    ? "last-reported"
    : isEstimated
      ? "estimated"
      : "provider-reported";

  return {
    positionKind: posKind,
    positionLabel: stationLabel,
    target: {
      locationKey: `current:${currentStation?.stationCode ?? "pos"}`,
      spatialKey: buildWeatherSpatialKey(coords),
      stationCode: currentStation?.stationCode ?? journey.origin.code,
      stationName: currentStation?.stationName ?? stationLabel,
      sequence: currentStation?.sequence ?? null,
      distanceKm: journey.progress.distanceCoveredKm ?? currentStation?.distanceKm ?? null,
      coordinates: coords,
      kind: usingTrainCoords ? "train-position" : "current-station",
      arrivalTimestampIso: null,
      arrivalProvenance: null,
    },
  };
}

/**
 * Selects up to `MAX_INITIAL_UPCOMING_WEATHER_LOCATIONS` (6) representative upcoming locations
 * from validated RailRadar coordinates without ever calling geocoders or hitting all 98 stops.
 */
export function selectWeatherLocationsForJourney(
  journey: TrainJourneyResponse,
  nowMs?: number
): WeatherLocationSelectionPlan {
  const evalNowMs =
    nowMs ??
    (Number.isFinite(Date.parse(journey.evaluatedAt))
      ? Date.parse(journey.evaluatedAt)
      : Date.now());
  const current = selectCurrentLocationTarget(journey);

  if (journey.status === "cancelled" || journey.status === "completed") {
    return {
      positionKind: current.positionKind,
      positionLabel: current.positionLabel,
      currentTarget: current.target,
      upcomingTargets: [],
      extraEligibleStations: [],
      totalEligibleUpcomingCount: 0,
    };
  }

  const rawEligibleStops = journey.stops.filter(
    (s) => s.isHalt && s.state !== "passed" && s.state !== "skipped"
  );

  const eligibleStops = journey.isStaticContextOnly
    ? journey.routeGeometry?.isDivertedRoute
      ? []
      : rawEligibleStops.filter((s) => {
          if (s.isDiverted || s.skipReason === "cancelled" || s.skipReason === "diverted") {
            return false;
          }
          const scheduledIso = s.scheduledArrival ?? s.scheduledDeparture;
          if (!scheduledIso) {
            return false;
          }
          const parsedMs = Date.parse(scheduledIso);
          return Number.isFinite(parsedMs) && parsedMs >= evalNowMs;
        })
    : rawEligibleStops;

  if (eligibleStops.length === 0) {
    return {
      positionKind: current.positionKind,
      positionLabel: current.positionLabel,
      currentTarget: current.target,
      upcomingTargets: [],
      extraEligibleStations: [],
      totalEligibleUpcomingCount: 0,
    };
  }

  const destIdx = eligibleStops.length - 1;
  const nextStop =
    eligibleStops.find(
      (s) =>
        journey.nextHalt &&
        s.stationCode.toUpperCase() === journey.nextHalt.stationCode.toUpperCase() &&
        s.sequence === journey.nextHalt.sequence
    ) ?? eligibleStops[0]!;

  // Pick evenly spaced representative halts up to max 6 unique stops,
  // always keeping nextHalt and destination in the selected set.
  const pickedIndices = new Set<number>();
  const nextIdx = eligibleStops.indexOf(nextStop);
  if (nextIdx >= 0) pickedIndices.add(nextIdx);
  pickedIndices.add(destIdx);

  if (eligibleStops.length <= MAX_INITIAL_UPCOMING_WEATHER_LOCATIONS) {
    for (let i = 0; i < eligibleStops.length; i += 1) {
      pickedIndices.add(i);
    }
  } else {
    const remainingSlots = MAX_INITIAL_UPCOMING_WEATHER_LOCATIONS - pickedIndices.size;
    const middleIndices: number[] = [];
    for (let i = 0; i < eligibleStops.length; i += 1) {
      if (!pickedIndices.has(i) && eligibleStops[i]!.coordinates !== null) {
        middleIndices.push(i);
      }
    }
    if (middleIndices.length > 0 && remainingSlots > 0) {
      for (let k = 0; k < Math.min(remainingSlots, middleIndices.length); k += 1) {
        const pickedPos = Math.floor(
          ((k + 0.5) * middleIndices.length) / Math.min(remainingSlots, middleIndices.length)
        );
        const stopIdx = middleIndices[pickedPos];
        if (stopIdx !== undefined) {
          pickedIndices.add(stopIdx);
        }
      }
    }
  }

  const sortedPicked = [...pickedIndices].sort((a, b) => a - b).slice(0, MAX_INITIAL_UPCOMING_WEATHER_LOCATIONS);
  const upcomingTargets: SelectedWeatherTarget[] = sortedPicked.map((idx) => {
    const stop = eligibleStops[idx]!;
    const arr = getStopArrivalCandidate(stop);
    const kind: WeatherLocationTargetKind =
      stop.isDestination || idx === destIdx
        ? "destination"
        : stop.sequence === nextStop.sequence
          ? "next-halt"
          : "upcoming-halt";

    return {
      locationKey: `stop:${stop.sequence}::${stop.stationCode}`,
      spatialKey: stop.coordinates ? buildWeatherSpatialKey(stop.coordinates) : null,
      stationCode: stop.stationCode,
      stationName: stop.stationName,
      sequence: stop.sequence,
      distanceKm: stop.distanceKm,
      coordinates: stop.coordinates,
      kind,
      arrivalTimestampIso: arr.iso,
      arrivalProvenance: arr.provenance,
    };
  });

  const pickedSet = new Set(sortedPicked);
  const extraEligibleStations: EligibleExtraWeatherStation[] = [];
  for (let i = 0; i < eligibleStops.length; i += 1) {
    if (pickedSet.has(i)) {
      continue;
    }
    const stop = eligibleStops[i]!;
    if (!stop.coordinates) {
      continue;
    }
    const arr = getStopArrivalCandidate(stop);
    extraEligibleStations.push({
      sequence: stop.sequence,
      stationCode: stop.stationCode,
      stationName: stop.stationName,
      distanceKm: stop.distanceKm,
      coordinates: stop.coordinates,
      arrivalTimestampIso: arr.iso,
      arrivalProvenance: arr.provenance,
    });
  }

  return {
    positionKind: current.positionKind,
    positionLabel: current.positionLabel,
    currentTarget: current.target,
    upcomingTargets,
    extraEligibleStations,
    totalEligibleUpcomingCount: eligibleStops.length,
  };
}
