import { lineString } from "@turf/helpers";
import turfLength from "@turf/length";
import {
  formatIstDateLabel,
  formatIstTime,
  getIstDateFromTimestamp,
} from "../railradar/dates";
import type {
  JourneyRunStatus,
  JourneyStop,
  ObservationFreshnessTier,
  TimeProvenance,
  TrainJourneyResponse,
} from "../railradar/types";

export type DelayEventType = "arrival" | "departure";
export type DelayPointKind = "observed" | "estimated" | "missing";

export interface DelayChartPoint {
  /** Sequence-first key preventing collisions on repeated station codes (`seq::CODE`). */
  readonly key: string;
  readonly index: number;
  readonly sequence: number;
  readonly stationCode: string;
  readonly stationName: string;
  readonly isOrigin: boolean;
  readonly isDestination: boolean;
  readonly stopState: JourneyStop["state"];
  readonly skipReason: JourneyStop["skipReason"];
  readonly dataKind: DelayPointKind;
  readonly eventType: DelayEventType;
  readonly provenance: TimeProvenance | null;
  readonly delayMinutes: number | null;
  readonly scheduledTime: string | null;
  readonly actualOrEstimatedTime: string | null;
  readonly formattedScheduledTime: string | null;
  readonly formattedActualOrEstimatedTime: string | null;
  readonly dayLabel: string | null;
  readonly distanceKm: number | null;
}

export interface DelayChartSegment {
  readonly fromIndex: number;
  readonly toIndex: number;
  /** `"observed"` = solid line; `"estimated"` = dashed forecast/transition line (never across gaps). */
  readonly kind: "observed" | "estimated";
}

export interface StationDelayHighlightPoint {
  readonly key: string;
  readonly sequence: number;
  readonly stationCode: string;
  readonly stationName: string;
  readonly delayMinutes: number;
  readonly eventType: DelayEventType;
}

export interface StationDelayTransition {
  readonly fromKey: string;
  readonly fromCode: string;
  readonly fromName: string;
  readonly fromSequence: number;
  readonly fromDelayMinutes: number;
  readonly toKey: string;
  readonly toCode: string;
  readonly toName: string;
  readonly toSequence: number;
  readonly toDelayMinutes: number;
  /** Signed change (`toDelay - fromDelay`) in minutes between comparable observed arrivals. */
  readonly deltaMinutes: number;
}

export interface JourneyHaltStats {
  readonly totalScheduledHalts: number;
  readonly completedHalts: number;
  readonly remainingHalts: number;
  readonly skippedHalts: number;
  readonly currentHaltCount: number;
  readonly passThroughCount: number;
  readonly observedHaltDelaysCount: number;
  readonly estimatedHaltDelaysCount: number;
  readonly missingHaltDelaysCount: number;
}

export interface JourneyDurationStats {
  readonly scheduledDurationMinutes: number | null;
  readonly elapsedDurationMinutes: number | null;
  readonly elapsedReferenceLabel: string | null;
  readonly remainingEstimatedMinutes: number | null;
  readonly remainingReferenceLabel: string | null;
}

export interface JourneyDistanceStats {
  readonly railwayTotalKm: number | null;
  readonly railwayCoveredKm: number | null;
  readonly railwayRemainingKm: number | null;
  readonly completionPercent: number | null;
  readonly geometryTrackKm: number | null;
}

export type AverageSpeedProvenance =
  | "observed"
  | "partial-observed"
  | "estimated"
  | "unavailable";

export type AverageSpeedScope =
  | "origin-to-destination"
  | "origin-to-last-observed-stop"
  | "observed-stop-interval"
  | "reported-position-estimate"
  | "unavailable";

export interface JourneySpeedStats {
  /** Explicitly represents average journey speed including intermediate stops (`null` unless reliably supported). */
  readonly averageJourneySpeedIncludingStopsKmh: number | null;
  readonly basisDistanceKm: number | null;
  readonly basisDurationMinutes: number | null;
  readonly distanceSystem: "timetable-km" | "unavailable";
  readonly provenance: AverageSpeedProvenance;
  readonly scope: AverageSpeedScope;
  readonly scopeLabel: string;
  readonly fromStationCode: string | null;
  readonly fromStationName: string | null;
  readonly toStationCode: string | null;
  readonly toStationName: string | null;
  readonly reasonUnavailable: string | null;
}

export interface ProvenanceDelaySummary {
  readonly label: string;
  readonly valueText: string;
  readonly shortValueText: string;
  readonly provenanceText: string;
  readonly isObserved: boolean;
  readonly isEstimated: boolean;
  readonly isMissing: boolean;
}

export type InsightHighlightTone = "info" | "success" | "warning" | "neutral";

export interface JourneyHighlightItem {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly tone: InsightHighlightTone;
  readonly basis: "observed" | "estimated" | "schedule" | "limitation";
}

export interface JourneyRouteSummary {
  readonly originCode: string;
  readonly originName: string;
  readonly destinationCode: string;
  readonly destinationName: string;
  readonly railwayTotalKm: number | null;
  readonly geometryTrackKm: number | null;
  readonly scheduledHaltCount: number;
  readonly passThroughCount: number | null;
  readonly observedCoveragePercent: number | null;
  readonly scheduledDurationMinutes: number | null;
  readonly lifecycleStatus: JourneyRunStatus;
  readonly freshnessTier: ObservationFreshnessTier;
  readonly isStale: boolean;
}

export type DelayTransitionStatus = "detected" | "none" | "insufficient";

