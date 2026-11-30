import along from "@turf/along";
import bbox from "@turf/bbox";
import bearing from "@turf/bearing";
import distance from "@turf/distance";
import { featureCollection, lineString, point } from "@turf/helpers";
import turfLength from "@turf/length";
import lineSlice from "@turf/line-slice";
import nearestPointOnLine from "@turf/nearest-point-on-line";
import type { Feature, FeatureCollection, LineString } from "geojson";
import {
  classifyTrainPositionProvenance,
  type TrainPositionProvenanceKind,
} from "./provenance";
import type {
  DiversionSegmentGeometry,
  GeoCoordinate,
  JourneyStop,
  LngLatTuple,
  RouteGeometryScope,
  RouteGeometrySource,
  TrainJourneyResponse,
  ValidatedRouteGeometry,
} from "./types";

const MAX_CONTINUOUS_VERTEX_GAP_KM = 2000;
const MAX_TRACK_SNAP_DISTANCE_KM = 15;

/**
 * Progressive MapLibre zoom thresholds tuned for Indian long-distance corridors:
 * - Overview (`zoom < 6.2`): Origin, Destination, Current/Last Reported station, Next Halt.
 * - Medium (`6.2 <= zoom < 8.4`): Reveals all scheduled passenger halts (`isHalt === true`).
 * - High (`zoom >= 8.4`): Reveals all intermediate crossing / non-halt stations (`100+` stop corridors).
 */
export const STATION_VISIBILITY_ZOOM_THRESHOLDS = {
  haltsMinZoom: 6.2,
  allStationsMinZoom: 8.4,
  fullNameHaltMinZoom: 7.4,
  fullNameAllMinZoom: 9.4,
} as const;

/**
 * Returns MapLibre GL filter expressions governing progressive station circle and label visibility.
 */
export function buildStationFilterExpressions(showAllStations: boolean): {
  readonly dotFilter: unknown[];
  readonly labelFilter: unknown[];
} {
  const essentialAnchorExpr = [
    "any",
    ["==", ["get", "isOrigin"], true],
    ["==", ["get", "isDestination"], true],
    ["==", ["get", "isCurrentReport"], true],
    ["==", ["get", "isNextHalt"], true],
  ];

  if (showAllStations) {
    return {
      dotFilter: ["boolean", true],
      labelFilter: ["boolean", true],
    };
  }

  const zoomProgressiveFilter = [
    "any",
    essentialAnchorExpr,
    ["all", ["==", ["get", "isHalt"], true], [">=", ["zoom"], STATION_VISIBILITY_ZOOM_THRESHOLDS.haltsMinZoom]],
    [">=", ["zoom"], STATION_VISIBILITY_ZOOM_THRESHOLDS.allStationsMinZoom],
  ];

  return {
    dotFilter: zoomProgressiveFilter,
    labelFilter: zoomProgressiveFilter,
  };
}

export interface RawGeometryValidationResult {
  readonly geometry: ValidatedRouteGeometry | null;
  readonly trainNumberMatches: boolean;
  readonly warnings: readonly string[];
}

export type TrainMapPositionMode =
  | "provider-coordinates"
  | "segment-progress"
  | "at-station-anchor"
  | "last-reported-station"
  | "completed-endpoint";

export interface ResolvedTrainMapPosition {
  readonly lng: number;
  readonly lat: number;
  readonly bearingDegrees: number | null;
  readonly sourceMode: TrainMapPositionMode;
  readonly positionKind: TrainPositionProvenanceKind;
  readonly isStaleFrozen: boolean;
  readonly offRouteWarning: boolean;
  readonly anchorStationCode: string | null;
  readonly anchorStationName: string | null;
}

export interface MapStationPointProperties {
  readonly sequence: number;
  readonly stationCode: string;
  readonly stationName: string;
  readonly isHalt: boolean;
  readonly state: JourneyStop["state"];
  readonly isOrigin: boolean;
  readonly isDestination: boolean;
  readonly isCurrentReport: boolean;
  readonly isNextHalt: boolean;
  readonly skipReason: JourneyStop["skipReason"];
}

export interface ComputedJourneyMapData {
  readonly completedLines: FeatureCollection<LineString>;
  readonly remainingLines: FeatureCollection<LineString>;
  readonly diversionLines: FeatureCollection<LineString>;
  readonly schematicCompletedLines: FeatureCollection<LineString>;
  readonly schematicRemainingLines: FeatureCollection<LineString>;
  readonly stationPoints: readonly {
    readonly coordinates: LngLatTuple;
    readonly stop: JourneyStop;
    readonly isCurrentReport: boolean;
    readonly isNextHalt: boolean;
  }[];
  readonly trainPosition: ResolvedTrainMapPosition | null;
  readonly bounds: readonly [number, number, number, number] | null;
  readonly hasValidTrackGeometry: boolean;
  readonly hasSchematicFallback: boolean;
  readonly hasGeometryGaps: boolean;
  readonly isDivertedRoute: boolean;
  readonly warnings: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates `[lng, lat]` numeric ranges and rejects swapped Indian `[lat, lng]` tuples.
 */
export function isValidLngLatTuple(lng: unknown, lat: unknown): boolean {
  if (
    typeof lng !== "number" ||
    typeof lat !== "number" ||
    !Number.isFinite(lng) ||
    !Number.isFinite(lat)
  ) {
    return false;
  }

  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return false;
  }

