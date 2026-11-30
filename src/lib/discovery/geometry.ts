import along from "@turf/along";
import bbox from "@turf/bbox";
import bearing from "@turf/bearing";
import distance from "@turf/distance";
import { lineString, point } from "@turf/helpers";
import turfLength from "@turf/length";
import lineSlice from "@turf/line-slice";
import nearestPointOnLine from "@turf/nearest-point-on-line";
import { computeGeometryFingerprint } from "../elevation/sampler";
import type {
  GeoCoordinate,
  JourneyStop,
  LngLatTuple,
  TrainJourneyResponse,
  ValidatedRouteGeometry,
} from "../railradar/types";
import type { RingCoord, VerifiedDistrictPolygonBoundary } from "./categories";
import {
  DISCOVERY_DEFAULT_RADIUS_METERS,
  DISCOVERY_DEFAULT_SECTION_LENGTH_KM,
  DISCOVERY_MAX_RADIUS_METERS,
  DISCOVERY_MAX_SECTION_LENGTH_KM,
  type DiscoveryAlignmentConfidence,
  type DiscoveryCorridorSection,
  type DiscoveryJourneyRelativeStatus,
  type DiscoveryRouteRelation,
  type JourneyDiscoveryResponse,
} from "./types";

const MAX_RAILWAY_CANDIDATE_ELIGIBILITY_KM = 0.14; // 140m candidate filter
const VERIFIED_TRACK_ALIGNMENT_MEAN_OFFSET_KM = 0.065; // 65m lateral alignment tolerance
const VERIFIED_TRACK_ALIGNMENT_MAX_ANGLE_DEG = 30;
const ALONG_ROUTE_WATER_THRESHOLD_KM = 0.28;
const MAX_OVERPASS_VERTICES_PER_SECTION = 42;
const EARTH_METERS_PER_DEG_LAT = 111_320;

export interface OrderedTrackSegment {
  readonly index: number;
  readonly coords: readonly LngLatTuple[];
  readonly startKm: number;
  readonly endKm: number;
  readonly lengthKm: number;
  readonly feature: ReturnType<typeof lineString>;
}

/**
 * Selects active validated track geometry without treating synthetic schematic fallback
 * polylines as real railway track alignment.
 */
export function resolveValidatedTrackGeometryForDiscovery(
  journey: TrainJourneyResponse,
  options?: { readonly allowDemo?: boolean }
): ValidatedRouteGeometry | null {
  const rg = journey.routeGeometry;
  if (!rg || rg.hasSchematicFallback || !rg.hasValidTrackGeometry) {
    return null;
  }

  const candidate = rg.scheduledRoute;
  if (!candidate) {
    return null;
  }

  if (
    candidate.source === "schematic-fallback" ||
    candidate.source === "none" ||
    candidate.scope === "schematic" ||
    candidate.scope === "none" ||
    !candidate.trainNumberMatches
  ) {
    return null;
  }

  if (candidate.source === "demo" && options?.allowDemo === false) {
    return null;
  }

  return candidate;
}

export function computeDiscoveryGeometryFingerprint(
  geometry: ValidatedRouteGeometry
): string {
  return computeGeometryFingerprint(geometry, "OSM-OVERPASS", 1.0, "discovery-v2");
}

/**
 * Extracts ordered segments from `LineString` or `MultiLineString` preserving gaps
 * between disconnected segments without inventing synthetic bridge lines.
 */
export function extractOrderedTrackSegments(
  geometry: ValidatedRouteGeometry
): readonly OrderedTrackSegment[] {
  const rawSegments: readonly (readonly LngLatTuple[])[] =
    geometry.type === "LineString"
      ? [geometry.coordinates as readonly LngLatTuple[]]
      : (geometry.coordinates as readonly (readonly LngLatTuple[])[]);

  const segments: OrderedTrackSegment[] = [];
  let cumulativeKm = 0;

  for (let i = 0; i < rawSegments.length; i += 1) {
    const seg = rawSegments[i];
    if (!seg || seg.length < 2) {
      continue;
    }
    const feature = lineString(seg.map((pt) => [pt[0], pt[1]]));
    const lengthKm = turfLength(feature, { units: "kilometers" });
    if (!Number.isFinite(lengthKm) || lengthKm <= 0) {
      continue;
    }

    segments.push({
      index: i,
      coords: seg,
      startKm: cumulativeKm,
      endKm: cumulativeKm + lengthKm,
      lengthKm,
      feature,
    });
    cumulativeKm += lengthKm;
  }

  return segments;
}

function perpendicularDistanceKm(
  target: LngLatTuple,
  segStart: LngLatTuple,
  segEnd: LngLatTuple
): number {
  const line = lineString([
    [segStart[0], segStart[1]],
    [segEnd[0], segEnd[1]],
  ]);
  const snapped = nearestPointOnLine(line, point([target[0], target[1]]), {
    units: "kilometers",
  });
  const distKm = snapped.properties.dist;
  return typeof distKm === "number" && Number.isFinite(distKm) ? distKm : 0;
}

/**
 * Ramer-Douglas-Peucker simplification operating strictly on query polylines,
 * returning both simplified vertices and effective lateral approximation tolerance.
 */
