import { classifyTrainPositionProvenance } from "../railradar/provenance";
import type { TrainJourneyResponse } from "../railradar/types";
import {
  DEFAULT_SUBSTANTIAL_INCOMPLETE_THRESHOLD_PERCENT,
  ELEVATION_ALGORITHM_VERSION,
  type ElevationHighlightPoint,
  type ElevationProfileResponse,
  type ElevationSamplePoint,
  type ElevationSamplingMethod,
  type ElevationStationAnchor,
  type ElevationStats,
  type SampledCorridorResult,
} from "./types";

export const OPENTOPOGRAPHY_COP90_EXPLANATION =
  "Sampled terrain elevation along the railway route. Actual track elevation may differ, particularly at bridges and tunnels.";

export const OPENTOPOGRAPHY_ATTRIBUTION =
  "Copernicus Global Digital Elevation Model GLO-90 (COP90), distributed by OpenTopography (doi:10.5069/G9028PQB). © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA (EGM2008 geoid).";

function interpolateElevationAtChainage(
  samples: readonly ElevationSamplePoint[],
  targetChainageKm: number
): number | null {
  if (samples.length === 0) {
    return null;
  }

  let bestNearest: ElevationSamplePoint | null = null;
  let bestDist = Infinity;

  for (const s of samples) {
    if (s.elevationMeters === null) {
      continue;
    }
    const dist = Math.abs(s.chainageKm - targetChainageKm);
    if (dist < bestDist) {
      bestDist = dist;
      bestNearest = s;
    }
  }

  if (!bestNearest || bestDist > 5) {
    return null;
  }
  return bestNearest.elevationMeters;
}

/**
 * Builds static route elevation profile before telemetry overlays so static terrain data
 * remains cacheable across moving train observations on the same geometry.
 */
export function buildStaticElevationProfile(params: {
  readonly trainNumber: string;
  readonly departureDate: string;
  readonly corridor: SampledCorridorResult;
  readonly elevations: readonly (number | null)[];
  readonly dataKinds: readonly ("sampled" | "nodata" | "out-of-bounds")[];
  readonly dataset?: "COP90";
  readonly samplingMethod: ElevationSamplingMethod;
  readonly verticalDatum: string;
  readonly isSimulated: boolean;
  readonly requestCountUsed: number;
  readonly estimatedRasterMemoryBytes: number;
  readonly warnings?: readonly string[];
}): ElevationProfileResponse {
  const { corridor, elevations, dataKinds } = params;

  const samples: ElevationSamplePoint[] = corridor.points.map((pt, idx) => {
    const rawElev = elevations[idx] ?? null;
    const kind = rawElev !== null ? "sampled" : (dataKinds[idx] ?? "nodata");
    return {
      index: pt.index,
      segmentIndex: pt.segmentIndex,
      lng: pt.lng,
      lat: pt.lat,
      chainageKm: pt.chainageKm,
      elevationMeters: rawElev !== null && Number.isFinite(rawElev) ? Math.round(rawElev) : null,
      dataKind: kind === "sampled" && rawElev === null ? "nodata" : kind,
      isOrigin: pt.isOrigin,
      isDestination: pt.isDestination,
    };
  });

  const validSamples = samples.filter((s) => s.elevationMeters !== null);
  const sampleCount = samples.length;
  const validSampleCount = validSamples.length;
  const missingSampleCount = sampleCount - validSampleCount;
  const coveragePercent =
    sampleCount > 0 ? Math.round((validSampleCount / sampleCount) * 100) : null;
  const isSubstantiallyIncomplete =
    coveragePercent === null ||
    coveragePercent < DEFAULT_SUBSTANTIAL_INCOMPLETE_THRESHOLD_PERCENT;

  let highestSample: ElevationHighlightPoint | null = null;
  let lowestSample: ElevationHighlightPoint | null = null;

  if (!isSubstantiallyIncomplete) {
    for (const sample of validSamples) {
      const elev = sample.elevationMeters!;
      if (!highestSample || elev > highestSample.elevationMeters) {
        highestSample = {
          index: sample.index,
          chainageKm: sample.chainageKm,
          elevationMeters: elev,
          lng: sample.lng,
          lat: sample.lat,
        };
      }
      if (!lowestSample || elev < lowestSample.elevationMeters) {
        lowestSample = {
          index: sample.index,
          chainageKm: sample.chainageKm,
          elevationMeters: elev,
          lng: sample.lng,
          lat: sample.lat,
        };
      }
    }
  } else if (validSamples.length > 0) {
    // Even when coverage is incomplete, surface the available extremes but
    // mark them explicitly as partial / best-available rather than route-wide maxima.
    for (const sample of validSamples) {
      const elev = sample.elevationMeters!;
      if (!highestSample || elev > highestSample.elevationMeters) {
        highestSample = {
          index: sample.index,
          chainageKm: sample.chainageKm,
          elevationMeters: elev,
          lng: sample.lng,
          lat: sample.lat,
        };
      }
      if (!lowestSample || elev < lowestSample.elevationMeters) {
        lowestSample = {
          index: sample.index,
          chainageKm: sample.chainageKm,
          elevationMeters: elev,
          lng: sample.lng,
          lat: sample.lat,
        };
      }
    }
  }

  const originElevationMeters = samples[0]?.elevationMeters ?? null;
  const destinationElevationMeters =
    samples[samples.length - 1]?.elevationMeters ?? null;
  const originDestinationDeltaMeters =
    originElevationMeters !== null && destinationElevationMeters !== null
      ? destinationElevationMeters - originElevationMeters
      : null;

  const stationAnchors: ElevationStationAnchor[] = corridor.stationAnchors.map((anchor) => ({
    ...anchor,
    elevationMeters: interpolateElevationAtChainage(samples, anchor.chainageKm),
  }));

  const stats: ElevationStats = {
    totalGeometryKm: corridor.totalGeometryKm,
    coveredGeometryKm: null,
    remainingGeometryKm: null,
    trainChainageKm: null,
    trainPositionKind: "unavailable",
    trainPositionElevationMeters: null,
    sampleCount,
    validSampleCount,
    missingSampleCount,
    coveragePercent,
    isSubstantiallyIncomplete,
    highestSample,
    lowestSample,
    highestCoveredElevationMeters: null,
    highestRemainingElevationMeters: null,
    originElevationMeters,
    destinationElevationMeters,
    originDestinationDeltaMeters,
  };

  return {
    trainNumber: params.trainNumber,
    departureDate: params.departureDate,
    geometryRevision: corridor.geometryRevision,
    dataset: params.dataset ?? "COP90",
    datasetLabel: "Copernicus GLO-90 (COP90)",
    resolutionApproxLabel: "~90 m (3 arc-seconds)",
    samplingIntervalKm: corridor.samplingIntervalKm,
    samplingAlgorithmVersion: ELEVATION_ALGORITHM_VERSION,
    samplingMethod: params.samplingMethod,
    verticalDatum: params.verticalDatum,
    attribution: params.isSimulated
      ? "Simulated terrain profile matching MMCT → NDLS corridor scale (local demo mode)."
      : OPENTOPOGRAPHY_ATTRIBUTION,
    explanationNote: OPENTOPOGRAPHY_COP90_EXPLANATION,
    isSimulated: params.isSimulated,
    isPartial: missingSampleCount > 0,
    requestCountUsed: params.requestCountUsed,
    estimatedRasterMemoryBytes: params.estimatedRasterMemoryBytes,
    warnings: params.warnings ?? [],
    samples,
    stationAnchors,
    stats,
    cached: false,
  };
}