  // Catch swapped [lat, lng] coordinates in the Indian Railways geographic bounding box
  // (India spans roughly lat 6..38°N, lng 68..98°E; swapping puts lng in 5..39 and lat in 67..99).
  if (lng >= 5 && lng <= 39 && lat >= 67 && lat <= 99) {
    return false;
  }

  return true;
}

/**
 * Validates and constructs a `{ lng, lat }` coordinate object.
 */
export function normalizeGeoCoordinate(lng: unknown, lat: unknown): GeoCoordinate | null {
  if (!isValidLngLatTuple(lng, lat)) {
    return null;
  }

  return {
    lng: Math.round((lng as number) * 1_000_000) / 1_000_000,
    lat: Math.round((lat as number) * 1_000_000) / 1_000_000,
  };
}

function parseGeoJsonPosition(raw: unknown): LngLatTuple | null {
  if (!Array.isArray(raw) || raw.length < 2) {
    return null;
  }
  const lng = raw[0];
  const lat = raw[1];
  if (!isValidLngLatTuple(lng, lat)) {
    return null;
  }
  return [lng as number, lat as number];
}

/**
 * Splits a single vertex sequence into disconnected sub-segments whenever consecutive
 * points jump by an implausible distance, avoiding fake straight bridges across missing geometry.
 */
function splitAnomalousLineGaps(
  coords: readonly LngLatTuple[]
): { parts: LngLatTuple[][]; hadSplit: boolean } {
  if (coords.length < 2) {
    return { parts: [], hadSplit: false };
  }

  const parts: LngLatTuple[][] = [];
  let currentPart: LngLatTuple[] = [coords[0]!];
  let hadSplit = false;

  for (let i = 1; i < coords.length; i += 1) {
    const prev = coords[i - 1]!;
    const next = coords[i]!;
    const segDistKm = distance(point([prev[0], prev[1]]), point([next[0], next[1]]), {
      units: "kilometers",
    });

    if (segDistKm > MAX_CONTINUOUS_VERTEX_GAP_KM) {
      if (currentPart.length >= 2) {
        parts.push(currentPart);
      }
      currentPart = [next];
      hadSplit = true;
    } else {
      currentPart.push(next);
    }
  }

  if (currentPart.length >= 2) {
    parts.push(currentPart);
  }

  return { parts, hadSplit };
}

/**
 * Decodes a Google Encoded Polyline (precision 1e-5) into validated GeoJSON `[lng, lat]` tuples.
 */