export function simplifyPolylineDouglasPeucker(
  coords: readonly LngLatTuple[],
  toleranceKm: number,
  maxPoints = MAX_OVERPASS_VERTICES_PER_SECTION
): { readonly points: readonly LngLatTuple[]; readonly effectiveToleranceKm: number } {
  if (coords.length <= 2 || toleranceKm <= 0) {
    return { points: coords, effectiveToleranceKm: 0 };
  }

  const rdp = (slice: readonly LngLatTuple[], tol: number): LngLatTuple[] => {
    if (slice.length <= 2) {
      return [...slice];
    }
    let maxDist = 0;
    let splitIdx = 0;
    const first = slice[0]!;
    const last = slice[slice.length - 1]!;

    for (let i = 1; i < slice.length - 1; i += 1) {
      const d = perpendicularDistanceKm(slice[i]!, first, last);
      if (d > maxDist) {
        maxDist = d;
        splitIdx = i;
      }
    }

    if (maxDist > tol && splitIdx > 0) {
      const left = rdp(slice.slice(0, splitIdx + 1), tol);
      const right = rdp(slice.slice(splitIdx), tol);
      return [...left.slice(0, -1), ...right];
    }

    return [first, last];
  };

  let tol = toleranceKm;
  let simplified = rdp(coords, tol);
  let guard = 0;
  while (simplified.length > maxPoints && guard < 8) {
    tol *= 1.5;
    simplified = rdp(coords, tol);
    guard += 1;
  }

  return {
    points: simplified,
    effectiveToleranceKm: Math.round(tol * 1000) / 1000,
  };
}

export function convertGeoJsonPolylineToOverpassLatLng(
  coords: readonly LngLatTuple[]
): readonly (readonly [number, number])[] {
  return coords.map(([lng, lat]) => [
    Math.round(lat * 1_000_000) / 1_000_000,
    Math.round(lng * 1_000_000) / 1_000_000,
  ]);
}

/**
 * Computes tight category-padded Overpass `(south, west, north, east)` box strictly
 * from section coordinates (never global unvalidated geometry).
 */
export function buildPaddedSectionBbox(
  rawBox: readonly [number, number, number, number],
  paddingMeters: number
): readonly [number, number, number, number] {
  const [minLng, minLat, maxLng, maxLat] = rawBox;
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const latPadDeg = paddingMeters / EARTH_METERS_PER_DEG_LAT;
  const cosLat = Math.max(0.2, Math.cos(midLatRad));
  const lngPadDeg = paddingMeters / (EARTH_METERS_PER_DEG_LAT * cosLat);

  const south = Math.max(-89.9, Math.round((minLat - latPadDeg) * 1_000_000) / 1_000_000);
  const west = Math.max(-179.9, Math.round((minLng - lngPadDeg) * 1_000_000) / 1_000_000);
  const north = Math.min(89.9, Math.round((maxLat + latPadDeg) * 1_000_000) / 1_000_000);
  const east = Math.min(179.9, Math.round((maxLng + lngPadDeg) * 1_000_000) / 1_000_000);
  return [south, west, north, east];
}

export function measureOverpassBboxKm(
  bboxSwne: readonly [number, number, number, number]
): { readonly widthKm: number; readonly heightKm: number; readonly areaKm2: number } {
  const [south, west, north, east] = bboxSwne;
  const midLat = (south + north) / 2;
  const midLng = (west + east) / 2;
  const heightKm = distance(point([midLng, south]), point([midLng, north]), {
    units: "kilometers",
  });
  const widthKm = distance(point([west, midLat]), point([east, midLat]), {
    units: "kilometers",
  });
  return {
    widthKm: Math.round(widthKm * 10) / 10,
    heightKm: Math.round(heightKm * 10) / 10,
    areaKm2: Math.round(widthKm * heightKm * 10) / 10,
  };
}

function buildSectionLabel(
  startKm: number,
  endKm: number,
  segmentCoords: readonly LngLatTuple[],
  stops: readonly JourneyStop[],
  priorityTag?: "near-train" | "next-halt" | "destination" | null
): string {
  const firstPt = segmentCoords[0];
  const lastPt = segmentCoords[segmentCoords.length - 1];
  const matchNearestStopCode = (pt: LngLatTuple | undefined): string | null => {
    if (!pt) return null;
    let bestCode: string | null = null;
    let bestKm = 35;
    for (const stop of stops) {
      if (!stop.coordinates) continue;
      const d = distance(
        point([pt[0], pt[1]]),
        point([stop.coordinates.lng, stop.coordinates.lat]),
        { units: "kilometers" }
      );
      if (d < bestKm) {
        bestKm = d;
        bestCode = stop.stationCode;
      }
    }
    return bestCode;
  };

  const fromCode = matchNearestStopCode(firstPt);
  const toCode = matchNearestStopCode(lastPt);
  const kmSpan = `${Math.round(startKm)}–${Math.round(endKm)} km`;
  const tagPrefix =
    priorityTag === "near-train"
      ? "Near train · "
      : priorityTag === "next-halt"
        ? "Next halt · "
        : priorityTag === "destination"
          ? "Destination · "
          : "";

  if (fromCode && toCode && fromCode !== toCode) {
    return `${tagPrefix}${fromCode} → ${toCode} (${kmSpan})`;
  }
  return `${tagPrefix}Section ${kmSpan}`;
}