/**
 * Applies live or estimated train position metadata dynamically over a cached static
 * elevation profile without mutating or re-fetching DEM data.
 */
export function applyJourneyTelemetryToElevationProfile(
  profile: ElevationProfileResponse,
  corridor: SampledCorridorResult,
  journey: TrainJourneyResponse,
  cached: boolean
): ElevationProfileResponse {
  const isStaticContext = Boolean(journey.isStaticContextOnly);
  const trainChainageKm = isStaticContext ? null : corridor.trainChainageKm;
  const posKind = classifyTrainPositionProvenance(journey);

  let trainPositionKind: ElevationStats["trainPositionKind"] = "unavailable";
  if (!isStaticContext) {
    if (journey.status === "completed") {
      trainPositionKind = "completed";
    } else if (trainChainageKm !== null) {
      trainPositionKind =
        posKind === "provider-reported"
          ? "provider-reported"
          : posKind === "estimated"
            ? "estimated"
            : posKind === "last-reported"
              ? "last-reported"
              : "unavailable";
    }
  }

  let coveredGeometryKm: number | null = null;
  let remainingGeometryKm: number | null = null;
  let trainPositionElevationMeters: number | null = null;
  let highestCoveredElevationMeters: number | null = null;
  let highestRemainingElevationMeters: number | null = null;

  if (
    trainChainageKm !== null &&
    journey.status !== "cancelled" &&
    !isStaticContext
  ) {
    coveredGeometryKm = Math.round(
      Math.max(0, Math.min(profile.stats.totalGeometryKm, trainChainageKm)) * 10
    ) / 10;
    remainingGeometryKm =
      Math.round(Math.max(0, profile.stats.totalGeometryKm - coveredGeometryKm) * 10) / 10;
    trainPositionElevationMeters = interpolateElevationAtChainage(
      profile.samples,
      coveredGeometryKm
    );

    if (!profile.stats.isSubstantiallyIncomplete) {
      for (const s of profile.samples) {
        if (s.elevationMeters === null) {
          continue;
        }
        if (s.chainageKm <= coveredGeometryKm + 0.05) {
          if (
            highestCoveredElevationMeters === null ||
            s.elevationMeters > highestCoveredElevationMeters
          ) {
            highestCoveredElevationMeters = s.elevationMeters;
          }
        } else if (
          highestRemainingElevationMeters === null ||
          s.elevationMeters > highestRemainingElevationMeters
        ) {
          highestRemainingElevationMeters = s.elevationMeters;
        }
      }
    }
  }

  const warnings = [...profile.warnings];
  if (journey.staticContextNotice) {
    warnings.push(journey.staticContextNotice);
  }
  if (isStaticContext) {
    warnings.push(
      journey.routeGeometry?.isDivertedRoute
        ? "Live train updates expired (>2m); showing static terrain profile for the scheduled route geometry only (last known status indicated a diversion)."
        : "Live train updates expired (>2m); showing static route terrain profile without live train position."
    );
  }

  return {
    ...profile,
    cached,
    warnings,
    stationAnchors: profile.stationAnchors,
    stats: {
      ...profile.stats,
      coveredGeometryKm,
      remainingGeometryKm,
      trainChainageKm: coveredGeometryKm,
      trainPositionKind,
      trainPositionElevationMeters,
      highestCoveredElevationMeters,
      highestRemainingElevationMeters,
    },
  };
}