export interface JourneyAnalytics {
  readonly distance: JourneyDistanceStats;
  readonly durations: JourneyDurationStats;
  readonly halts: JourneyHaltStats;
  readonly speed: JourneySpeedStats;
  readonly currentReportedDelayMinutes: number | null;
  readonly destinationDelayMinutes: number | null;
  readonly destinationDelayProvenance: TimeProvenance | null;
  readonly highestObservedDelay: StationDelayHighlightPoint | null;
  readonly bestObservedDelay: StationDelayHighlightPoint | null;
  readonly comparableObservedArrivalPairsCount: number;
  readonly delayBuildupStatus: DelayTransitionStatus;
  readonly delayRecoveryStatus: DelayTransitionStatus;
  readonly largestObservedDelayIncrease: StationDelayTransition | null;
  readonly largestObservedDelayRecovery: StationDelayTransition | null;
  readonly chartPoints: readonly DelayChartPoint[];
  readonly chartSegments: readonly DelayChartSegment[];
  readonly hasAnyChartValues: boolean;
  readonly hasObservedHistory: boolean;
  readonly hasForecastsOnly: boolean;
  readonly highlights: readonly JourneyHighlightItem[];
  readonly routeSummary: JourneyRouteSummary;
  readonly stalenessNote: string | null;
}

function parsePositiveFiniteKm(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.round(value * 10) / 10;
}

function parseNonNegativeFiniteKm(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value * 10) / 10;
}