/**
 * Partitions validated route geometry into bounded 5–20 km corridor sections
 * while preserving original full-resolution section coordinates and MultiLineString gaps.
 */
export function buildCorridorQuerySections(
  segments: readonly OrderedTrackSegment[],
  stops: readonly JourneyStop[],
  options?: {
    readonly sectionLengthKm?: number;
    readonly baseRadiusMeters?: number;
  }
): readonly DiscoveryCorridorSection[] {
  const targetSectionKm = Math.min(
    DISCOVERY_MAX_SECTION_LENGTH_KM,
    Math.max(3, options?.sectionLengthKm ?? DISCOVERY_DEFAULT_SECTION_LENGTH_KM)
  );
  const requestedRadius = Math.min(
    DISCOVERY_MAX_RADIUS_METERS,
    Math.max(500, options?.baseRadiusMeters ?? DISCOVERY_DEFAULT_RADIUS_METERS)
  );

  const sections: DiscoveryCorridorSection[] = [];

  for (const seg of segments) {
    const sliceCount = Math.max(1, Math.ceil(seg.lengthKm / targetSectionKm));
    const perSliceKm = seg.lengthKm / sliceCount;

    for (let s = 0; s < sliceCount; s += 1) {
      const localStartKm = s * perSliceKm;
      const localEndKm = s === sliceCount - 1 ? seg.lengthKm : (s + 1) * perSliceKm;

      let sliceCoords: readonly LngLatTuple[];
      if (sliceCount === 1) {
        sliceCoords = seg.coords;
      } else {
        const startFeature = along(seg.feature, localStartKm, { units: "kilometers" });
        const endFeature = along(seg.feature, localEndKm, { units: "kilometers" });
        const sliced = lineSlice(startFeature, endFeature, seg.feature);
        sliceCoords = sliced.geometry.coordinates.map(
          (c) => [c[0]!, c[1]!] as LngLatTuple
        );
      }

      if (sliceCoords.length < 2) {
        continue;
      }

      const simplificationTolKm = sliceCoords.length > 25 ? 0.35 : 0.15;
      const { points: simplified, effectiveToleranceKm } = simplifyPolylineDouglasPeucker(
        sliceCoords,
        simplificationTolKm,
        MAX_OVERPASS_VERTICES_PER_SECTION
      );

      const errorPaddingMeters = Math.ceil(effectiveToleranceKm * 1000);
      const effectiveSearchRadiusMeters = Math.min(
        DISCOVERY_MAX_RADIUS_METERS + 1_000,
        requestedRadius + errorPaddingMeters
      );

      // Derive tight bounds from full-detail polyline, including simplification error padding.
      const rawLine = lineString(sliceCoords.map((c) => [c[0], c[1]]));
      const rawBox = bbox(rawLine) as [number, number, number, number];
      const overpassPaddedBbox = buildPaddedSectionBbox(
        rawBox,
        Math.min(DISCOVERY_MAX_RADIUS_METERS, Math.max(requestedRadius, effectiveSearchRadiusMeters))
      );

      const sectionStartKm = seg.startKm + localStartKm;
      const sectionEndKm = seg.startKm + localEndKm;
      const roundedStartKm = Math.round(sectionStartKm * 10) / 10;
      const roundedEndKm = Math.round(sectionEndKm * 10) / 10;
      const roundedLengthKm = Math.max(
        0.1,
        Math.round((roundedEndKm - roundedStartKm) * 10) / 10
      );

      sections.push({
        index: sections.length,
        label: buildSectionLabel(roundedStartKm, roundedEndKm, sliceCoords, stops),
        startKm: roundedStartKm,
        endKm: roundedEndKm,
        lengthKm: roundedLengthKm,
        segmentIndex: seg.index,
        priorityTag: null,
        rawPointCount: sliceCoords.length,
        simplifiedPointCount: simplified.length,
        simplificationToleranceKm: effectiveToleranceKm,
        baseSearchRadiusMeters: requestedRadius,
        effectiveSearchRadiusMeters,
        sectionCoords: sliceCoords,
        sampledPolyline: simplified,
        overpassPolyline: convertGeoJsonPolylineToOverpassLatLng(simplified),
        bbox: rawBox,
        overpassPaddedBbox,
      });
    }
  }

  return sections;
}

function matchCoordToSectionIndex(
  coords: GeoCoordinate,
  segments: readonly OrderedTrackSegment[],
  sections: readonly DiscoveryCorridorSection[],
  stops: readonly JourneyStop[]
): number | null {
  const assoc = associatePointWithRoute(coords, segments, stops);
  if (!assoc || assoc.distanceFromRouteKm > 15) {
    return null;
  }

  let bestIdx: number | null = null;
  let bestDelta = Infinity;

  for (const sec of sections) {
    if (sec.segmentIndex !== assoc.segmentIndex) {
      continue;
    }
    const midKm = (sec.startKm + sec.endKm) / 2;
    const inSpan =
      assoc.nearestChainageKm >= sec.startKm - 0.5 &&
      assoc.nearestChainageKm <= sec.endKm + 0.5;
    const delta = Math.abs(assoc.nearestChainageKm - midKm);
    if (inSpan && delta < bestDelta) {
      bestDelta = delta;
      bestIdx = sec.index;
    }
  }

  return bestIdx;
}

