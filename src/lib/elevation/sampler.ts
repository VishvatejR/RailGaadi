import along from "@turf/along";
import { lineString, point } from "@turf/helpers";
import turfLength from "@turf/length";
import lineSlice from "@turf/line-slice";
import nearestPointOnLine from "@turf/nearest-point-on-line";
import {
  DEFAULT_SAMPLING_INTERVAL_KM,
  ELEVATION_ALGORITHM_VERSION,
  MAX_ELEVATION_SAMPLES,
  type ElevationStationAnchor,
  type SampledCorridorPoint,
  type SampledCorridorResult,
} from "./types";
import type {
  JourneyStop,
  LngLatTuple,
  TrainJourneyResponse,
  ValidatedRouteGeometry,
} from "../railradar/types";

const MAX_STATION_SNAP_DISTANCE_KM = 15;

function getOrderedSegments(
  geometry: ValidatedRouteGeometry
): readonly (readonly LngLatTuple[])[] {
  if (geometry.type === "LineString") {
    const coords = geometry.coordinates as readonly LngLatTuple[];
    return coords.length >= 2 ? [coords] : [];
  }
  const multi = geometry.coordinates as readonly (readonly LngLatTuple[])[];
  return multi.filter((seg) => seg.length >= 2);
}

/**
 * Deterministic fingerprint over validated route coordinates & sampling config so moving
 * train telemetry never busts static terrain elevation caches.
 */
export function computeGeometryFingerprint(
  geometry: ValidatedRouteGeometry,
  dataset = "COP90",
  intervalKm = DEFAULT_SAMPLING_INTERVAL_KM,
  algorithmVersion = ELEVATION_ALGORITHM_VERSION
): string {
  const segments = getOrderedSegments(geometry);
  let hash = 2166136261;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  };

  feed(`${geometry.type}|${dataset}|${intervalKm.toFixed(2)}|${algorithmVersion}|`);
  for (let s = 0; s < segments.length; s += 1) {
    feed(`S${s}:`);
    const seg = segments[s]!;
    for (const [lng, lat] of seg) {
      feed(`${lng.toFixed(5)},${lat.toFixed(5)};`);
    }
  }
  return `geo_${(hash >>> 0).toString(16).padStart(8, "0")}_${geometry.pointCount}`;
}

/**
 * Generates ordered route terrain sample locations along validated `LineString` or
 * `MultiLineString` railway geometry at ~1 km spacing (adaptively capped at 2,500 samples).
 * Preserves segment indices, origin/destination endpoints, and genuine geometry gaps.
 */
