import type { TrackingMode, TrainJourneyResponse } from "./types";

/**
 * Honest train position classification backed strictly by provider tracking mode,
 * coordinate provenance, segment interpolation, and observation freshness.
 */
export type TrainPositionProvenanceKind =
  | "provider-reported"
  | "estimated"
  | "last-reported"
  | "completed";

export interface TelemetrySourceLabel {
  readonly label: string;
  readonly tone: "neutral" | "warning";
}

/**
 * Returns an honest provenance label for the telemetry feed without implying
 * unverified sub-meter GPS accuracy when a real-time feed snaps to stations.
 */
export function getTelemetrySourceLabel(params: {
  readonly isDemo?: boolean;
  readonly isLive: boolean;
  readonly trackingMode: TrackingMode;
}): TelemetrySourceLabel {
  if (params.isDemo) {
    return { label: "Demo fixture", tone: "warning" };
  }
  if (params.trackingMode === "real-time" && params.isLive) {
    return { label: "Real-time provider feed", tone: "neutral" };
  }
  if (params.trackingMode === "simulated") {
    return { label: "Estimated schedule feed", tone: "neutral" };
  }
  return { label: "Schedule baseline", tone: "neutral" };
}

/**
 * Classifies how the active train position is grounded on both the journey card
 * and the map marker/legend cleanly (`provider-reported` vs `estimated` vs `last-reported`).
 */
export function classifyTrainPositionProvenance(
  journey: Pick<
    TrainJourneyResponse,
    "status" | "isLive" | "trackingMode" | "freshnessTier" | "progress"
  >
): TrainPositionProvenanceKind {
  if (journey.status === "completed") {
    return "completed";
  }

  const { progress, freshnessTier, trackingMode, status } = journey;
  const hasAnyLocationSignal =
    progress.coordinates !== null ||
    (progress.currentPositionStatus === "departed" &&
      progress.segmentProgress !== null) ||
    (progress.currentPositionStatus === "at-station" &&
      progress.currentStationCode !== null);

  if (
    status !== "running" ||
    freshnessTier === "stale" ||
    freshnessTier === "outdated" ||
    freshnessTier === "unknown" ||
    !hasAnyLocationSignal
  ) {
    return "last-reported";
  }

  if (
    trackingMode === "simulated" ||
    (!progress.coordinates &&
      progress.currentPositionStatus === "departed" &&
      progress.segmentProgress !== null)
  ) {
    return "estimated";
  }

  if (trackingMode === "real-time" && progress.coordinates !== null) {
    return "provider-reported";
  }

  if (progress.currentPositionStatus === "at-station") {
    return trackingMode === "real-time" ? "provider-reported" : "estimated";
  }

  return "last-reported";
}

/**
 * Human-readable caption for the position provenance across dashboard and map legend.
 */
export function formatPositionProvenanceLabel(
  kind: TrainPositionProvenanceKind,
  speedKmh: number | null = null
): string {
  switch (kind) {
    case "completed":
      return "Arrived at destination";
    case "provider-reported":
      return speedKmh !== null && speedKmh > 0
        ? `Provider-reported · ${Math.round(speedKmh)} km/h`
        : "Provider-reported position";
    case "estimated":
      return speedKmh !== null && speedKmh > 0
        ? `Estimated position · ~${Math.round(speedKmh)} km/h`
        : "Estimated position";
    case "last-reported":
      return "Last reported position";
  }
}

export function formatMapLegendTrainLabel(
  kind: TrainPositionProvenanceKind
): string {
  switch (kind) {
    case "completed":
      return "Completed run";
    case "provider-reported":
      return "Reported position";
    case "estimated":
      return "Estimated position";
    case "last-reported":
      return "Last reported position";
  }
}