/**
 * Annotates passenger-relevant anchors (`Near train`, `Next halt`, `Destination`) and chooses
 * default active section strictly in priority order:
 * 1) Near reliable reported/active train position
 * 2) Near next scheduled halt
 * 3) Near destination
 * 4) Manual or fallback first corridor section
 */
export function prioritizeAndSelectDefaultSection(
  journey: TrainJourneyResponse,
  segments: readonly OrderedTrackSegment[],
  sections: readonly DiscoveryCorridorSection[]
): {
  readonly defaultIndex: number;
  readonly annotatedSections: readonly DiscoveryCorridorSection[];
} {
  if (sections.length === 0) {
    return { defaultIndex: 0, annotatedSections: [] };
  }

  const isStaticNonCompleted =
    Boolean(journey.isStaticContextOnly) && journey.status !== "completed";

  const telemetryReliable = resolveDiscoveryTelemetryBasis(journey) === "reliable";

  const trainCoord: GeoCoordinate | null =
    telemetryReliable && !isStaticNonCompleted
      ? journey.progress.coordinates ??
        journey.stops.find(
          (s) => s.stationCode === journey.progress.currentStationCode && s.coordinates
        )?.coordinates ??
        journey.stops.find((s) => s.state === "current" && s.coordinates)?.coordinates ??
        null
      : null;

  const nextHaltStop = isStaticNonCompleted
    ? undefined
    : (journey.nextHalt
        ? journey.stops.find(
            (s) => s.sequence === journey.nextHalt?.sequence && s.coordinates
          )
        : undefined) ??
      journey.stops.find((s) => s.state === "upcoming" && s.isHalt && s.coordinates) ??
      journey.stops.find((s) => s.state === "upcoming" && s.coordinates);

  const destinationStop = isStaticNonCompleted
    ? undefined
    : [...journey.stops]
        .reverse()
        .find(
          (s) =>
            (s.isDestination || s.stationCode === journey.destination.code) &&
            s.coordinates
        ) ?? [...journey.stops].reverse().find((s) => s.coordinates);

  const nearTrainIdx = trainCoord
    ? matchCoordToSectionIndex(trainCoord, segments, sections, journey.stops)
    : null;
  const nextHaltIdx = nextHaltStop?.coordinates
    ? matchCoordToSectionIndex(nextHaltStop.coordinates, segments, sections, journey.stops)
    : null;
  const destIdx = destinationStop?.coordinates
    ? matchCoordToSectionIndex(destinationStop.coordinates, segments, sections, journey.stops)
    : null;

  const annotatedSections = sections.map((sec) => {
    const tag: DiscoveryCorridorSection["priorityTag"] =
      sec.index === nearTrainIdx
        ? "near-train"
        : sec.index === nextHaltIdx
          ? "next-halt"
          : sec.index === destIdx
            ? "destination"
            : null;
    if (!tag) {
      return sec;
    }
    return {
      ...sec,
      priorityTag: tag,
      label: buildSectionLabel(sec.startKm, sec.endKm, sec.sectionCoords, journey.stops, tag),
    };
  });

  const defaultIndex =
    nearTrainIdx ?? nextHaltIdx ?? destIdx ?? 0;

  return { defaultIndex, annotatedSections };
}

export function selectDefaultActiveSectionIndex(
  journey: TrainJourneyResponse,
  segments: readonly OrderedTrackSegment[],
  sections: readonly DiscoveryCorridorSection[]
): number {
  return prioritizeAndSelectDefaultSection(journey, segments, sections).defaultIndex;
}

function segmentsIntersect2D(
  a1: LngLatTuple,
  a2: LngLatTuple,
  b1: LngLatTuple,
  b2: LngLatTuple
): boolean {
  const ccw = (p1: LngLatTuple, p2: LngLatTuple, p3: LngLatTuple): number =>
    (p3[1] - p1[1]) * (p2[0] - p1[0]) - (p2[1] - p1[1]) * (p3[0] - p1[0]);

  const d1 = ccw(a1, a2, b1);
  const d2 = ccw(a1, a2, b2);
  const d3 = ccw(b1, b2, a1);
  const d4 = ccw(b1, b2, a2);

  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  ) {
    return true;
  }

  const onSegment = (p: LngLatTuple, q: LngLatTuple, r: LngLatTuple): boolean =>
    q[0] <= Math.max(p[0], r[0]) + 1e-7 &&
    q[0] >= Math.min(p[0], r[0]) - 1e-7 &&
    q[1] <= Math.max(p[1], r[1]) + 1e-7 &&
    q[1] >= Math.min(p[1], r[1]) - 1e-7;

  if (Math.abs(d1) < 1e-10 && onSegment(a1, b1, a2)) return true;
  if (Math.abs(d2) < 1e-10 && onSegment(a1, b2, a2)) return true;
  if (Math.abs(d3) < 1e-10 && onSegment(b1, a1, b2)) return true;
  if (Math.abs(d4) < 1e-10 && onSegment(b1, a2, b2)) return true;

  return false;
}