export function sampleValidatedRouteGeometry(
  geometry: ValidatedRouteGeometry,
  stops: readonly JourneyStop[] = [],
  journey?: Pick<TrainJourneyResponse, "status" | "progress">
): SampledCorridorResult | null {
  const rawSegments = getOrderedSegments(geometry);
  if (rawSegments.length === 0) {
    return null;
  }

  const segmentInfos = rawSegments
    .map((coords) => {
      const feature = lineString(coords.map((pt) => [pt[0], pt[1]]));
      const lengthKm = turfLength(feature, { units: "kilometers" });
      return { coords, feature, lengthKm };
    })
    .filter((seg) => Number.isFinite(seg.lengthKm) && seg.lengthKm > 0);

  if (segmentInfos.length === 0) {
    return null;
  }

  const totalGeometryKm = segmentInfos.reduce((acc, s) => acc + s.lengthKm, 0);
  if (!Number.isFinite(totalGeometryKm) || totalGeometryKm <= 0) {
    return null;
  }

  // Adaptive interval respecting the ~1 km baseline and hard 2,500 sample cap.
  const minAdaptiveInterval = totalGeometryKm / Math.max(1, MAX_ELEVATION_SAMPLES - segmentInfos.length * 2);
  const samplingIntervalKm =
    minAdaptiveInterval > DEFAULT_SAMPLING_INTERVAL_KM
      ? Math.ceil(minAdaptiveInterval * 10) / 10
      : DEFAULT_SAMPLING_INTERVAL_KM;

  const points: SampledCorridorPoint[] = [];
  let cumulativeBaseKm = 0;

  for (let segIdx = 0; segIdx < segmentInfos.length; segIdx += 1) {
    const seg = segmentInfos[segIdx]!;
    const segLen = seg.lengthKm;
    const distancesInSeg: number[] = [0];

    for (let d = samplingIntervalKm; d < segLen - samplingIntervalKm * 0.25; d += samplingIntervalKm) {
      distancesInSeg.push(d);
    }
    distancesInSeg.push(segLen);

    for (let i = 0; i < distancesInSeg.length; i += 1) {
      const localKm = distancesInSeg[i]!;
      const pt = along(seg.feature, localKm, { units: "kilometers" });
      const lng = pt.geometry.coordinates[0]!;
      const lat = pt.geometry.coordinates[1]!;

      points.push({
        index: points.length,
        segmentIndex: segIdx,
        lng: Math.round(lng * 1e6) / 1e6,
        lat: Math.round(lat * 1e6) / 1e6,
        chainageKm: Math.round((cumulativeBaseKm + localKm) * 100) / 100,
        isOrigin: segIdx === 0 && i === 0,
        isDestination: segIdx === segmentInfos.length - 1 && i === distancesInSeg.length - 1,
      });
    }

    cumulativeBaseKm += segLen;
  }

  const roundedTotalKm = Math.round(totalGeometryKm * 10) / 10;

  const projectCoordToChainage = (lng: number, lat: number): number | null => {
    let bestSnapDist = Infinity;
    let bestChainageKm: number | null = null;
    let baseKm = 0;

    for (const seg of segmentInfos) {
      const targetPt = point([lng, lat]);
      const snapped = nearestPointOnLine(seg.feature, targetPt, { units: "kilometers" });
      const snapDist = snapped.properties.dist ?? Infinity;
      if (snapDist <= MAX_STATION_SNAP_DISTANCE_KM && snapDist < bestSnapDist) {
        const sliced = lineSlice(
          point([seg.coords[0]![0], seg.coords[0]![1]]),
          snapped,
          seg.feature
        );
        const localLen = turfLength(sliced, { units: "kilometers" });
        bestSnapDist = snapDist;
        bestChainageKm = Math.round((baseKm + Math.max(0, Math.min(seg.lengthKm, localLen))) * 10) / 10;
      }
      baseKm += seg.lengthKm;
    }

    return bestChainageKm;
  };

  // Map passenger halt station anchors onto cumulative geometry chainage cleanly.
  const stationAnchors: ElevationStationAnchor[] = [];
  for (const stop of stops) {
    if (!stop.isHalt || stop.state === "skipped" || !stop.coordinates) {
      continue;
    }
    const chainageKm = projectCoordToChainage(stop.coordinates.lng, stop.coordinates.lat);
    if (chainageKm === null) {
      continue;
    }
    stationAnchors.push({
      key: `${stop.sequence}::${stop.stationCode}`,
      sequence: stop.sequence,
      stationCode: stop.stationCode,
      stationName: stop.stationName,
      isHalt: stop.isHalt,
      chainageKm,
      elevationMeters: null,
    });
  }

  // Derive train chainage ONLY from validated position geometry / anchor sequence,
  // never equating timetable km% blindly with polyline chainage.
  let trainChainageKm: number | null = null;
  if (journey) {
    if (journey.status === "completed") {
      trainChainageKm = roundedTotalKm;
    } else if (journey.status === "running") {
      if (journey.progress.coordinates) {
        trainChainageKm = projectCoordToChainage(
          journey.progress.coordinates.lng,
          journey.progress.coordinates.lat
        );
      }
      if (trainChainageKm === null && journey.progress.currentSequence !== null) {
        const currentAnchor = stationAnchors.find(
          (a) => a.sequence === journey.progress.currentSequence
        );
        if (currentAnchor) {
          trainChainageKm = currentAnchor.chainageKm;
        } else {
          const anchorStop = stops.find(
            (s) => s.sequence === journey.progress.currentSequence && s.coordinates !== null
          );
          if (anchorStop?.coordinates) {
            trainChainageKm = projectCoordToChainage(
              anchorStop.coordinates.lng,
              anchorStop.coordinates.lat
            );
          }
        }
      }
    }
  }

  const geometryRevision = computeGeometryFingerprint(
    geometry,
    "COP90",
    samplingIntervalKm,
    ELEVATION_ALGORITHM_VERSION
  );

  return {
    geometry,
    geometryRevision,
    totalGeometryKm: roundedTotalKm,
    samplingIntervalKm,
    points,
    stationAnchors,
    trainChainageKm,
    hasDisconnectedGaps: segmentInfos.length > 1,
  };
}