export function decodeGooglePolyline(encoded: string): LngLatTuple[] | null {
  if (typeof encoded !== "string" || encoded.trim().length === 0) {
    return null;
  }

  const points: LngLatTuple[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  try {
    while (index < encoded.length) {
      let shift = 0;
      let result = 0;
      let byte: number;

      do {
        if (index >= encoded.length) {
          return null;
        }
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);

      const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
      lat += dLat;

      shift = 0;
      result = 0;
      do {
        if (index >= encoded.length) {
          return null;
        }
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);

      const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
      lng += dLng;

      const parsedLng = lng / 1e5;
      const parsedLat = lat / 1e5;
      if (!isValidLngLatTuple(parsedLng, parsedLat)) {
        return null;
      }

      points.push([parsedLng, parsedLat]);
    }
  } catch {
    return null;
  }

  return points.length >= 2 ? points : null;
}

function buildValidatedGeometryFromParts(
  parts: readonly (readonly LngLatTuple[])[],
  source: RouteGeometrySource,
  scope: RouteGeometryScope,
  isDivertedRoute: boolean,
  trainNumberMatches: boolean,
  hadAnomalySplit = false
): ValidatedRouteGeometry | null {
  const validParts = parts.filter((part) => part.length >= 2);
  if (validParts.length === 0) {
    return null;
  }

  const pointCount = validParts.reduce((acc, part) => acc + part.length, 0);
  const hasGeometryGaps = validParts.length > 1 || hadAnomalySplit;

  if (validParts.length === 1) {
    return {
      type: "LineString",
      coordinates: validParts[0]!,
      segmentCount: 1,
      pointCount,
      hasGeometryGaps: hadAnomalySplit,
      source,
      scope,
      isDivertedRoute,
      trainNumberMatches,
    };
  }

  return {
    type: "MultiLineString",
    coordinates: validParts,
    segmentCount: validParts.length,
    pointCount,
    hasGeometryGaps,
    source,
    scope,
    isDivertedRoute,
    trainNumberMatches,
  };
}

/**
 * Validates GeoJSON route geometry (`LineString` or `MultiLineString`, Feature or raw Geometry),
 * encoded polyline fallback, `[lat, lng]` coordinate arrays, and train identity matching.
 */
export function validateUpstreamRouteGeometry(params: {
  readonly rawRouteContainer: unknown;
  readonly expectedTrainNumber: string;
  readonly source: RouteGeometrySource;
  readonly scope: RouteGeometryScope;
  readonly isDivertedRoute: boolean;
}): RawGeometryValidationResult {
  const { rawRouteContainer, expectedTrainNumber, source, scope, isDivertedRoute } = params;
  const warnings: string[] = [];

  if (!isPlainObject(rawRouteContainer)) {
    return { geometry: null, trainNumberMatches: true, warnings };
  }

  const normalizedExpected = expectedTrainNumber.trim().toUpperCase();
  const containerTrainNum =
    typeof rawRouteContainer.trainNumber === "string"
      ? rawRouteContainer.trainNumber.trim().toUpperCase()
      : null;

  let featureTrainNum: string | null = null;
  const rawGeoJson = isPlainObject(rawRouteContainer.geojson)
    ? rawRouteContainer.geojson
    : null;

  if (
    rawGeoJson &&
    isPlainObject(rawGeoJson.properties) &&
    typeof rawGeoJson.properties.trainNumber === "string"
  ) {
    featureTrainNum = rawGeoJson.properties.trainNumber.trim().toUpperCase();
  }

  const reportedTrainNumber = containerTrainNum ?? featureTrainNum;
  if (reportedTrainNumber && reportedTrainNumber !== normalizedExpected) {
    warnings.push(
      `Route geometry train number (${reportedTrainNumber}) did not match train ${normalizedExpected}; geometry omitted.`
    );
    return {
      geometry: null,
      trainNumberMatches: false,
      warnings,
    };
  }

  // 1. Prefer GeoJSON representation (`LineString` or `MultiLineString`)
  const geometryNode =
    rawGeoJson?.type === "Feature" && isPlainObject(rawGeoJson.geometry)
      ? rawGeoJson.geometry
      : rawGeoJson;

  if (geometryNode && (geometryNode.type === "LineString" || geometryNode.type === "MultiLineString")) {
    if (geometryNode.type === "LineString" && Array.isArray(geometryNode.coordinates)) {
      const parsedCoords: LngLatTuple[] = [];
      let rejectedCount = 0;

      for (const rawCoord of geometryNode.coordinates) {
        const tuple = parseGeoJsonPosition(rawCoord);
        if (tuple) {
          parsedCoords.push(tuple);
        } else {
          rejectedCount += 1;
        }
      }

      if (rejectedCount > 0) {
        warnings.push(
          `Ignored ${rejectedCount} invalid or reversed route coordinates.`
        );
      }

      if (parsedCoords.length >= 2) {
        const { parts, hadSplit } = splitAnomalousLineGaps(parsedCoords);
        if (hadSplit) {
          warnings.push("Route geometry contains disconnected rail segments.");
        }
        const validated = buildValidatedGeometryFromParts(
          parts,
          source,
          scope,
          isDivertedRoute,
          true,
          hadSplit
        );
        return { geometry: validated, trainNumberMatches: true, warnings };
      }

      if (geometryNode.coordinates.length > 0) {
        warnings.push("Route LineString did not contain at least 2 valid [lng, lat] points.");
      }
      return { geometry: null, trainNumberMatches: true, warnings };
    }

    if (geometryNode.type === "MultiLineString" && Array.isArray(geometryNode.coordinates)) {
      const validParts: LngLatTuple[][] = [];
      let rejectedParts = 0;

      for (const rawPart of geometryNode.coordinates) {
        if (!Array.isArray(rawPart)) {
          rejectedParts += 1;
          continue;
        }
        const parsedPart: LngLatTuple[] = [];
        let invalidInPart = 0;
        for (const rawCoord of rawPart) {
          const tuple = parseGeoJsonPosition(rawCoord);
          if (tuple) {
            parsedPart.push(tuple);
          } else {
            invalidInPart += 1;
          }
        }
        if (invalidInPart > 0) {
          warnings.push(`Ignored ${invalidInPart} invalid coordinates in a route segment.`);
        }
        if (parsedPart.length >= 2) {
          const { parts, hadSplit } = splitAnomalousLineGaps(parsedPart);
          if (hadSplit) {
            warnings.push("Discontinuity detected inside MultiLineString route segment.");
          }
          validParts.push(...parts);
        } else {
          rejectedParts += 1;
        }
      }

      if (rejectedParts > 0) {
        warnings.push(`Skipped ${rejectedParts} incomplete route segment(s).`);
      }

      const validated = buildValidatedGeometryFromParts(
        validParts,
        source,
        scope,
        isDivertedRoute,
        true,
        validParts.length > 1
      );
      if (validated?.hasGeometryGaps) {
        warnings.push("Track geometry has disconnected gaps preserved for accuracy.");
      }
      return { geometry: validated, trainNumberMatches: true, warnings };
    }
  }

  // 2. Fall back to `encodedPolyline` (Google polyline5 `[lat, lng]`)
  if (typeof rawRouteContainer.encodedPolyline === "string") {
    const decoded = decodeGooglePolyline(rawRouteContainer.encodedPolyline);
    if (decoded) {
      const { parts, hadSplit } = splitAnomalousLineGaps(decoded);
      const validated = buildValidatedGeometryFromParts(
        parts,
        source,
        scope,
        isDivertedRoute,
        true,
        hadSplit
      );
      return { geometry: validated, trainNumberMatches: true, warnings };
    }
    warnings.push("Encoded route polyline could not be decoded cleanly.");
  }

  // 3. Fall back to flat `[lat, lng][]` coordinates array (documented RailRadar `coordinates` format)
  if (Array.isArray(rawRouteContainer.coordinates)) {
    const converted: LngLatTuple[] = [];
    for (const item of rawRouteContainer.coordinates) {
      if (Array.isArray(item) && item.length >= 2) {
        const lat = item[0];
        const lng = item[1];
        if (isValidLngLatTuple(lng, lat)) {
          converted.push([lng as number, lat as number]);
        }
      }
    }
    if (converted.length >= 2) {
      const { parts, hadSplit } = splitAnomalousLineGaps(converted);
      const validated = buildValidatedGeometryFromParts(
        parts,
        source,
        scope,
        isDivertedRoute,
        true,
        hadSplit
      );
      return { geometry: validated, trainNumberMatches: true, warnings };
    }
  }

  return { geometry: null, trainNumberMatches: true, warnings };
}

/**
 * Extracts raw track LineString parts from a validated geometry.
 */
export function extractGeometryLineParts(
  geometry: ValidatedRouteGeometry | null
): LngLatTuple[][] {
  if (!geometry) {
    return [];
  }

  if (geometry.type === "LineString") {
    const coords = geometry.coordinates as readonly LngLatTuple[];
    return coords.length >= 2 ? [coords.map((pt) => [pt[0], pt[1]] as LngLatTuple)] : [];
  }

  const multi = geometry.coordinates as readonly (readonly LngLatTuple[])[];
  return multi
    .filter((part) => part.length >= 2)
    .map((part) => part.map((pt) => [pt[0], pt[1]] as LngLatTuple));
}

function createLineFeature(
  coords: readonly LngLatTuple[],
  properties: Record<string, unknown> = {}
): Feature<LineString> {
  return lineString(
    coords.map((pt) => [pt[0], pt[1]]),
    properties
  );
}

function computeForwardBearingAlongLine(
  line: Feature<LineString>,
  distKm: number
): number | null {
  const totalLen = turfLength(line, { units: "kilometers" });
  if (totalLen <= 0.01) {
    return null;
  }

  const clamped = Math.max(0, Math.min(totalLen, distKm));
  const stepBack = Math.max(0, clamped - 0.5);
  const stepAhead = Math.min(totalLen, clamped + 0.5);

  if (stepAhead - stepBack < 0.01) {
    return null;
  }

  const ptA = along(line, stepBack, { units: "kilometers" });
  const ptB = along(line, stepAhead, { units: "kilometers" });
  const rawBearing = bearing(ptA, ptB);
  if (!Number.isFinite(rawBearing)) {
    return null;
  }
  return ((Math.round(rawBearing) % 360) + 360) % 360;
}

function splitMultiPartRouteAtTarget(
  parts: readonly LngLatTuple[][],
  splitTarget: LngLatTuple
): {
  completed: Feature<LineString>[];
  remaining: Feature<LineString>[];
  snappedPartIndex: number;
  snappedDistanceKm: number;
  snappedPoint: LngLatTuple;
  snappedLineBearing: number | null;
} {
  let bestPartIndex = 0;
  let bestDistKm = Infinity;
  let bestLocationKm = 0;
  let bestSnappedCoord: LngLatTuple = parts[0]![0]!;

  const targetPoint = point([splitTarget[0], splitTarget[1]]);

  for (let i = 0; i < parts.length; i += 1) {
    const partLine = createLineFeature(parts[i]!);
    const snapped = nearestPointOnLine(partLine, targetPoint, { units: "kilometers" });
    const dist = snapped.properties.dist ?? Infinity;
    if (dist < bestDistKm) {
      bestDistKm = dist;
      bestPartIndex = i;
      bestLocationKm = snapped.properties.location ?? 0;
      const coord = snapped.geometry.coordinates;
      bestSnappedCoord = [coord[0]!, coord[1]!];
    }
  }

  const completed: Feature<LineString>[] = [];
  const remaining: Feature<LineString>[] = [];

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (i < bestPartIndex) {
      completed.push(createLineFeature(part, { segment: "completed", partIndex: i }));
    } else if (i > bestPartIndex) {
      remaining.push(createLineFeature(part, { segment: "remaining", partIndex: i }));
    } else {
      const partLine = createLineFeature(part);
      const startCoord = part[0]!;
      const endCoord = part[part.length - 1]!;
      const distFromStart = distance(
        point([startCoord[0], startCoord[1]]),
        point([bestSnappedCoord[0], bestSnappedCoord[1]]),
        { units: "kilometers" }
      );
      const distToEnd = distance(
        point([bestSnappedCoord[0], bestSnappedCoord[1]]),
        point([endCoord[0], endCoord[1]]),
        { units: "kilometers" }
      );

      if (distFromStart > 0.05) {
        const slicedBefore = lineSlice(
          point([startCoord[0], startCoord[1]]),
          point([bestSnappedCoord[0], bestSnappedCoord[1]]),
          partLine
        );
        if (slicedBefore.geometry.coordinates.length >= 2) {
          completed.push(
            createLineFeature(
              slicedBefore.geometry.coordinates.map((c) => [c[0]!, c[1]!] as LngLatTuple),
              { segment: "completed", partIndex: i }
            )
          );
        }
      }

      if (distToEnd > 0.05) {
        const slicedAfter = lineSlice(
          point([bestSnappedCoord[0], bestSnappedCoord[1]]),
          point([endCoord[0], endCoord[1]]),
          partLine
        );
        if (slicedAfter.geometry.coordinates.length >= 2) {
          remaining.push(
            createLineFeature(
              slicedAfter.geometry.coordinates.map((c) => [c[0]!, c[1]!] as LngLatTuple),
              { segment: "remaining", partIndex: i }
            )
          );
        }
      }
    }
  }

  const activeLine = createLineFeature(parts[bestPartIndex]!);
  const snappedLineBearing = computeForwardBearingAlongLine(activeLine, bestLocationKm);

  return {
    completed,
    remaining,
    snappedPartIndex: bestPartIndex,
    snappedDistanceKm: bestDistKm,
    snappedPoint: bestSnappedCoord,
    snappedLineBearing,
  };
}