export function doesPolylineIntersectCoords(
  wayCoords: readonly LngLatTuple[] | undefined,
  trackCoordSlices: readonly (readonly LngLatTuple[])[]
): boolean {
  if (!wayCoords || wayCoords.length < 2) {
    return false;
  }

  for (const trackCoords of trackCoordSlices) {
    for (let i = 0; i < trackCoords.length - 1; i += 1) {
      const t1 = trackCoords[i]!;
      const t2 = trackCoords[i + 1]!;
      const tMinX = Math.min(t1[0], t2[0]);
      const tMaxX = Math.max(t1[0], t2[0]);
      const tMinY = Math.min(t1[1], t2[1]);
      const tMaxY = Math.max(t1[1], t2[1]);

      for (let j = 0; j < wayCoords.length - 1; j += 1) {
        const w1 = wayCoords[j]!;
        const w2 = wayCoords[j + 1]!;
        if (
          Math.max(w1[0], w2[0]) < tMinX ||
          Math.min(w1[0], w2[0]) > tMaxX ||
          Math.max(w1[1], w2[1]) < tMinY ||
          Math.min(w1[1], w2[1]) > tMaxY
        ) {
          continue;
        }
        if (segmentsIntersect2D(t1, t2, w1, w2)) {
          return true;
        }
      }
    }
  }

  return false;
}

export function doesPolylineIntersectTrack(
  wayCoords: readonly LngLatTuple[] | undefined,
  segments: readonly OrderedTrackSegment[]
): boolean {
  return doesPolylineIntersectCoords(
    wayCoords,
    segments.map((s) => s.coords)
  );
}

/**
 * Standard ray-casting point-in-polygon check.
 */