function parseValidTimestampMs(iso: string | null | undefined): number | null {
  if (!iso) {
    return null;
  }
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

function computeGeometryTrackKm(journey: TrainJourneyResponse): number | null {
  const scheduledRoute = journey.routeGeometry?.scheduledRoute;
  if (!journey.routeGeometry?.hasValidTrackGeometry || !scheduledRoute) {
    return null;
  }

  let totalKm = 0;
  try {
    if (scheduledRoute.type === "LineString") {
      const coords = scheduledRoute.coordinates as readonly (readonly [number, number])[];
      if (coords.length < 2) {
        return null;
      }
      totalKm = turfLength(
        lineString(coords.map((pt) => [pt[0], pt[1]])),
        { units: "kilometers" }
      );
    } else {
      const segments = scheduledRoute.coordinates as readonly (readonly (readonly [
        number,
        number,
      ])[])[];
      for (const seg of segments) {
        if (seg.length >= 2) {
          totalKm += turfLength(
            lineString(seg.map((pt) => [pt[0], pt[1]])),
            { units: "kilometers" }
          );
        }
      }
    }
  } catch {
    return null;
  }

  return Number.isFinite(totalKm) && totalKm > 0 ? Math.round(totalKm * 10) / 10 : null;
}

export function formatDurationCompact(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) {
    return "Unavailable";
  }
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) {
    return `${mins}m`;
  }
  if (mins === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${mins}m`;
}

export function formatSignedDelay(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) {
    return "Unavailable";
  }
  if (minutes === 0) {
    return "On time";
  }
  if (minutes < 0) {
    return `${Math.abs(minutes)}m early`;
  }
  return `+${minutes}m late`;
}

/**
 * Produces consistent provenance-aware delay labels across Summary, Timeline, Insights, and Map cards.
 * Never promotes predicted or missing values to "Observed" solely because journey status is "completed".
 */
export function describeDelayWithProvenance(params: {
  readonly delayMinutes: number | null;
  readonly provenance: TimeProvenance | null;
  readonly lifecycleStatus: JourneyRunStatus;
  readonly eventType?: DelayEventType;
  readonly isDestination?: boolean;
}): ProvenanceDelaySummary {
  const eventType = params.eventType ?? "arrival";
  const noun = eventType === "departure" ? "departure delay" : "arrival delay";

  if (params.lifecycleStatus === "cancelled") {
    return {
      label: params.isDestination ? "Destination delay" : "Run status",
      valueText: "Run cancelled",
      shortValueText: "Cancelled",
      provenanceText: "Cancelled",
      isObserved: false,
      isEstimated: false,
      isMissing: true,
    };
  }

  if (params.delayMinutes === null || !Number.isFinite(params.delayMinutes)) {
    if (params.lifecycleStatus === "not-started" && !params.isDestination) {
      return {
        label: "Schedule status",
        valueText: "Not departed",
        shortValueText: "Not departed",
        provenanceText: "Scheduled",
        isObserved: false,
        isEstimated: false,
        isMissing: true,
      };
    }
    return {
      label: params.isDestination
        ? `Destination ${noun}`
        : eventType === "departure"
          ? "Departure delay"
          : "Arrival delay",
      valueText: eventType === "departure" ? "Departure delay unavailable" : "Arrival delay unavailable",
      shortValueText: "Unavailable",
      provenanceText: "No report",
      isObserved: false,
      isEstimated: false,
      isMissing: true,
    };
  }

  const signed = formatSignedDelay(params.delayMinutes);
  const absMins = Math.abs(params.delayMinutes);
  const fullSigned =
    params.delayMinutes === 0
      ? "On time"
      : params.delayMinutes < 0
        ? `${absMins} min early`
        : params.delayMinutes >= 60
          ? (() => {
              const h = Math.floor(params.delayMinutes / 60);
              const m = params.delayMinutes % 60;
              return m > 0 ? `+${h}h ${m}m late` : `+${h}h late`;
            })()
          : `+${params.delayMinutes} min late`;

  if (params.provenance === "observed") {
    const label =
      params.isDestination && params.lifecycleStatus === "completed"
        ? "Final arrival delay"
        : params.isDestination
          ? `Observed ${noun}`
          : eventType === "departure"
            ? "Observed departure delay"
            : "Reported delay";
    return {
      label,
      valueText: fullSigned,
      shortValueText: signed,
      provenanceText: params.isDestination && params.lifecycleStatus === "completed" ? "Final observed" : "Observed",
      isObserved: true,
      isEstimated: false,
      isMissing: false,
    };
  }

  if (params.provenance === "predicted") {
    return {
      label: eventType === "departure" ? "Estimated departure delay" : "Estimated arrival delay",
      valueText: fullSigned,
      shortValueText: signed,
      provenanceText: "Estimated",
      isObserved: false,
      isEstimated: true,
      isMissing: false,
    };
  }

  return {
    label: params.isDestination
      ? `Destination ${noun}`
      : eventType === "departure"
        ? "Reported departure delay"
        : "Reported delay",
    valueText: fullSigned,
    shortValueText: signed,
    provenanceText: params.provenance === "scheduled" ? "Scheduled" : "Reported",
    isObserved: false,
    isEstimated: false,
    isMissing: false,
  };
}

function formatHaltDayLabel(stop: JourneyStop, departureDate: string): string | null {
  const dayNum = stop.arrivalDay ?? stop.departureDay;
  const refIso = stop.scheduledArrival ?? stop.scheduledDeparture;
  const istDate = getIstDateFromTimestamp(refIso);
  const dateLabel = istDate ? formatIstDateLabel(istDate, false) : null;

  if (dayNum !== null && dayNum > 1) {
    return dateLabel ? `Day ${dayNum} (${dateLabel})` : `Day ${dayNum}`;
  }
  if (istDate && istDate !== departureDate && dateLabel) {
    return dateLabel;
  }
  return null;
}

function resolveDelayChartPoint(
  stop: JourneyStop,
  index: number,
  departureDate: string
): DelayChartPoint {
  const key = `${stop.sequence}::${stop.stationCode}`;
  const distanceKm = parseNonNegativeFiniteKm(stop.distanceKm);
  const dayLabel = formatHaltDayLabel(stop, departureDate);

  // Origin starts with departure; intermediate & destination halts prefer arrival
  // delay consistently, falling back to departure delay ONLY if arrival delay is null.
  let eventType: DelayEventType = stop.isOrigin ? "departure" : "arrival";
  let delayMinutes: number | null = stop.isOrigin
    ? stop.delayDepartureMinutes
    : stop.delayArrivalMinutes;

  if (!stop.isOrigin && delayMinutes === null && stop.delayDepartureMinutes !== null) {
    eventType = "departure";
    delayMinutes = stop.delayDepartureMinutes;
  }

  const scheduledTime =
    eventType === "departure" ? stop.scheduledDeparture : stop.scheduledArrival;
  const actualOrEstimatedTime =
    eventType === "departure"
      ? stop.actualOrEstimatedDeparture
      : stop.actualOrEstimatedArrival;

  let dataKind: DelayPointKind = "missing";
  if (stop.state !== "skipped" && delayMinutes !== null) {
    if (stop.provenance === "observed") {
      dataKind = "observed";
    } else if (stop.provenance === "predicted") {
      dataKind = "estimated";
    }
  }

  return {
    key,
    index,
    sequence: stop.sequence,
    stationCode: stop.stationCode,
    stationName: stop.stationName,
    isOrigin: stop.isOrigin,
    isDestination: stop.isDestination,
    stopState: stop.state,
    skipReason: stop.skipReason,
    dataKind,
    eventType,
    provenance: dataKind === "missing" ? null : stop.provenance,
    delayMinutes: dataKind === "missing" ? null : delayMinutes,
    scheduledTime,
    actualOrEstimatedTime,
    formattedScheduledTime: formatIstTime(scheduledTime),
    formattedActualOrEstimatedTime: formatIstTime(actualOrEstimatedTime),
    dayLabel,
    distanceKm,
  };
}

/**
 * Derives deterministic analytics, signed halt delay series, segments, rule-based highlights,
 * and route summaries strictly from normalized `TrainJourneyResponse` data.
 */
export function computeJourneyAnalytics(
  journey: TrainJourneyResponse
): JourneyAnalytics {
  const stops = journey.stops;
  const passengerHalts = stops.filter((stop) => stop.isHalt);
  const nonHaltPassThroughs = stops.filter((stop) => !stop.isHalt);

  const firstStop = stops[0] ?? null;
  const lastStop = stops[stops.length - 1] ?? null;

  // 1. Distance metrics: 0 km covered/remaining and 0%/100% completion are valid when total > 0
  // on non-cancelled, non-diverted runs; invalid/zero total distance -> null across distance progress.
  const railwayTotalKm =
    parsePositiveFiniteKm(journey.progress.totalDistanceKm) ??
    parsePositiveFiniteKm(lastStop?.distanceKm);

  const hasDiversionOrSkip =
    journey.progress.isDivertedLocation ||
    stops.some((stop) => stop.isDiverted || stop.state === "skipped");

  let railwayCoveredKm = parseNonNegativeFiniteKm(journey.progress.distanceCoveredKm);
  let railwayRemainingKm = parseNonNegativeFiniteKm(journey.progress.distanceRemainingKm);

  if (railwayTotalKm === null || journey.status === "cancelled") {
    railwayCoveredKm = null;
    railwayRemainingKm = null;
  } else {
    if (railwayCoveredKm !== null) {
      railwayCoveredKm = Math.min(railwayCoveredKm, railwayTotalKm);
      if (railwayRemainingKm === null) {
        railwayRemainingKm =
          Math.round(Math.max(0, railwayTotalKm - railwayCoveredKm) * 10) / 10;
      }
    } else if (railwayRemainingKm !== null) {
      railwayRemainingKm = Math.min(railwayRemainingKm, railwayTotalKm);
      railwayCoveredKm =
        Math.round(Math.max(0, railwayTotalKm - railwayRemainingKm) * 10) / 10;
    }
  }

  let completionPercent: number | null = null;
  if (railwayTotalKm !== null && journey.status !== "cancelled") {
    if (railwayCoveredKm !== null) {
      completionPercent = Math.max(
        0,
        Math.min(100, Math.round((railwayCoveredKm / railwayTotalKm) * 100))
      );
    } else if (
      journey.progress.completionPercent !== null &&
      Number.isFinite(journey.progress.completionPercent) &&
      !hasDiversionOrSkip
    ) {
      completionPercent = Math.max(
        0,
        Math.min(100, Math.round(journey.progress.completionPercent))
      );
    }
  }

  const geometryTrackKm = computeGeometryTrackKm(journey);

  // 2. Duration calculations (strictly ISO timestamp arithmetic across overnight boundaries)
  const originSchedDepMs = parseValidTimestampMs(
    firstStop?.scheduledDeparture ?? firstStop?.scheduledArrival
  );
  const destSchedArrMs = parseValidTimestampMs(
    lastStop?.scheduledArrival ?? lastStop?.scheduledDeparture
  );

  const scheduledDurationMinutes =
    originSchedDepMs !== null &&
    destSchedArrMs !== null &&
    destSchedArrMs > originSchedDepMs
      ? Math.round((destSchedArrMs - originSchedDepMs) / 60_000)
      : null;

  const hasReliableActualDeparture =
    journey.status !== "not-started" &&
    journey.status !== "cancelled" &&
    Boolean(firstStop?.actualOrEstimatedDeparture) &&
    (firstStop?.provenance === "observed" || firstStop?.rawStatus === "departed");

  const actualOriginDepMs = hasReliableActualDeparture
    ? parseValidTimestampMs(firstStop?.actualOrEstimatedDeparture)
    : null;

  const lastUpdatedMs = parseValidTimestampMs(journey.lastUpdatedAt);
  const destObservedArrMs =
    lastStop?.provenance === "observed"
      ? parseValidTimestampMs(lastStop.actualOrEstimatedArrival)
      : null;

  let elapsedDurationMinutes: number | null = null;
  let elapsedReferenceLabel: string | null = null;

  if (actualOriginDepMs !== null) {
    if (journey.status === "completed") {
      const endMs = destObservedArrMs ?? lastUpdatedMs;
      if (endMs !== null && endMs >= actualOriginDepMs) {
        elapsedDurationMinutes = Math.round((endMs - actualOriginDepMs) / 60_000);
        elapsedReferenceLabel = destObservedArrMs
          ? "Final observed arrival"
          : "At last update";
      }
    } else if (journey.status === "running") {
      if (
        lastUpdatedMs !== null &&
        journey.freshnessTier !== "unknown" &&
        lastUpdatedMs >= actualOriginDepMs
      ) {
        elapsedDurationMinutes = Math.round((lastUpdatedMs - actualOriginDepMs) / 60_000);
        elapsedReferenceLabel = journey.isStale
          ? `At stale snapshot (${formatIstTime(journey.lastUpdatedAt) ?? ""})`.trim()
          : "At last provider update";
      }
    }
  }

  let remainingEstimatedMinutes: number | null = null;
  let remainingReferenceLabel: string | null = null;

  if (journey.status === "completed") {
    remainingEstimatedMinutes = 0;
    remainingReferenceLabel = "Arrived at destination";
  } else if (
    journey.status === "running" &&
    lastUpdatedMs !== null &&
    journey.freshnessTier !== "unknown"
  ) {
    const destEstMs = parseValidTimestampMs(
      journey.destinationStop?.estimatedOrActualTime ??
        lastStop?.actualOrEstimatedArrival
    );
    const destProv =
      journey.destinationStop?.provenance ?? lastStop?.provenance ?? null;
    if (destEstMs !== null && destEstMs >= lastUpdatedMs && destProv !== null) {
      remainingEstimatedMinutes = Math.round((destEstMs - lastUpdatedMs) / 60_000);
      remainingReferenceLabel =
        journey.isStale ? "Estimate at last snapshot" : "From last provider update";
    }
  }

  // 3. Speed calculation (`BUG-4`): Average speed including stops strictly requires compatible
  // timetable-km distances and aligned observed/defensible timestamps from the SAME interval.
  // Never mix current-position distance with unrelated timestamps or timetable km with geometry km.
  let averageJourneySpeedIncludingStopsKmh: number | null = null;
  let speedBasisDistanceKm: number | null = null;
  let speedBasisDurationMinutes: number | null = null;
  let speedDistanceSystem: JourneySpeedStats["distanceSystem"] = "unavailable";
  let speedProvenance: AverageSpeedProvenance = "unavailable";
  let speedScope: AverageSpeedScope = "unavailable";
  let speedScopeLabel = "Needs aligned distance & timestamps";
  let speedFromCode: string | null = null;
  let speedFromName: string | null = null;
  let speedToCode: string | null = null;
  let speedToName: string | null = null;
  let speedReasonUnavailable: string | null = null;

  const isStaticOrCancelledOrSimulated =
    journey.status === "cancelled" ||
    journey.status === "not-started" ||
    Boolean(journey.isStaticContextOnly) ||
    journey.trackingMode === "simulated";

  const hasSpanDiversionOrSkip = (startIdx: number, endIdx: number): boolean => {
    for (let k = startIdx; k <= endIdx; k += 1) {
      const s = stops[k];
      if (!s || s.isDiverted || s.state === "skipped") {
        return true;
      }
    }
    return false;
  };

  if (journey.status === "cancelled") {
    speedReasonUnavailable = "Journey cancelled";
  } else if (journey.status === "not-started") {
    speedReasonUnavailable = "Train has not departed yet";
  } else if (journey.isStaticContextOnly) {
    speedReasonUnavailable = "Live telemetry expired; speed unavailable from schedule alone";
  } else if (journey.trackingMode === "simulated") {
    speedReasonUnavailable = "Speed omitted for simulated trajectory";
  } else {
    // Pass 1: Prefer an uninterrupted OBSERVED station-to-station timetable interval
    // (where both distanceKm and timestamps belong to the exact observed stop pair).
    let bestObservedCandidate: {
      readonly startIdx: number;
      readonly endIdx: number;
      readonly startStop: JourneyStop;
      readonly endStop: JourneyStop;
      readonly distanceKm: number;
      readonly durationMinutes: number;
      readonly startMs: number;
      readonly endMs: number;
      readonly speedKmh: number;
    } | null = null;

    const latestObservedEventMs = stops.reduce<number | null>((maxMs, s) => {
      if (s.provenance !== "observed") {
        return maxMs;
      }
      const evMs = parseValidTimestampMs(
        s.actualOrEstimatedDeparture ?? s.actualOrEstimatedArrival
      );
      if (evMs === null) {
        return maxMs;
      }
      return maxMs === null || evMs > maxMs ? evMs : maxMs;
    }, null);

    const snapshotTimestampConsistent =
      lastUpdatedMs === null ||
      latestObservedEventMs === null ||
      lastUpdatedMs >= latestObservedEventMs;

    if (!snapshotTimestampConsistent) {
      speedReasonUnavailable = "Snapshot update timestamp conflicts with station event times";
    } else {
      for (let i = 0; i < stops.length - 1; i += 1) {
        const startStop = stops[i]!;
        if (
          startStop.provenance !== "observed" ||
          startStop.state === "skipped" ||
          startStop.isDiverted
        ) {
          continue;
        }
        // Origin must provide a departure timestamp; intermediate stop prefers departure then arrival.
        const startIso = startStop.isOrigin
          ? startStop.actualOrEstimatedDeparture
          : startStop.actualOrEstimatedDeparture ?? startStop.actualOrEstimatedArrival;
        const startMs = parseValidTimestampMs(startIso);
        const startDist = parseNonNegativeFiniteKm(startStop.distanceKm);
        if (startMs === null || startDist === null) {
          continue;
        }

        for (let j = stops.length - 1; j > i; j -= 1) {
          const endStop = stops[j]!;
          if (
            endStop.provenance !== "observed" ||
            endStop.state === "skipped" ||
            endStop.isDiverted ||
            endStop.sequence <= startStop.sequence
          ) {
            continue;
          }
          if (hasSpanDiversionOrSkip(i, j)) {
            continue;
          }

          const endIso =
            endStop.actualOrEstimatedArrival ?? endStop.actualOrEstimatedDeparture;
          const endMs = parseValidTimestampMs(endIso);
          const endDist = parseNonNegativeFiniteKm(endStop.distanceKm);
          if (endMs === null || endDist === null || endMs <= startMs) {
            continue;
          }

          const durationMinutes = Math.round((endMs - startMs) / 60_000);
          const deltaDistanceKm = Math.round((endDist - startDist) * 10) / 10;
          if (durationMinutes < 15 || deltaDistanceKm <= 0) {
            continue;
          }

          const candidateKmh =
            Math.round((deltaDistanceKm / (durationMinutes / 60)) * 10) / 10;
          if (!Number.isFinite(candidateKmh) || candidateKmh <= 0 || candidateKmh > 220) {
            continue;
          }

          const candidate = {
            startIdx: i,
            endIdx: j,
            startStop,
            endStop,
            distanceKm: deltaDistanceKm,
            durationMinutes,
            startMs,
            endMs,
            speedKmh: candidateKmh,
          };

          if (
            !bestObservedCandidate ||
            (candidate.startIdx === 0 && bestObservedCandidate.startIdx > 0) ||
            (candidate.startIdx === bestObservedCandidate.startIdx &&
              candidate.distanceKm > bestObservedCandidate.distanceKm)
          ) {
            bestObservedCandidate = candidate;
          }
        }
      }

      if (bestObservedCandidate) {
        const isFromOrigin = bestObservedCandidate.startIdx === 0;
        const isToDest = bestObservedCandidate.endIdx === stops.length - 1;
        averageJourneySpeedIncludingStopsKmh = bestObservedCandidate.speedKmh;
        speedBasisDistanceKm = bestObservedCandidate.distanceKm;
        speedBasisDurationMinutes = bestObservedCandidate.durationMinutes;
        speedDistanceSystem = "timetable-km";
        speedProvenance = isFromOrigin ? "observed" : "partial-observed";
        speedScope =
          isFromOrigin && isToDest
            ? "origin-to-destination"
            : isFromOrigin
              ? "origin-to-last-observed-stop"
              : "observed-stop-interval";
        speedFromCode = bestObservedCandidate.startStop.stationCode;
        speedFromName = bestObservedCandidate.startStop.stationName;
        speedToCode = bestObservedCandidate.endStop.stationCode;
        speedToName = bestObservedCandidate.endStop.stationName;
        speedScopeLabel = isFromOrigin
          ? `Observed (${speedFromCode} → ${speedToCode})`
          : `Partial observed (${speedFromCode} → ${speedToCode})`;
      } else if (
        journey.status === "running" &&
        journey.isLive &&
        journey.freshnessTier === "recent" &&
        !journey.isStale &&
        firstStop?.provenance === "observed" &&
        actualOriginDepMs !== null &&
        parseNonNegativeFiniteKm(firstStop.distanceKm) === 0 &&
        lastUpdatedMs !== null &&
        lastUpdatedMs > actualOriginDepMs &&
        !journey.progress.isDivertedLocation &&
        journey.progress.currentPositionLabel !== null &&
        railwayCoveredKm !== null &&
        railwayCoveredKm > 0
      ) {
        // Pass 2: Reported live-position estimate allowed ONLY when freshness is Recent,
        // no diversion exists, and covered distance aligns with the reported anchor sequence.
        const anchorIdx =
          journey.progress.currentSequence !== null
            ? stops.findIndex((s) => s.sequence === journey.progress.currentSequence)
            : -1;
        const anchorStop = anchorIdx >= 0 ? stops[anchorIdx] : null;
        const noAnchorDiversion =
          anchorIdx < 0 || !hasSpanDiversionOrSkip(0, anchorIdx);
        const anchorDist = parseNonNegativeFiniteKm(anchorStop?.distanceKm);

        let distanceConsistentWithAnchor = false;
        if (anchorStop) {
          if (anchorDist !== null) {
            if (journey.progress.currentPositionStatus === "at-station") {
              distanceConsistentWithAnchor = Math.abs(railwayCoveredKm - anchorDist) <= 2.5;
            } else if (journey.progress.currentPositionStatus === "departed") {
              const nextStopAfterAnchor = stops[anchorIdx + 1];
              const nextDist = parseNonNegativeFiniteKm(nextStopAfterAnchor?.distanceKm);
              distanceConsistentWithAnchor =
                railwayCoveredKm + 0.5 >= anchorDist &&
                (nextDist === null || railwayCoveredKm <= nextDist + 2.5);
            } else {
              distanceConsistentWithAnchor =
                Math.abs(railwayCoveredKm - anchorDist) <= 2.5 ||
                (journey.progress.currentPositionStatus === null &&
                  railwayCoveredKm + 0.5 >= anchorDist);
            }
          } else {
            // If the anchor stop itself lacks timetable distanceKm, require strict
            // bracketing between adjacent stops that carry valid timetable distances.
            let prevBoundDist: number | null = null;
            for (let k = anchorIdx - 1; k >= 0; k -= 1) {
              const candidate = parseNonNegativeFiniteKm(stops[k]?.distanceKm);
              if (candidate !== null) {
                prevBoundDist = candidate;
                break;
              }
            }
            let nextBoundDist: number | null = null;
            for (let k = anchorIdx + 1; k < stops.length; k += 1) {
              const candidate = parseNonNegativeFiniteKm(stops[k]?.distanceKm);
              if (candidate !== null) {
                nextBoundDist = candidate;
                break;
              }
            }
            if (nextBoundDist !== null) {
              distanceConsistentWithAnchor =
                (prevBoundDist === null || railwayCoveredKm + 0.5 >= prevBoundDist) &&
                railwayCoveredKm <= nextBoundDist + 2.5;
            }
          }
        }

        const durationMinutes = Math.round((lastUpdatedMs - actualOriginDepMs) / 60_000);
        if (
          noAnchorDiversion &&
          distanceConsistentWithAnchor &&
          durationMinutes >= 15 &&
          (!railwayTotalKm || railwayCoveredKm <= railwayTotalKm)
        ) {
          const candidateKmh =
            Math.round((railwayCoveredKm / (durationMinutes / 60)) * 10) / 10;
          if (Number.isFinite(candidateKmh) && candidateKmh > 0 && candidateKmh <= 220) {
            averageJourneySpeedIncludingStopsKmh = candidateKmh;
            speedBasisDistanceKm = railwayCoveredKm;
            speedBasisDurationMinutes = durationMinutes;
            speedDistanceSystem = "timetable-km";
            speedProvenance = "estimated";
            speedScope = "reported-position-estimate";
            speedFromCode = firstStop.stationCode;
            speedFromName = firstStop.stationName;
            speedToCode = anchorStop?.stationCode ?? journey.progress.currentStationCode;
            speedToName = anchorStop?.stationName ?? journey.progress.currentStationName;
            speedScopeLabel = "Estimated from reported position";
          }
        }
      }
    }

    if (averageJourneySpeedIncludingStopsKmh === null && !speedReasonUnavailable) {
      speedReasonUnavailable = hasDiversionOrSkip
        ? "Timetable distances incompatible with diverted or skipped route"
        : journey.isStale
          ? "Stale position without >=2 aligned observed stops"
          : "Insufficient aligned distance and timestamp evidence";
    }
  }
  void isStaticOrCancelledOrSimulated;

  // 4. Passenger halt counts (pass-through points never counted as passenger halts)
  const completedHalts = passengerHalts.filter((stop) => {
    if (stop.state === "passed") {
      return true;
    }
    if (
      journey.status === "completed" &&
      stop.isDestination &&
      stop.state !== "skipped" &&
      stop.provenance === "observed"
    ) {
      return true;
    }
    return false;
  }).length;
  const skippedHalts = passengerHalts.filter((stop) => stop.state === "skipped").length;
  const currentHaltCount = passengerHalts.filter((stop) => stop.state === "current").length;
  const remainingHalts = passengerHalts.filter(
    (stop) => stop.state === "upcoming" || stop.state === "current"
  ).length;

  // If journey completed and destination had `upcoming` status without `observed`,
  // ensure completed + skipped + remaining stays strictly aligned with halt states.
  const effectiveRemainingHalts =
    journey.status === "completed"
      ? 0
      : journey.status === "cancelled"
        ? 0
        : remainingHalts;

  // 5. Delay chart series & continuous-without-gaps line segmentation
  const chartPoints: DelayChartPoint[] = passengerHalts.map((stop, idx) =>
    resolveDelayChartPoint(stop, idx, journey.departureDate)
  );

  const chartSegments: DelayChartSegment[] = [];
  for (let i = 0; i < chartPoints.length - 1; i += 1) {
    const curr = chartPoints[i]!;
    const next = chartPoints[i + 1]!;
    if (curr.dataKind === "missing" || next.dataKind === "missing") {
      // Missing value creates a clean visual break; never interpolate across gaps.
      continue;
    }
    chartSegments.push({
      fromIndex: i,
      toIndex: i + 1,
      kind:
        curr.dataKind === "observed" && next.dataKind === "observed"
          ? "observed"
          : "estimated",
    });
  }

  const observedPoints = chartPoints.filter((pt) => pt.dataKind === "observed");
  const estimatedPoints = chartPoints.filter((pt) => pt.dataKind === "estimated");
  const missingCount = chartPoints.length - observedPoints.length - estimatedPoints.length;

  // 6. Peak, Best, Largest Increase & Largest Recovery across comparable OBSERVED station events
  let highestObservedDelay: StationDelayHighlightPoint | null = null;
  let bestObservedDelay: StationDelayHighlightPoint | null = null;

  for (const pt of observedPoints) {
    if (pt.delayMinutes === null) {
      continue;
    }
    if (!highestObservedDelay || pt.delayMinutes > highestObservedDelay.delayMinutes) {
      highestObservedDelay = {
        key: pt.key,
        sequence: pt.sequence,
        stationCode: pt.stationCode,
        stationName: pt.stationName,
        delayMinutes: pt.delayMinutes,
        eventType: pt.eventType,
      };
    }
    if (!bestObservedDelay || pt.delayMinutes < bestObservedDelay.delayMinutes) {
      bestObservedDelay = {
        key: pt.key,
        sequence: pt.sequence,
        stationCode: pt.stationCode,
        stationName: pt.stationName,
        delayMinutes: pt.delayMinutes,
        eventType: pt.eventType,
      };
    }
  }

  // Strictly compare adjacent observed ARRIVAL events without crossing missing gaps or mixing departure events.
  let comparableObservedArrivalPairsCount = 0;
  let largestObservedDelayIncrease: StationDelayTransition | null = null;
  let largestObservedDelayRecovery: StationDelayTransition | null = null;

  for (let i = 0; i < chartPoints.length - 1; i += 1) {
    const curr = chartPoints[i]!;
    const next = chartPoints[i + 1]!;
    if (
      curr.dataKind !== "observed" ||
      next.dataKind !== "observed" ||
      curr.eventType !== "arrival" ||
      next.eventType !== "arrival" ||
      curr.delayMinutes === null ||
      next.delayMinutes === null
    ) {
      continue;
    }
    comparableObservedArrivalPairsCount += 1;
    const delta = next.delayMinutes - curr.delayMinutes;
    const transition: StationDelayTransition = {
      fromKey: curr.key,
      fromCode: curr.stationCode,
      fromName: curr.stationName,
      fromSequence: curr.sequence,
      fromDelayMinutes: curr.delayMinutes,
      toKey: next.key,
      toCode: next.stationCode,
      toName: next.stationName,
      toSequence: next.sequence,
      toDelayMinutes: next.delayMinutes,
      deltaMinutes: delta,
    };

    if (delta > 0 && (!largestObservedDelayIncrease || delta > largestObservedDelayIncrease.deltaMinutes)) {
      largestObservedDelayIncrease = transition;
    }
    if (delta < 0 && (!largestObservedDelayRecovery || delta < largestObservedDelayRecovery.deltaMinutes)) {
      largestObservedDelayRecovery = transition;
    }
  }

  const delayBuildupStatus: DelayTransitionStatus =
    comparableObservedArrivalPairsCount === 0
      ? "insufficient"
      : largestObservedDelayIncrease
        ? "detected"
        : "none";
  const delayRecoveryStatus: DelayTransitionStatus =
    comparableObservedArrivalPairsCount === 0
      ? "insufficient"
      : largestObservedDelayRecovery
        ? "detected"
        : "none";

  const destinationDelayMinutes =
    journey.destinationStop?.delayMinutes ??
    (lastStop?.state !== "skipped" ? lastStop?.delayArrivalMinutes ?? null : null);
  const destinationDelayProvenance =
    journey.destinationStop?.provenance ??
    (lastStop?.state !== "skipped" ? lastStop?.provenance ?? null : null);

  const hasObservedHistory = observedPoints.length > 0;
  const hasForecastsOnly = !hasObservedHistory && estimatedPoints.length > 0;

  const stalenessNote =
    journey.status === "running" && journey.isStale
      ? journey.freshnessTier === "outdated"
        ? `Snapshot is outdated (${journey.staleAgeMinutes ?? ""}m old); observed halt delays reflect historical milestones only.`
        : `Snapshot is stale (${journey.staleAgeMinutes ?? ""}m old); observed halt delays remain valid history while live progress may lag.`
      : journey.status === "running" && journey.freshnessTier === "unknown"
        ? "Observation time is unavailable; update recency cannot be verified."
        : null;

  // 7. Deterministic Rule-Based Highlights (strictly evidence-backed; zero speculation)
  const highlights: JourneyHighlightItem[] = [];

  if (journey.status === "cancelled") {
    highlights.push({
      id: "run-cancelled",
      title: "Run cancelled",
      detail:
        skippedHalts > 0
          ? `This journey is marked cancelled across ${skippedHalts} scheduled passenger halts.`
          : "This journey is marked cancelled for the selected origin departure date.",
      tone: "warning",
      basis: "limitation",
    });
  }

  if (highestObservedDelay) {
    highlights.push({
      id: "peak-observed-delay",
      title:
        highestObservedDelay.delayMinutes > 0
          ? `Peak observed delay: +${highestObservedDelay.delayMinutes}m`
          : highestObservedDelay.delayMinutes === 0
            ? "On-time observed halts"
            : `Running early (${Math.abs(highestObservedDelay.delayMinutes)}m early)`,
      detail: `Highest recorded ${highestObservedDelay.eventType} delay among ${observedPoints.length} observed halt${observedPoints.length === 1 ? "" : "s"} occurred at ${highestObservedDelay.stationName} (${highestObservedDelay.stationCode}).`,
      tone: highestObservedDelay.delayMinutes > 10 ? "warning" : highestObservedDelay.delayMinutes <= 0 ? "success" : "info",
      basis: "observed",
    });
  }

  if (largestObservedDelayRecovery) {
    const recoveredMins = Math.abs(largestObservedDelayRecovery.deltaMinutes);
    highlights.push({
      id: "largest-recovery",
      title: `Recovered ${recoveredMins} min between observed arrivals`,
      detail: `Arrival delay improved from ${formatSignedDelay(largestObservedDelayRecovery.fromDelayMinutes)} at ${largestObservedDelayRecovery.fromName} (${largestObservedDelayRecovery.fromCode}) to ${formatSignedDelay(largestObservedDelayRecovery.toDelayMinutes)} at ${largestObservedDelayRecovery.toName} (${largestObservedDelayRecovery.toCode}).`,
      tone: "success",
      basis: "observed",
    });
  }
  if (largestObservedDelayIncrease && largestObservedDelayIncrease.deltaMinutes >= 2) {
    highlights.push({
      id: "largest-increase",
      title: `Largest delay buildup: +${largestObservedDelayIncrease.deltaMinutes} min`,
      detail: `Observed arrival delay widened from ${formatSignedDelay(largestObservedDelayIncrease.fromDelayMinutes)} at ${largestObservedDelayIncrease.fromName} (${largestObservedDelayIncrease.fromCode}) to ${formatSignedDelay(largestObservedDelayIncrease.toDelayMinutes)} at ${largestObservedDelayIncrease.toName} (${largestObservedDelayIncrease.toCode}).`,
      tone: "warning",
      basis: "observed",
    });
  }

  if (destinationDelayMinutes !== null && journey.status !== "cancelled") {
    const isFinalObserved = destinationDelayProvenance === "observed";
    highlights.push({
      id: "destination-delay",
      title: isFinalObserved
        ? `Destination arrival (${journey.status === "completed" ? "final observed" : "observed"}): ${formatSignedDelay(destinationDelayMinutes)}`
        : `Estimated destination arrival: ${formatSignedDelay(destinationDelayMinutes)}`,
      detail: isFinalObserved
        ? `${journey.destination.name} (${journey.destination.code}) arrival was recorded as ${formatSignedDelay(destinationDelayMinutes)}.`
        : `${journey.status === "completed" ? "Projected estimate (not observed)" : "Current forecast"} projects ${journey.destination.name} (${journey.destination.code}) arrival at ${formatSignedDelay(destinationDelayMinutes)}.`,
      tone:
        destinationDelayMinutes <= 0
          ? "success"
          : destinationDelayMinutes >= 15
            ? "warning"
            : "info",
      basis: isFinalObserved ? "observed" : "estimated",
    });
  }

  if (journey.status === "running" && effectiveRemainingHalts > 0) {
    const distPart =
      railwayRemainingKm !== null
        ? ` covering ${railwayRemainingKm.toLocaleString("en-IN", { maximumFractionDigits: 1 })} km of railway distance`
        : "";
    highlights.push({
      id: "remaining-halts",
      title: `${effectiveRemainingHalts} scheduled passenger halt${effectiveRemainingHalts === 1 ? "" : "s"} remaining`,
      detail: `${completedHalts} of ${passengerHalts.length} scheduled halts completed${distPart}.`,
      tone: "neutral",
      basis: "schedule",
    });
  }

  if (!hasObservedHistory && journey.status !== "cancelled") {
    highlights.push({
      id: "no-observed-history",
      title:
        journey.status === "not-started"
          ? "Awaiting origin departure"
          : "No observed station history available",
      detail: hasForecastsOnly
        ? "Delay chart shows projected estimates only; measured station arrivals/departures have not been reported yet."
        : "Provider snapshot did not include observed or estimated halt delays for this run.",
      tone: "neutral",
      basis: "limitation",
    });
  } else if (missingCount > 0 && journey.status !== "cancelled") {
    highlights.push({
      id: "partial-observations",
      title: `${missingCount} halt delay observation${missingCount === 1 ? "" : "s"} missing`,
      detail: "Gaps on the delay chart indicate stops without reported delay measurements; missing values are never interpolated.",
      tone: "neutral",
      basis: "limitation",
    });
  }

  const nonSkippedHalts = Math.max(0, passengerHalts.length - skippedHalts);
  const observedCoveragePercent =
    nonSkippedHalts > 0
      ? Math.round((observedPoints.length / nonSkippedHalts) * 100)
      : null;

  return {
    distance: {
      railwayTotalKm,
      railwayCoveredKm,
      railwayRemainingKm,
      completionPercent,
      geometryTrackKm,
    },
    durations: {
      scheduledDurationMinutes,
      elapsedDurationMinutes,
      elapsedReferenceLabel,
      remainingEstimatedMinutes,
      remainingReferenceLabel,
    },
    halts: {
      totalScheduledHalts: passengerHalts.length,
      completedHalts,
      remainingHalts: effectiveRemainingHalts,
      skippedHalts,
      currentHaltCount,
      passThroughCount: nonHaltPassThroughs.length,
      observedHaltDelaysCount: observedPoints.length,
      estimatedHaltDelaysCount: estimatedPoints.length,
      missingHaltDelaysCount: missingCount,
    },
    speed: {
      averageJourneySpeedIncludingStopsKmh,
      basisDistanceKm: speedBasisDistanceKm,
      basisDurationMinutes: speedBasisDurationMinutes,
      distanceSystem: speedDistanceSystem,
      provenance: speedProvenance,
      scope: speedScope,
      scopeLabel: speedScopeLabel,
      fromStationCode: speedFromCode,
      fromStationName: speedFromName,
      toStationCode: speedToCode,
      toStationName: speedToName,
      reasonUnavailable: speedReasonUnavailable,
    },
    currentReportedDelayMinutes: journey.delayMinutes,
    destinationDelayMinutes,
    destinationDelayProvenance,
    highestObservedDelay,
    bestObservedDelay,
    comparableObservedArrivalPairsCount,
    delayBuildupStatus,
    delayRecoveryStatus,
    largestObservedDelayIncrease,
    largestObservedDelayRecovery,
    chartPoints,
    chartSegments,
    hasAnyChartValues: observedPoints.length + estimatedPoints.length > 0,
    hasObservedHistory,
    hasForecastsOnly,
    highlights: highlights.slice(0, 5),
    routeSummary: {
      originCode: journey.origin.code,
      originName: journey.origin.name,
      destinationCode: journey.destination.code,
      destinationName: journey.destination.name,
      railwayTotalKm,
      geometryTrackKm,
      scheduledHaltCount: passengerHalts.length,
      passThroughCount: nonHaltPassThroughs.length,
      observedCoveragePercent,
      scheduledDurationMinutes,
      lifecycleStatus: journey.status,
      freshnessTier: journey.freshnessTier,
      isStale: journey.isStale,
    },
    stalenessNote,
  };
}