function findMatchingAnchorStop(
  stops: readonly JourneyStop[],
  stationCode: string | null,
  sequence: number | null
): JourneyStop | null {
  if (sequence !== null) {
    const bySeq = stops.find((s) => s.sequence === sequence && s.coordinates !== null);
    if (bySeq) {
      return bySeq;
    }
  }

  if (stationCode) {
    const normalized = stationCode.trim().toUpperCase();
    const byCode = stops.find(
      (s) => s.stationCode.toUpperCase() === normalized && s.coordinates !== null
    );
    if (byCode) {
      return byCode;
    }
  }

  return null;
}

function findNextValidStopAfter(
  stops: readonly JourneyStop[],
  anchorStop: JourneyStop
): JourneyStop | null {
  const anchorIndex = stops.findIndex(
    (s) => s.sequence === anchorStop.sequence && s.stationCode === anchorStop.stationCode
  );
  if (anchorIndex < 0) {
    return null;
  }

  for (let i = anchorIndex + 1; i < stops.length; i += 1) {
    const candidate = stops[i]!;
    if (candidate.state !== "skipped" && candidate.coordinates !== null) {
      return candidate;
    }
  }

  return null;
}

function findLastReliableAnchorStop(stops: readonly JourneyStop[]): JourneyStop | null {
  for (let i = stops.length - 1; i >= 0; i -= 1) {
    const stop = stops[i]!;
    if ((stop.state === "current" || stop.state === "passed") && stop.coordinates !== null) {
      return stop;
    }
  }
  return null;
}