export function isPointInsidePolygonRing(
  pt: GeoCoordinate,
  ring: readonly RingCoord[]
): boolean {
  if (ring.length < 4) {
    return false;
  }
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];

    const intersects =
      yi > pt.lat !== yj > pt.lat &&
      pt.lng < ((xj - xi) * (pt.lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Resolves Indian `admin_level=5` district containment strictly considering both
 * outer rings and excluded inner holes (`role=inner`), never claiming enclave holes.
 */
export function resolveVerifiedDistrictName(
  pt: GeoCoordinate,
  boundaries: readonly VerifiedDistrictPolygonBoundary[]
): string | null {
  for (const boundary of boundaries) {
    const inOuter = boundary.outerRings.some((ring) => isPointInsidePolygonRing(pt, ring));
    if (!inOuter) {
      continue;
    }
    const inInnerHole = boundary.innerRings.some((hole) =>
      isPointInsidePolygonRing(pt, hole)
    );
    if (!inInnerHole) {
      return boundary.name;
    }
  }
  return null;
}

export interface PointRouteAssociation {
  readonly distanceFromRouteKm: number;
  readonly nearestChainageKm: number;
  readonly segmentIndex: number;
  readonly snappedCoord: LngLatTuple;
  readonly nearestStationCode: string | null;
  readonly nearestStationName: string | null;
  readonly isOutOfSection: boolean;
}

function matchNearestStationStop(
  target: ReturnType<typeof point>,
  stops: readonly JourneyStop[]
): { readonly stationCode: string | null; readonly stationName: string | null } {
  let nearestStationCode: string | null = null;
  let nearestStationName: string | null = null;
  let bestStationDistKm = Infinity;

  for (const stop of stops) {
    if (!stop.coordinates) continue;
    const dKm = distance(
      target,
      point([stop.coordinates.lng, stop.coordinates.lat]),
      { units: "kilometers" }
    );
    if (Number.isFinite(dKm) && dKm < bestStationDistKm) {
      bestStationDistKm = dKm;
      nearestStationCode = stop.stationCode;
      nearestStationName = stop.stationName;
    }
  }

  return { stationCode: nearestStationCode, stationName: nearestStationName };
}

/**
 * Associates a feature or polyline strictly against a bounded corridor section when provided
 * (handling long crossing ways & overlapping sections safely by anchoring onto the portion
 * closest to `section`), or across ordered track segments otherwise.
 */
export function associateFeatureWithCorridor(params: {
  readonly anchorCoords: GeoCoordinate;
  readonly wayCoords?: readonly LngLatTuple[];
  readonly segments: readonly OrderedTrackSegment[];
  readonly stops: readonly JourneyStop[];
  readonly activeSection?: DiscoveryCorridorSection;
  readonly maxCategoryDistanceKm: number;
}): PointRouteAssociation | null {
  if (params.activeSection) {
    const sec = params.activeSection;
    const secFeature = lineString(sec.sectionCoords.map((pt) => [pt[0], pt[1]]));

    // For multi-point ways (e.g. a 50km river crossing this section), find the portion of
    // the way closest to the inspected section rather than using a far-off way centroid.
    const candidatePoints: GeoCoordinate[] = [params.anchorCoords];
    if (params.wayCoords && params.wayCoords.length >= 2) {
      for (const [lng, lat] of params.wayCoords) {
        candidatePoints.push({ lng, lat });
      }
    }

    let bestDistKm = Infinity;
    let bestLocKm = 0;
    let bestSnappedCoord: LngLatTuple = [params.anchorCoords.lng, params.anchorCoords.lat];

    for (const pt of candidatePoints) {
      const snapped = nearestPointOnLine(secFeature, point([pt.lng, pt.lat]), {
        units: "kilometers",
      });
      const distKm = snapped.properties.dist;
      const locKm = snapped.properties.location;
      if (
        typeof distKm === "number" &&
        Number.isFinite(distKm) &&
        distKm < bestDistKm
      ) {
        bestDistKm = distKm;
        bestLocKm = typeof locKm === "number" && Number.isFinite(locKm) ? locKm : 0;
        const g = snapped.geometry.coordinates;
        bestSnappedCoord = [g[0]!, g[1]!];
      }
    }

    if (!Number.isFinite(bestDistKm)) {
      return null;
    }

    const rawSecLengthKm = turfLength(secFeature, { units: "kilometers" });
    const boundedLocKm = Math.min(rawSecLengthKm, Math.max(0, bestLocKm));
    const uncappedChainageKm = Math.round((sec.startKm + boundedLocKm) * 10) / 10;
    // Section endpoints and uncapped chainage are quantized to 0.1 km; only allow +/- 0.1 km floating/rounding tolerance.
    const BOUNDARY_ROUNDING_TOLERANCE_KM = 0.1;
    const exceedsBoundaryRoundingTolerance =
      uncappedChainageKm < sec.startKm - BOUNDARY_ROUNDING_TOLERANCE_KM ||
      uncappedChainageKm > sec.endKm + BOUNDARY_ROUNDING_TOLERANCE_KM;
    const nearestChainageKm = exceedsBoundaryRoundingTolerance
      ? uncappedChainageKm
      : Math.max(sec.startKm, Math.min(sec.endKm, uncappedChainageKm));

    // Out-of-section guard: +/- 0.1 km tolerance accommodates 1-decimal quantization only;
    // any feature beyond 0.1 km outside section boundaries or distance limits is rejected cleanly.
    const isOutOfSection =
      bestDistKm > params.maxCategoryDistanceKm || exceedsBoundaryRoundingTolerance;
    const stationMatch = matchNearestStationStop(
      point([bestSnappedCoord[0], bestSnappedCoord[1]]),
      params.stops
    );

    return {
      distanceFromRouteKm: Math.round(bestDistKm * 100) / 100,
      nearestChainageKm,
      segmentIndex: sec.segmentIndex,
      snappedCoord: bestSnappedCoord,
      nearestStationCode: stationMatch.stationCode,
      nearestStationName: stationMatch.stationName,
      isOutOfSection,
    };
  }

  return associatePointWithRoute(params.anchorCoords, params.segments, params.stops);
}

export function associatePointWithRoute(
  coords: GeoCoordinate,
  segments: readonly OrderedTrackSegment[],
  stops: readonly JourneyStop[]
): PointRouteAssociation | null {
  if (segments.length === 0) {
    return null;
  }

  const target = point([coords.lng, coords.lat]);
  let bestDistKm = Infinity;
  let bestChainageKm = 0;
  let bestSegIdx = 0;
  let bestSnappedCoord: LngLatTuple = [coords.lng, coords.lat];

  for (const seg of segments) {
    const snapped = nearestPointOnLine(seg.feature, target, { units: "kilometers" });
    const distKm = snapped.properties.dist;
    const locKm = snapped.properties.location;
    if (
      typeof distKm === "number" &&
      Number.isFinite(distKm) &&
      distKm < bestDistKm
    ) {
      bestDistKm = distKm;
      bestSegIdx = seg.index;
      bestChainageKm =
        seg.startKm + (typeof locKm === "number" && Number.isFinite(locKm) ? locKm : 0);
      const g = snapped.geometry.coordinates;
      bestSnappedCoord = [g[0]!, g[1]!];
    }
  }

  if (!Number.isFinite(bestDistKm)) {
    return null;
  }

  const stationMatch = matchNearestStationStop(target, stops);

  return {
    distanceFromRouteKm: Math.round(bestDistKm * 100) / 100,
    nearestChainageKm: Math.round(bestChainageKm * 10) / 10,
    segmentIndex: bestSegIdx,
    snappedCoord: bestSnappedCoord,
    nearestStationCode: stationMatch.stationCode,
    nearestStationName: stationMatch.stationName,
    isOutOfSection: false,
  };
}

function normalizeAxialAngleDiffDeg(bearingA: number, bearingB: number): number {
  const raw = Math.abs(bearingA - bearingB) % 180;
  return raw > 90 ? 180 - raw : raw;
}

/**
 * Evaluates longitudinal overlap, lateral track separation, and axial heading alignment
 * for railway bridges/tunnels against the inspected railway track geometry so parallel
 * tracks, grade-separated perpendicular overpasses, or point-only nodes are never overstated
 * as confirmed track traversal.
 */
function evaluateRailwayStructureAlignment(
  wayCoords: readonly LngLatTuple[] | undefined,
  trackCoords: readonly LngLatTuple[]
): {
  readonly verifiedAlignment: boolean;
  readonly meanOffsetKm: number | null;
  readonly angleDeltaDeg: number | null;
} {
  if (!wayCoords || wayCoords.length < 2 || trackCoords.length < 2) {
    return { verifiedAlignment: false, meanOffsetKm: null, angleDeltaDeg: null };
  }

  const trackFeature = lineString(trackCoords.map((p) => [p[0], p[1]]));
  const startPt = wayCoords[0]!;
  const endPt = wayCoords[wayCoords.length - 1]!;
  const midPt = wayCoords[Math.floor(wayCoords.length / 2)]!;

  const snapStart = nearestPointOnLine(trackFeature, point([startPt[0], startPt[1]]), {
    units: "kilometers",
  });
  const snapMid = nearestPointOnLine(trackFeature, point([midPt[0], midPt[1]]), {
    units: "kilometers",
  });
  const snapEnd = nearestPointOnLine(trackFeature, point([endPt[0], endPt[1]]), {
    units: "kilometers",
  });

  const dStart = snapStart.properties.dist ?? Infinity;
  const dMid = snapMid.properties.dist ?? Infinity;
  const dEnd = snapEnd.properties.dist ?? Infinity;
  const meanOffsetKm = (dStart + dMid + dEnd) / 3;

  // Must track close to alignment along its endpoints & midpoint, not just cross at one point
  if (!Number.isFinite(meanOffsetKm) || meanOffsetKm > VERIFIED_TRACK_ALIGNMENT_MEAN_OFFSET_KM) {
    return { verifiedAlignment: false, meanOffsetKm, angleDeltaDeg: null };
  }

  const wayLengthKm = distance(point([startPt[0], startPt[1]]), point([endPt[0], endPt[1]]), {
    units: "kilometers",
  });
  if (wayLengthKm < 0.015) {
    // Micro-fragment too short for directional certainty
    return { verifiedAlignment: false, meanOffsetKm, angleDeltaDeg: null };
  }

  const trackIdx =
    typeof snapMid.properties.index === "number"
      ? Math.max(0, Math.min(trackCoords.length - 2, snapMid.properties.index))
      : 0;
  const tA = trackCoords[trackIdx]!;
  const tB = trackCoords[trackIdx + 1]!;

  const structureBearing = bearing(point([startPt[0], startPt[1]]), point([endPt[0], endPt[1]]));
  const trackBearing = bearing(point([tA[0], tA[1]]), point([tB[0], tB[1]]));
  const angleDeltaDeg = normalizeAxialAngleDiffDeg(structureBearing, trackBearing);

  const verifiedAlignment = angleDeltaDeg <= VERIFIED_TRACK_ALIGNMENT_MAX_ANGLE_DEG;
  return { verifiedAlignment, meanOffsetKm, angleDeltaDeg };
}

export function classifyRouteRelation(params: {
  readonly distanceFromRouteKm: number;
  readonly maxCategoryDistanceKm: number;
  readonly wayCoords?: readonly LngLatTuple[];
  readonly segments: readonly OrderedTrackSegment[];
  readonly activeSection?: DiscoveryCorridorSection;
  readonly requiresTrackAlignment: boolean;
}): {
  readonly relation: DiscoveryRouteRelation;
  readonly alignmentConfidence: DiscoveryAlignmentConfidence;
  readonly isAlignmentVerified: boolean;
  readonly shouldRejectDistance: boolean;
  readonly shouldRejectRailCandidate: boolean;
} {
  const trackSlices = params.activeSection
    ? [params.activeSection.sectionCoords]
    : params.segments.map((s) => s.coords);

  const intersects = doesPolylineIntersectCoords(params.wayCoords, trackSlices);

  if (params.requiresTrackAlignment) {
    // Stage 1: Distance <= 140m (unless way directly crosses) is candidate eligibility ONLY
    const withinCandidateBand =
      intersects || params.distanceFromRouteKm <= MAX_RAILWAY_CANDIDATE_ELIGIBILITY_KM;
    if (!withinCandidateBand) {
      return {
        relation: "near-corridor",
        alignmentConfidence: "none",
        isAlignmentVerified: false,
        shouldRejectDistance: true,
        shouldRejectRailCandidate: true,
      };
    }

    // Stage 2: Longitudinal overlap, bearing alignment, and <=65m mean separation check
    const nearestSlice = trackSlices[0] ?? [];
    const evalResult = evaluateRailwayStructureAlignment(params.wayCoords, nearestSlice);

    if (evalResult.verifiedAlignment) {
      return {
        relation: "along-route",
        alignmentConfidence: "verified-alignment",
        isAlignmentVerified: true,
        shouldRejectDistance: false,
        shouldRejectRailCandidate: false,
      };
    }

    // Parallel siding, grade-separated crossing flyover, or point-only node stays nearby uncertain
    return {
      relation: "near-corridor",
      alignmentConfidence: "nearby-uncertain",
      isAlignmentVerified: false,
      shouldRejectDistance: false,
      shouldRejectRailCandidate: false,
    };
  }

  // Waterbodies, peaks, landmarks, and settlements: category-specific threshold check
  if (params.distanceFromRouteKm > params.maxCategoryDistanceKm && !intersects) {
    return {
      relation: "near-corridor",
      alignmentConfidence: "none",
      isAlignmentVerified: false,
      shouldRejectDistance: true,
      shouldRejectRailCandidate: false,
    };
  }

  if (intersects) {
    // For water features, crossing the mapped line is geometric intersection ONLY
    // (never claims a physical bridge or tunnel).
    return {
      relation: "crosses-route",
      alignmentConfidence: "crossing-line",
      isAlignmentVerified: false,
      shouldRejectDistance: false,
      shouldRejectRailCandidate: false,
    };
  }

  if (params.distanceFromRouteKm <= ALONG_ROUTE_WATER_THRESHOLD_KM) {
    return {
      relation: "along-route",
      alignmentConfidence: "none",
      isAlignmentVerified: false,
      shouldRejectDistance: false,
      shouldRejectRailCandidate: false,
    };
  }

  return {
    relation: "near-corridor",
    alignmentConfidence: "none",
    isAlignmentVerified: false,
    shouldRejectDistance: false,
    shouldRejectRailCandidate: false,
  };
}

export function resolveDiscoveryTelemetryBasis(
  journey: TrainJourneyResponse
): "reliable" | "stale-or-uncertain" | "unavailable" {
  if (journey.status === "cancelled" || journey.isStaticContextOnly) {
    return "unavailable";
  }
  if (journey.status === "not-started" || journey.status === "completed") {
    return "reliable";
  }
  if (
    journey.freshnessTier === "stale" ||
    journey.freshnessTier === "outdated" ||
    journey.freshnessTier === "unknown"
  ) {
    return "stale-or-uncertain";
  }
  if (
    !journey.progress.coordinates &&
    journey.progress.distanceCoveredKm === null &&
    !journey.progress.currentStationCode
  ) {
    return "unavailable";
  }
  return "reliable";
}

export function resolveCurrentJourneyChainageKm(
  journey: TrainJourneyResponse,
  segments: readonly OrderedTrackSegment[]
): number | null {
  const basis = resolveDiscoveryTelemetryBasis(journey);
  if (basis !== "reliable") {
    return null;
  }

  if (journey.status === "not-started") {
    return 0;
  }
  if (journey.status === "completed") {
    const lastSeg = segments[segments.length - 1];
    return lastSeg ? lastSeg.endKm : null;
  }

  if (journey.progress.coordinates) {
    const assoc = associatePointWithRoute(
      journey.progress.coordinates,
      segments,
      journey.stops
    );
    if (assoc && assoc.distanceFromRouteKm <= 15) {
      return assoc.nearestChainageKm;
    }
  }

  const anchorStop =
    journey.stops.find((s) => s.state === "current" && s.coordinates) ??
    [...journey.stops].reverse().find((s) => s.state === "passed" && s.coordinates);

  if (anchorStop?.coordinates) {
    const assoc = associatePointWithRoute(anchorStop.coordinates, segments, journey.stops);
    return assoc ? assoc.nearestChainageKm : null;
  }

  return null;
}

export function classifyFeatureJourneyStatus(
  featureChainageKm: number,
  trainChainageKm: number | null
): DiscoveryJourneyRelativeStatus {
  if (trainChainageKm === null || !Number.isFinite(trainChainageKm)) {
    return "unknown";
  }
  const delta = featureChainageKm - trainChainageKm;
  if (Math.abs(delta) <= 4) {
    return "near-train";
  }
  return delta > 0 ? "ahead" : "passed";
}

/**
 * Recomputes train-relative statuses (`ahead`, `passed`, `near-train`, `unknown`) and
 * section annotations dynamically from cached OSM feature records whenever the train
 * refreshes or telemetry degrades, without firing any Overpass request.
 * Returns `null` if train identity, departure date, demo/real isolation, or route geometry
 * revision is incompatible with the cached discovery payload.
 */
export function reapplyDiscoveryTelemetryToResponse(
  cached: JourneyDiscoveryResponse,
  journey: TrainJourneyResponse
): JourneyDiscoveryResponse | null {
  if (
    cached.trainNumber !== journey.trainNumber ||
    cached.departureDate !== journey.departureDate
  ) {
    return null;
  }

  if (Boolean(cached.isSimulated) !== Boolean(journey.isDemo)) {
    return null;
  }

  const geometry = resolveValidatedTrackGeometryForDiscovery(journey, {
    allowDemo: true,
  });
  if (!geometry) {
    return null;
  }

  const currentFingerprint = computeDiscoveryGeometryFingerprint(geometry);
  // Demo fixtures use synthetic discovery fingerprint prefixes; non-demo payloads must match fingerprint strictly
  if (!cached.isSimulated && currentFingerprint !== cached.geometryFingerprint) {
    return null;
  }

  const segments = extractOrderedTrackSegments(geometry);
  if (segments.length === 0) {
    return null;
  }

  const telemetryBasis = resolveDiscoveryTelemetryBasis(journey);
  const trainChainageKm = resolveCurrentJourneyChainageKm(journey, segments);

  const recomputedFeatures = cached.features.map((feat) => ({
    ...feat,
    journeyStatus: classifyFeatureJourneyStatus(
      feat.routeAssociation.nearestChainageKm,
      trainChainageKm
    ),
  }));

  const rawSections = buildCorridorQuerySections(segments, journey.stops);
  const { annotatedSections } = prioritizeAndSelectDefaultSection(
    journey,
    segments,
    rawSections
  );

  return {
    ...cached,
    coverage: {
      ...cached.coverage,
      telemetryBasis,
      sections:
        annotatedSections.length === cached.coverage.sections.length
          ? annotatedSections
          : cached.coverage.sections,
    },
    features: recomputedFeatures,
  };
}