export type ElevationLegendItemId =
  | "covered"
  | "remaining"
  | "missing"
  | "highest"
  | "lowest"
  | "train"
  | "stations";

export interface ElevationLegendItem {
  readonly id: ElevationLegendItemId;
  readonly label: string;
}

/**
 * Returns legend entries strictly matching visual elements actually plotted
 * on the current elevation chart (`DATA-2`).
 */
export function getElevationLegendItems(
  profile: Pick<ElevationProfileResponse, "isPartial" | "stationAnchors" | "stats">
): readonly ElevationLegendItem[] {
  const items: ElevationLegendItem[] = [
    { id: "covered", label: "Covered route" },
    {
      id: "remaining",
      label:
        profile.stats.coveredGeometryKm !== null ? "Remaining route" : "Route terrain",
    },
  ];

  if (profile.isPartial) {
    items.push({ id: "missing", label: "Missing terrain data" });
  }
  if (profile.stats.highestSample) {
    items.push({ id: "highest", label: "Highest terrain sample" });
  }
  if (profile.stats.lowestSample) {
    items.push({ id: "lowest", label: "Lowest terrain sample" });
  }
  if (profile.stats.trainChainageKm !== null) {
    const trainLabel =
      profile.stats.trainPositionKind === "last-reported"
        ? "Last reported train"
        : profile.stats.trainPositionKind === "estimated"
          ? "Estimated train position"
          : profile.stats.trainPositionKind === "completed"
            ? "Train arrived"
            : "Reported train position";
    items.push({ id: "train", label: trainLabel });
  }
  if (profile.stationAnchors.length > 0) {
    items.push({ id: "stations", label: "Station anchors" });
  }

  return items;
}

/**
 * Selects non-overlapping spaced station anchors for compact plot-floor code labels
 * so dense 100+ station routes remain uncluttered (`DATA-3`).
 */
export function selectVisibleElevationStationAnchors(
  anchors: readonly ElevationStationAnchor[],
  totalKm: number,
  maxLabels = 6
): readonly ElevationStationAnchor[] {
  if (anchors.length === 0 || maxLabels <= 0) {
    return [];
  }

  const halts = anchors.filter((a) => a.isHalt);
  const candidates = halts.length >= 2 ? halts : anchors;
  if (candidates.length <= maxLabels) {
    return candidates;
  }

  const minSpacingKm = Math.max(25, (Math.max(1, totalKm) / Math.max(1, maxLabels - 1)) * 0.72);
  const first = candidates[0]!;
  const last = candidates[candidates.length - 1]!;
  const chosen: ElevationStationAnchor[] = [first];

  for (let i = 1; i < candidates.length - 1; i += 1) {
    if (chosen.length >= maxLabels - 1) {
      break;
    }
    const curr = candidates[i]!;
    const prevChosen = chosen[chosen.length - 1]!;
    if (
      curr.chainageKm - prevChosen.chainageKm >= minSpacingKm &&
      last.chainageKm - curr.chainageKm >= minSpacingKm * 0.75
    ) {
      chosen.push(curr);
    }
  }

  if (last.key !== first.key) {
    chosen.push(last);
  }
  return chosen;
}