/**
 * Computes complete Turf.js-validated map layers (`completed`, `remaining`, `diversion`,
 * explicit schematic fallback connectors, station pins, safe train placement, and map bounding box).
 *
 * Strictly avoids extrapolating train markers via arbitrary full-route percentages or bridging
 * geometry gaps with unflagged straight lines.
 */
export function computeJourneyMapData(
  journey: TrainJourneyResponse
): ComputedJourneyMapData {
  const warnings = [...(journey.routeGeometry?.warnings ?? [])];
  const scheduledParts = extractGeometryLineParts(
    journey.routeGeometry?.scheduledRoute ?? null
  );
  const diversionSegments: readonly DiversionSegmentGeometry[] =
    journey.routeGeometry?.diversionSegments ?? [];

  const stationPoints = journey.stops
    .filter((stop): stop is JourneyStop & { coordinates: GeoCoordinate } => stop.coordinates !== null)
    .map((stop) => ({
      coordinates: [stop.coordinates.lng, stop.coordinates.lat] as LngLatTuple,
      stop,
      isCurrentReport:
        stop.state === "current" ||
        (journey.progress.currentStationCode !== null &&
          stop.stationCode.toUpperCase() ===
            journey.progress.currentStationCode.toUpperCase() &&
          (journey.progress.currentSequence === null ||
            stop.sequence === journey.progress.currentSequence)),
      isNextHalt:
        journey.nextHalt !== null &&
        stop.stationCode.toUpperCase() === journey.nextHalt.stationCode.toUpperCase() &&
        stop.sequence === journey.nextHalt.sequence,
    }));

  const hasValidTrackGeometry = scheduledParts.length > 0;
  const hasSchematicFallback = !hasValidTrackGeometry && stationPoints.length >= 2;
  const isDivertedRoute =
    Boolean(journey.routeGeometry?.isDivertedRoute) ||
    journey.progress.isDivertedLocation ||
    diversionSegments.length > 0;

  if (hasSchematicFallback) {
    warnings.push(
      "Actual railway track geometry is unavailable; showing schematic station connectors only."
    );
  }

  const diversionFeatures: Feature<LineString>[] = [];
  for (const div of diversionSegments) {
    for (const part of extractGeometryLineParts(div.geometry)) {
      diversionFeatures.push(
        createLineFeature(part, {
          segment: "diversion",
          from: div.fromStationCode,
          to: div.toStationCode,
        })
      );
    }
  }

  const { progress, status, freshnessTier } = journey;
  const positionKind = classifyTrainPositionProvenance(journey);
  const isStaleFrozen =
    status !== "running" ||
    freshnessTier === "stale" ||
    freshnessTier === "outdated" ||
    freshnessTier === "unknown";

  const anchorStop = findMatchingAnchorStop(
    journey.stops,
    progress.currentStationCode ?? journey.previousHalt?.stationCode ?? null,
    progress.currentSequence ?? journey.previousHalt?.sequence ?? null
  );
  const lastPassedAnchor = anchorStop ?? findLastReliableAnchorStop(journey.stops);
  const nextAnchorStop = anchorStop ? findNextValidStopAfter(journey.stops, anchorStop) : null;

  let trainPosition: ResolvedTrainMapPosition | null = null;
  let routeSplitTarget: LngLatTuple | null = null;

  if (status === "completed") {
    const destStop =
      [...journey.stops].reverse().find((s) => s.coordinates !== null) ?? null;
    if (destStop?.coordinates) {
      let destBearing: number | null = null;
      if (scheduledParts.length > 0) {
        const lastPart = createLineFeature(scheduledParts[scheduledParts.length - 1]!);
        destBearing = computeForwardBearingAlongLine(
          lastPart,
          turfLength(lastPart, { units: "kilometers" })
        );
      }
      trainPosition = {
        lng: destStop.coordinates.lng,
        lat: destStop.coordinates.lat,
        bearingDegrees: destBearing,
        sourceMode: "completed-endpoint",
        positionKind: "completed",
        isStaleFrozen: true,
        offRouteWarning: false,
        anchorStationCode: destStop.stationCode,
        anchorStationName: destStop.stationName,
      };
    }
  } else if (status === "running") {
    // 1. Provider-supplied geographic coordinates (never force-snapped onto route if off-route).
    if (progress.coordinates) {
      const exactCoord: LngLatTuple = [progress.coordinates.lng, progress.coordinates.lat];
      let offRouteWarning = false;
      let resolvedBearing = progress.bearingDegrees;

      if (hasValidTrackGeometry) {
        const check = splitMultiPartRouteAtTarget(scheduledParts, exactCoord);
        if (check.snappedDistanceKm <= MAX_TRACK_SNAP_DISTANCE_KM) {
          routeSplitTarget = check.snappedPoint;
          if (resolvedBearing === null) {
            resolvedBearing = check.snappedLineBearing;
          }
        } else {
          offRouteWarning = true;
          warnings.push(
            `Reported train coordinates are ${Math.round(check.snappedDistanceKm)} km away from scheduled track geometry (diversion or unmapped corridor).`
          );
          if (lastPassedAnchor?.coordinates) {
            routeSplitTarget = [
              lastPassedAnchor.coordinates.lng,
              lastPassedAnchor.coordinates.lat,
            ];
          }
        }
      }

      if (resolvedBearing === null && anchorStop?.coordinates && nextAnchorStop?.coordinates) {
        const b = bearing(
          point([anchorStop.coordinates.lng, anchorStop.coordinates.lat]),
          point([nextAnchorStop.coordinates.lng, nextAnchorStop.coordinates.lat])
        );
        if (Number.isFinite(b)) {
          resolvedBearing = ((Math.round(b) % 360) + 360) % 360;
        }
      }

      trainPosition = {
        lng: exactCoord[0],
        lat: exactCoord[1],
        bearingDegrees: resolvedBearing,
        sourceMode: "provider-coordinates",
        positionKind,
        isStaleFrozen,
        offRouteWarning,
        anchorStationCode: anchorStop?.stationCode ?? progress.currentStationCode,
        anchorStationName: anchorStop?.stationName ?? progress.currentStationName,
      };
    }
    // 2. Segment progress strictly bounded between two reliable station anchors on continuous track.
    else if (
      progress.currentPositionStatus === "departed" &&
      progress.segmentProgress !== null &&
      progress.segmentProgress >= 0 &&
      progress.segmentProgress <= 1 &&
      anchorStop?.coordinates &&
      nextAnchorStop?.coordinates &&
      hasValidTrackGeometry
    ) {
      const anchorCoord: LngLatTuple = [
        anchorStop.coordinates.lng,
        anchorStop.coordinates.lat,
      ];
      const nextCoord: LngLatTuple = [
        nextAnchorStop.coordinates.lng,
        nextAnchorStop.coordinates.lat,
      ];

      let interpolated: LngLatTuple | null = null;
      let segmentBearing: number | null = progress.bearingDegrees;

      for (const part of scheduledParts) {
        const partLine = createLineFeature(part);
        const snapA = nearestPointOnLine(partLine, point([anchorCoord[0], anchorCoord[1]]), {
          units: "kilometers",
        });
        const snapB = nearestPointOnLine(partLine, point([nextCoord[0], nextCoord[1]]), {
          units: "kilometers",
        });

        const distA = snapA.properties.dist ?? Infinity;
        const distB = snapB.properties.dist ?? Infinity;
        const locA = snapA.properties.location ?? 0;
        const locB = snapB.properties.location ?? 0;

        if (
          distA <= MAX_TRACK_SNAP_DISTANCE_KM &&
          distB <= MAX_TRACK_SNAP_DISTANCE_KM &&
          locB > locA
        ) {
          const segmentSlice = lineSlice(snapA, snapB, partLine);
          const segLength = turfLength(segmentSlice, { units: "kilometers" });
          if (segLength > 0.05) {
            const targetAlongDist = progress.segmentProgress * segLength;
            const alongPt = along(segmentSlice, targetAlongDist, { units: "kilometers" });
            interpolated = [
              alongPt.geometry.coordinates[0]!,
              alongPt.geometry.coordinates[1]!,
            ];
            if (segmentBearing === null) {
              segmentBearing = computeForwardBearingAlongLine(
                segmentSlice,
                targetAlongDist
              );
            }
          }
          break;
        }
      }

      if (interpolated) {
        routeSplitTarget = interpolated;
        trainPosition = {
          lng: interpolated[0],
          lat: interpolated[1],
          bearingDegrees: segmentBearing,
          sourceMode: "segment-progress",
          positionKind: isStaleFrozen ? "last-reported" : "estimated",
          isStaleFrozen,
          offRouteWarning: false,
          anchorStationCode: anchorStop.stationCode,
          anchorStationName: anchorStop.stationName,
        };
      } else {
        // Track anchors weren't contiguous on track polyline -> fall back honestly to last reported station.
        routeSplitTarget = anchorCoord;
        trainPosition = {
          lng: anchorCoord[0],
          lat: anchorCoord[1],
          bearingDegrees: progress.bearingDegrees,
          sourceMode: "last-reported-station",
          positionKind: "last-reported",
          isStaleFrozen: true,
          offRouteWarning: false,
          anchorStationCode: anchorStop.stationCode,
          anchorStationName: anchorStop.stationName,
        };
      }
    }
    // 3. Reliable at-station anchor
    else if (
      progress.currentPositionStatus === "at-station" &&
      anchorStop?.coordinates
    ) {
      const stationCoord: LngLatTuple = [
        anchorStop.coordinates.lng,
        anchorStop.coordinates.lat,
      ];
      routeSplitTarget = stationCoord;

      let anchorBearing: number | null = progress.bearingDegrees;
      if (anchorBearing === null && nextAnchorStop?.coordinates) {
        const b = bearing(
          point([stationCoord[0], stationCoord[1]]),
          point([nextAnchorStop.coordinates.lng, nextAnchorStop.coordinates.lat])
        );
        if (Number.isFinite(b)) {
          anchorBearing = ((Math.round(b) % 360) + 360) % 360;
        }
      }

      trainPosition = {
        lng: stationCoord[0],
        lat: stationCoord[1],
        bearingDegrees: anchorBearing,
        sourceMode: "at-station-anchor",
        positionKind,
        isStaleFrozen,
        offRouteWarning: false,
        anchorStationCode: anchorStop.stationCode,
        anchorStationName: anchorStop.stationName,
      };
    }
    // 4. Departed or stale with known last-reported halt coordinates, but no coordinates / track interpolation
    else if (lastPassedAnchor?.coordinates && progress.currentStationCode) {
      const lastCoord: LngLatTuple = [
        lastPassedAnchor.coordinates.lng,
        lastPassedAnchor.coordinates.lat,
      ];
      routeSplitTarget = lastCoord;
      trainPosition = {
        lng: lastCoord[0],
        lat: lastCoord[1],
        bearingDegrees: progress.bearingDegrees,
        sourceMode: "last-reported-station",
        positionKind: "last-reported",
        isStaleFrozen: true,
        offRouteWarning: false,
        anchorStationCode: lastPassedAnchor.stationCode,
        anchorStationName: lastPassedAnchor.stationName,
      };
    }
  }

  let completedList: Feature<LineString>[] = [];
  let remainingList: Feature<LineString>[] = [];

  if (hasValidTrackGeometry) {
    if (status === "completed") {
      completedList = scheduledParts.map((part, i) =>
        createLineFeature(part, { segment: "completed", partIndex: i })
      );
    } else if (status === "not-started" || status === "cancelled") {
      remainingList = scheduledParts.map((part, i) =>
        createLineFeature(part, { segment: status, partIndex: i })
      );
    } else if (routeSplitTarget) {
      const split = splitMultiPartRouteAtTarget(scheduledParts, routeSplitTarget);
      completedList = split.completed;
      remainingList = split.remaining;
    } else if (lastPassedAnchor?.coordinates) {
      const split = splitMultiPartRouteAtTarget(scheduledParts, [
        lastPassedAnchor.coordinates.lng,
        lastPassedAnchor.coordinates.lat,
      ]);
      completedList = split.completed;
      remainingList = split.remaining;
    } else {
      remainingList = scheduledParts.map((part, i) =>
        createLineFeature(part, { segment: "remaining", partIndex: i })
      );
    }
  }

  const schematicCompleted: Feature<LineString>[] = [];
  const schematicRemaining: Feature<LineString>[] = [];

  if (hasSchematicFallback) {
    for (let i = 0; i < stationPoints.length - 1; i += 1) {
      const a = stationPoints[i]!;
      const b = stationPoints[i + 1]!;
      const lineFeat = createLineFeature([a.coordinates, b.coordinates], {
        isSchematic: true,
      });

      if (
        status === "completed" ||
        ((a.stop.state === "passed" || a.stop.state === "current") &&
          (b.stop.state === "passed" || b.stop.state === "current"))
      ) {
        schematicCompleted.push(lineFeat);
      } else {
        schematicRemaining.push(lineFeat);
      }
    }
  }

  // Compute total bounds across track, diversion, station pins, and train position.
  const bboxFeatures: Feature[] = [
    ...completedList,
    ...remainingList,
    ...diversionFeatures,
    ...schematicCompleted,
    ...schematicRemaining,
    ...stationPoints.map((sp) => point([sp.coordinates[0], sp.coordinates[1]])),
  ];

  if (trainPosition) {
    bboxFeatures.push(point([trainPosition.lng, trainPosition.lat]));
  }

  let computedBounds: readonly [number, number, number, number] | null = null;
  if (bboxFeatures.length > 0) {
    const [minLng, minLat, maxLng, maxLat] = bbox(featureCollection(bboxFeatures));
    if (
      Number.isFinite(minLng) &&
      Number.isFinite(minLat) &&
      Number.isFinite(maxLng) &&
      Number.isFinite(maxLat)
    ) {
      const lngPad = Math.abs(maxLng - minLng) < 0.05 ? 0.18 : 0;
      const latPad = Math.abs(maxLat - minLat) < 0.05 ? 0.18 : 0;
      computedBounds = [
        minLng - lngPad,
        minLat - latPad,
        maxLng + lngPad,
        maxLat + latPad,
      ];
    }
  }

  return {
    completedLines: featureCollection(completedList),
    remainingLines: featureCollection(remainingList),
    diversionLines: featureCollection(diversionFeatures),
    schematicCompletedLines: featureCollection(schematicCompleted),
    schematicRemainingLines: featureCollection(schematicRemaining),
    stationPoints,
    trainPosition,
    bounds: computedBounds,
    hasValidTrackGeometry,
    hasSchematicFallback,
    hasGeometryGaps: Boolean(journey.routeGeometry?.hasGeometryGaps),
    isDivertedRoute,
    warnings,
  };
}

/**
 * Helper exported primarily for direct Turf distance validation in tests.
 */
export function computeGeoDistanceKm(a: LngLatTuple, b: LngLatTuple): number {
  return distance(point([a[0], a[1]]), point([b[0], b[1]]), { units: "kilometers" });
}
