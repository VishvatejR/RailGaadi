import {
  getObservationFreshness,
  isValidCalendarDate,
} from "./dates";
import {
  decodeGooglePolyline,
  normalizeGeoCoordinate,
  validateUpstreamRouteGeometry,
} from "./geospatial";
import { getJourneyPollingConfig } from "./polling";
import type {
  DiversionSegmentGeometry,
  GeoCoordinate,
  JourneyExceptionItem,
  JourneyHaltSummary,
  JourneyProgress,
  JourneyRouteGeometry,
  JourneyRunStatus,
  JourneyStop,
  RouteGeometryScope,
  RouteStopCoordinate,
  StationEndpointRef,
  StationTimelineState,
  TimeProvenance,
  TrackingMode,
  TrainJourneyResponse,
  TrainNotRunningDetails,
  TrainRouteGeometryResponse,
  TrainRunCandidate,
  TrainSearchResult,
} from "./types";

const MAX_QUERY_LENGTH = 100;
const MIN_LIMIT = 1;
const MAX_LIMIT = 25;
const DEFAULT_LIMIT = 10;
const MAX_TRAIN_NUMBER_LENGTH = 20;

const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;
const STATION_CODE_REGEX = /^[A-Z0-9]{1,6}$/;
const TRAIN_NUMBER_REGEX = /^[0-9A-Za-z _-]+$/;

const VALID_RUN_STATUSES = new Set<JourneyRunStatus>([
  "running",
  "not-started",
  "completed",
  "cancelled",
]);

const VALID_TRACKING_MODES = new Set<TrackingMode>([
  "real-time",
  "simulated",
  "none",
]);

export class QueryValidationError extends Error {
  readonly kind: "query" | "trainNumber" | "date";

  constructor(message: string, kind: "query" | "trainNumber" | "date" = "query") {
    super(message);
    this.name = "QueryValidationError";
    this.kind = kind;
  }
}

export class UpstreamSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpstreamSchemaError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readOptionalFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readOptionalPositiveFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function readOptionalNonNegativeFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function readOptionalInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function readStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const items: string[] = [];
  for (const item of value) {
    const str = readOptionalNonEmptyString(item);
    if (str) {
      items.push(str);
    }
  }
  return items;
}

function isLikelyStationCode(value: unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }
  return STATION_CODE_REGEX.test(value.trim());
}

/**
 * Validates and normalizes a user-submitted train search query (`q`).
 */
export function validateTrainSearchQuery(rawQuery: string | null | undefined): string {
  if (typeof rawQuery !== "string") {
    throw new QueryValidationError("Enter a train number or train name to search.", "query");
  }

  if (CONTROL_CHAR_REGEX.test(rawQuery)) {
    throw new QueryValidationError("Search query contains unsupported characters.", "query");
  }

  const normalized = rawQuery.trim().replace(/\s+/g, " ");
  if (normalized.length === 0) {
    throw new QueryValidationError("Enter a train number or train name to search.", "query");
  }

  if (normalized.length > MAX_QUERY_LENGTH) {
    throw new QueryValidationError(
      `Search query must be ${MAX_QUERY_LENGTH} characters or fewer.`,
      "query"
    );
  }

  return normalized;
}

/**
 * Validates an optional result `limit` query parameter (clamped to 1..25, default 10).
 */
export function validateSearchLimit(rawLimit: string | number | null | undefined): number {
  if (rawLimit === null || rawLimit === undefined || rawLimit === "") {
    return DEFAULT_LIMIT;
  }

  const parsed =
    typeof rawLimit === "number" ? rawLimit : Number.parseInt(String(rawLimit), 10);

  if (!Number.isInteger(parsed) || parsed < MIN_LIMIT || parsed > MAX_LIMIT) {
    throw new QueryValidationError(
      `Result limit must be an integer between ${MIN_LIMIT} and ${MAX_LIMIT}.`,
      "query"
    );
  }

  return parsed;
}

/**
 * Validates a train number against RailRadar's documented parameter contract.
 * Preserves train numbers strictly as strings.
 */
export function validateTrainNumber(rawNumber: string | null | undefined): string {
  if (typeof rawNumber !== "string") {
    throw new QueryValidationError("Enter a valid train number.", "trainNumber");
  }

  if (CONTROL_CHAR_REGEX.test(rawNumber)) {
    throw new QueryValidationError("Train number contains unsupported characters.", "trainNumber");
  }

  const trimmed = rawNumber.trim().replace(/\s+/g, " ");
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_TRAIN_NUMBER_LENGTH ||
    trimmed.includes("..") ||
    !/\d/.test(trimmed) ||
    !TRAIN_NUMBER_REGEX.test(trimmed)
  ) {
    throw new QueryValidationError(
      "Train number must contain digits (1–20 alphanumeric, space, '-' or '_' characters).",
      "trainNumber"
    );
  }

  return trimmed;
}

/**
 * Validates an origin departure date (`YYYY-MM-DD`, IST).
 */
export function validateJourneyDate(rawDate: string | null | undefined): string {
  if (typeof rawDate !== "string") {
    throw new QueryValidationError(
      "Departure date must be provided in YYYY-MM-DD (IST) format.",
      "date"
    );
  }

  const trimmed = rawDate.trim();
  if (!isValidCalendarDate(trimmed)) {
    throw new QueryValidationError(
      "Invalid departure date. Use YYYY-MM-DD representing the origin departure date in IST.",
      "date"
    );
  }

  return trimmed;
}

/**
 * Validates and normalizes RailRadar `/v1/lookup/search/trains` 200 JSON responses.
 */
export function parseRailRadarSearchResponse(payload: unknown): TrainSearchResult[] {
  if (!isPlainObject(payload)) {
    throw new UpstreamSchemaError("Upstream response payload must be an object.");
  }

  if (payload.success !== true) {
    throw new UpstreamSchemaError("Upstream response did not report success=true.");
  }

  if (!Array.isArray(payload.data)) {
    throw new UpstreamSchemaError("Upstream response data must be an array.");
  }

  const results: TrainSearchResult[] = [];

  for (const item of payload.data) {
    if (!isPlainObject(item)) {
      throw new UpstreamSchemaError("Each train result item must be an object.");
    }

    const trainNumber = readOptionalNonEmptyString(item.number);
    const trainName = readOptionalNonEmptyString(item.name);

    if (!trainNumber || !trainName) {
      throw new UpstreamSchemaError(
        "Each train result must include string number and name fields."
      );
    }

    const originCode =
      readOptionalNonEmptyString(item.source) ??
      readOptionalNonEmptyString(item.sourceCode);
    const originName = readOptionalNonEmptyString(item.sourceName);

    const rawDest = readOptionalNonEmptyString(item.dest);
    const rawDestinationCode = readOptionalNonEmptyString(item.destinationCode);
    const rawDestName = readOptionalNonEmptyString(item.destName);
    const rawDestinationName = readOptionalNonEmptyString(item.destinationName);
    const rawDestination = readOptionalNonEmptyString(item.destination);

    const destinationCode =
      rawDest ??
      rawDestinationCode ??
      (isLikelyStationCode(rawDestination) ? rawDestination : null);

    const destinationName =
      rawDestName ??
      rawDestinationName ??
      (!isLikelyStationCode(rawDestination) ? rawDestination : null);

    const runDays = readStringArray(item.runDays);

    results.push({
      number: trainNumber,
      name: trainName,
      originCode,
      originName,
      destinationCode,
      destinationName,
      ...(runDays ? { runDays: runDays.map((d) => d.toLowerCase()) } : {}),
    });
  }

  return results;
}

function parseStationEndpointRef(
  value: unknown,
  fallbackCode?: string,
  fallbackName?: string
): StationEndpointRef | null {
  if (isPlainObject(value)) {
    const code = readOptionalNonEmptyString(value.code);
    const name = readOptionalNonEmptyString(value.name);
    if (code && name) {
      return { code, name };
    }
    if (code) {
      return { code, name: code };
    }
  }

  if (fallbackCode) {
    return {
      code: fallbackCode,
      name: fallbackName ?? fallbackCode,
    };
  }

  return null;
}

function parseTimeProvenance(raw: unknown): TimeProvenance | null {
  if (raw === "observed" || raw === "predicted") {
    return raw;
  }
  return null;
}

function parseExceptions(
  rawExceptions: unknown,
  trainNumber: string
): {
  exceptions: JourneyExceptionItem[];
  cancelledCodes: Set<string>;
  diversionSegments: DiversionSegmentGeometry[];
} {
  const exceptions: JourneyExceptionItem[] = [];
  const cancelledCodes = new Set<string>();
  const diversionSegments: DiversionSegmentGeometry[] = [];

  if (!Array.isArray(rawExceptions)) {
    return { exceptions, cancelledCodes, diversionSegments };
  }

  for (const item of rawExceptions) {
    if (!isPlainObject(item)) {
      continue;
    }

    const rawType = readOptionalNonEmptyString(item.type);
    const message = readOptionalNonEmptyString(item.message);
    if (!message) {
      continue;
    }

    const type: JourneyExceptionItem["type"] =
      rawType === "CANCELLED" ||
      rawType === "PARTIALLY_CANCELLED" ||
      rawType === "DIVERTED" ||
      rawType === "RESCHEDULED"
        ? rawType
        : "UNKNOWN";

    const itemCancelledCodes: string[] = [];
    if (isPlainObject(item.diverted)) {
      const divObj = item.diverted;
      const codes = readStringArray(divObj.cancelledStationCodes) ?? [];
      for (const code of codes) {
        const upper = code.toUpperCase();
        itemCancelledCodes.push(upper);
        cancelledCodes.add(upper);
      }

      const rawDivGeometry = readOptionalNonEmptyString(divObj.geometry);
      const rawBypassedGeometry = readOptionalNonEmptyString(divObj.bypassedGeometry);

      const validatedDivGeo = rawDivGeometry
        ? validateUpstreamRouteGeometry({
            rawRouteContainer: { encodedPolyline: rawDivGeometry, trainNumber },
            expectedTrainNumber: trainNumber,
            source: "diversion-overlay",
            scope: "diverted",
            isDivertedRoute: true,
          }).geometry
        : null;

      const validatedBypassGeo = rawBypassedGeometry
        ? validateUpstreamRouteGeometry({
            rawRouteContainer: { encodedPolyline: rawBypassedGeometry, trainNumber },
            expectedTrainNumber: trainNumber,
            source: "diversion-overlay",
            scope: "scheduled",
            isDivertedRoute: false,
          }).geometry
        : null;

      const skippedStationCodes = (readStringArray(divObj.skippedStations) ?? []).map((s) =>
        s.toUpperCase()
      );
      const divertedStationCodes = (readStringArray(divObj.divertedStations) ?? []).map((s) =>
        s.toUpperCase()
      );

      const fromCode =
        isPlainObject(divObj.from)
          ? readOptionalNonEmptyString(divObj.from.code)
          : readOptionalNonEmptyString(divObj.from);
      const toCode =
        isPlainObject(divObj.to)
          ? readOptionalNonEmptyString(divObj.to.code)
          : readOptionalNonEmptyString(divObj.to);

      if (validatedDivGeo || validatedBypassGeo || divertedStationCodes.length > 0) {
        diversionSegments.push({
          fromStationCode: fromCode ? fromCode.toUpperCase() : null,
          toStationCode: toCode ? toCode.toUpperCase() : null,
          skippedStationCodes,
          divertedStationCodes,
          geometry: validatedDivGeo,
          bypassedGeometry: validatedBypassGeo,
        });
      }
    }

    exceptions.push({
      type,
      message,
      cancelledStationCodes: itemCancelledCodes,
    });
  }

  return { exceptions, cancelledCodes, diversionSegments };
}

function parseGeometryStopsLookup(
  rawStops: unknown
): Map<string, GeoCoordinate> {
  const byKey = new Map<string, GeoCoordinate>();
  if (!Array.isArray(rawStops)) {
    return byKey;
  }

  for (const item of rawStops) {
    if (!isPlainObject(item)) {
      continue;
    }
    const coord = normalizeGeoCoordinate(item.lng, item.lat);
    if (!coord) {
      continue;
    }
    const seq = readOptionalFiniteNumber(item.sequence);
    const code = readOptionalNonEmptyString(item.code) ?? readOptionalNonEmptyString(item.stationCode);
    if (seq !== null && code) {
      byKey.set(`seq:${seq}:${code.toUpperCase()}`, coord);
    }
    if (code) {
      byKey.set(`code:${code.toUpperCase()}`, coord);
    }
  }

  return byKey;
}

function parseCurrentLocationCoordinate(
  currentLocation: Record<string, unknown> | null
): GeoCoordinate | null {
  if (!currentLocation) {
    return null;
  }

  const rawCoords = isPlainObject(currentLocation.coordinates)
    ? currentLocation.coordinates
    : null;
  if (rawCoords) {
    return normalizeGeoCoordinate(rawCoords.lng, rawCoords.lat);
  }

  return normalizeGeoCoordinate(currentLocation.lng, currentLocation.lat);
}

// Keep unused-import lint clean when decodeGooglePolyline is tested directly via validation/geospatial exports.
export { decodeGooglePolyline };

function computeDistanceProgress(params: {
  status: JourneyRunStatus;
  isLive: boolean;
  totalDistanceKm: number | null;
  currentLocation: Record<string, unknown> | null;
  stops: readonly JourneyStop[];
}): JourneyProgress {
  const { status, isLive, totalDistanceKm, currentLocation, stops } = params;

  const currentStationCode = currentLocation
    ? readOptionalNonEmptyString(currentLocation.stationCode)
    : null;
  const currentStationName = currentLocation
    ? readOptionalNonEmptyString(currentLocation.stationName) ?? currentStationCode
    : null;
  const currentSequence = currentLocation
    ? readOptionalFiniteNumber(currentLocation.sequence)
    : null;
  const rawPosStatus = currentLocation
    ? readOptionalNonEmptyString(currentLocation.status)
    : null;
  const currentPositionStatus =
    rawPosStatus === "at-station" || rawPosStatus === "departed" ? rawPosStatus : null;
  const rawSpeed = currentLocation
    ? readOptionalNonNegativeFiniteNumber(currentLocation.speedKmh)
    : null;
  const speedKmh = rawSpeed;
  const coordinates =
    status === "running" ? parseCurrentLocationCoordinate(currentLocation) : null;
  const distanceFromLastStationKm = currentLocation
    ? readOptionalNonNegativeFiniteNumber(currentLocation.distanceFromLastStationKm)
    : null;
  const rawSegProg = currentLocation
    ? readOptionalFiniteNumber(currentLocation.segmentProgress)
    : null;
  const segmentProgress =
    rawSegProg !== null && rawSegProg >= 0 && rawSegProg <= 1 ? rawSegProg : null;
  const rawBearing = currentLocation
    ? readOptionalFiniteNumber(currentLocation.bearingDegrees)
    : null;
  const bearingDegrees =
    rawBearing !== null ? ((rawBearing % 360) + 360) % 360 : null;
  const isDivertedLocation =
    currentLocation !== null && currentLocation.isDiverted === true;

  let currentPositionLabel: string | null = null;
  if (currentStationName && currentStationCode) {
    currentPositionLabel =
      currentPositionStatus === "at-station"
        ? `At ${currentStationName} (${currentStationCode})`
        : currentPositionStatus === "departed"
          ? `Departed ${currentStationName} (${currentStationCode})`
          : `${currentStationName} (${currentStationCode})`;
  }

  const validTotalDistance = readOptionalPositiveFiniteNumber(totalDistanceKm);

  const rawCoveredFromLocation = currentLocation
    ? readOptionalNonNegativeFiniteNumber(currentLocation.distanceFromOriginKm)
    : null;

  const hasDivertedOrSkippedStop = stops.some(
    (stop) => stop.isDiverted || stop.state === "skipped"
  );

  // Never force cancelled or diverted journeys to 100% synthetic completion.
  const hasReliableCompletionEvidence =
    status === "completed" &&
    validTotalDistance !== null &&
    !isDivertedLocation &&
    !hasDivertedOrSkippedStop &&
    (isLive ||
      rawCoveredFromLocation !== null ||
      stops.some(
        (stop) => stop.provenance === "observed" || stop.state === "passed"
      ));

  let distanceCoveredKm: number | null = null;
  let distanceRemainingKm: number | null = null;
  let completionPercent: number | null = null;

  if (hasReliableCompletionEvidence && validTotalDistance !== null) {
    distanceCoveredKm = Math.round(validTotalDistance * 10) / 10;
    distanceRemainingKm = 0;
    completionPercent = 100;
  } else if (
    validTotalDistance !== null &&
    rawCoveredFromLocation !== null &&
    status !== "cancelled"
  ) {
    const clampedCovered = Math.min(rawCoveredFromLocation, validTotalDistance);
    distanceCoveredKm = Math.round(clampedCovered * 10) / 10;
    distanceRemainingKm =
      Math.round(Math.max(0, validTotalDistance - clampedCovered) * 10) / 10;
    completionPercent = Math.min(
      100,
      Math.max(0, Math.round((clampedCovered / validTotalDistance) * 100))
    );
  }

  return {
    distanceCoveredKm,
    distanceRemainingKm,
    totalDistanceKm: validTotalDistance,
    completionPercent,
    currentPositionLabel,
    currentStationCode,
    currentStationName,
    currentSequence,
    currentPositionStatus,
    speedKmh,
    coordinates,
    distanceFromLastStationKm,
    segmentProgress,
    bearingDegrees,
    isDivertedLocation,
  };
}

function buildHaltSummaryFromStop(
  stop: JourneyStop,
  mode: "arrival" | "departure"
): JourneyHaltSummary {
  const scheduledTime =
    mode === "arrival"
      ? stop.scheduledArrival ?? stop.scheduledDeparture
      : stop.scheduledDeparture ?? stop.scheduledArrival;
  const estimatedOrActualTime =
    mode === "arrival"
      ? stop.actualOrEstimatedArrival ?? stop.actualOrEstimatedDeparture
      : stop.actualOrEstimatedDeparture ?? stop.actualOrEstimatedArrival;
  const delayMinutes =
    mode === "arrival"
      ? stop.delayArrivalMinutes ?? stop.delayDepartureMinutes
      : stop.delayDepartureMinutes ?? stop.delayArrivalMinutes;

  return {
    stationCode: stop.stationCode,
    stationName: stop.stationName,
    sequence: stop.sequence,
    distanceKm: stop.distanceKm,
    scheduledTime,
    estimatedOrActualTime,
    provenance: estimatedOrActualTime ? stop.provenance : scheduledTime ? "scheduled" : null,
    delayMinutes,
    platform: stop.platform,
  };
}

function parseHaltContext(
  rawHalt: unknown,
  stops: readonly JourneyStop[],
  mode: "arrival" | "departure"
): JourneyHaltSummary | null {
  if (!isPlainObject(rawHalt)) {
    return null;
  }

  const stationCode = readOptionalNonEmptyString(rawHalt.stationCode);
  const stationName = readOptionalNonEmptyString(rawHalt.stationName);
  const sequence = readOptionalFiniteNumber(rawHalt.sequence);
  if (!stationCode || !stationName || sequence === null) {
    return null;
  }

  const matchedStop =
    stops.find((s) => s.sequence === sequence) ??
    stops.find((s) => s.stationCode === stationCode);

  if (matchedStop) {
    const summary = buildHaltSummaryFromStop(matchedStop, mode);
    const contextDistance = readOptionalFiniteNumber(rawHalt.distance);
    return {
      ...summary,
      distanceKm: summary.distanceKm ?? contextDistance,
    };
  }

  return {
    stationCode,
    stationName,
    sequence,
    distanceKm: readOptionalFiniteNumber(rawHalt.distance),
    scheduledTime: null,
    estimatedOrActualTime: null,
    provenance: null,
    delayMinutes: null,
    platform: null,
  };
}

/**
 * Validates and normalizes RailRadar `/v1/trains/{number}/live` 200 JSON responses.
 */
export function parseRailRadarLiveResponse(
  payload: unknown,
  options?: { nowMs?: number }
): TrainJourneyResponse {
  if (!isPlainObject(payload)) {
    throw new UpstreamSchemaError("Upstream live response payload must be an object.");
  }

  if (payload.success !== true || !isPlainObject(payload.data)) {
    throw new UpstreamSchemaError("Upstream live response did not return a valid data object.");
  }

  const data = payload.data;
  const trainNumber = readOptionalNonEmptyString(data.trainNumber);
  const trainName = readOptionalNonEmptyString(data.trainName);
  const startDate = readOptionalNonEmptyString(data.startDate);
  const rawStatus = readOptionalNonEmptyString(data.status);

  if (
    !trainNumber ||
    !trainName ||
    !startDate ||
    !isValidCalendarDate(startDate) ||
    !rawStatus ||
    !VALID_RUN_STATUSES.has(rawStatus as JourneyRunStatus)
  ) {
    throw new UpstreamSchemaError(
      "Upstream live data is missing valid trainNumber, trainName, startDate, or status."
    );
  }

  const status = rawStatus as JourneyRunStatus;

  if (!isPlainObject(data.train)) {
    throw new UpstreamSchemaError("Upstream live data is missing train metadata.");
  }

  const trainInfo = data.train;
  const isLive = typeof data.isLive === "boolean" ? data.isLive : false;
  const rawTrackingMode = readOptionalNonEmptyString(data.trackingMode);
  const trackingMode: TrackingMode =
    rawTrackingMode && VALID_TRACKING_MODES.has(rawTrackingMode as TrackingMode)
      ? (rawTrackingMode as TrackingMode)
      : "none";

  if (!Array.isArray(data.route)) {
    throw new UpstreamSchemaError("Upstream live data route must be an array.");
  }

  const { exceptions, cancelledCodes, diversionSegments } = parseExceptions(
    data.exceptions,
    trainNumber
  );

  const rawGeometryObj = isPlainObject(data.geometry) ? data.geometry : null;
  const hasDivertedFlag =
    exceptions.some((e) => e.type === "DIVERTED") ||
    diversionSegments.length > 0 ||
    (isPlainObject(data.currentLocation) && data.currentLocation.isDiverted === true);

  const geoValidation = rawGeometryObj
    ? validateUpstreamRouteGeometry({
        rawRouteContainer: rawGeometryObj,
        expectedTrainNumber: trainNumber,
        source: "provider-live",
        scope: hasDivertedFlag && diversionSegments.length === 0 ? "mixed" : "scheduled",
        isDivertedRoute: hasDivertedFlag && diversionSegments.length === 0,
      })
    : { geometry: null, trainNumberMatches: true, warnings: [] };

  const geometryStopsLookup = geoValidation.trainNumberMatches && rawGeometryObj
    ? parseGeometryStopsLookup(rawGeometryObj.stops)
    : new Map<string, GeoCoordinate>();

  const currentLocationObj = isPlainObject(data.currentLocation)
    ? data.currentLocation
    : null;
  const currentLocationCode = currentLocationObj
    ? readOptionalNonEmptyString(currentLocationObj.stationCode)
    : null;
  const currentLocationSeq = currentLocationObj
    ? readOptionalFiniteNumber(currentLocationObj.sequence)
    : null;
  const currentLocationStatus = currentLocationObj
    ? readOptionalNonEmptyString(currentLocationObj.status)
    : null;

  // Sort shallow copy by `sequence` to handle fractional diversion sequences cleanly.
  const rawStops = [...data.route]
    .filter(isPlainObject)
    .sort((a, b) => {
      const seqA = readOptionalFiniteNumber(a.sequence) ?? 0;
      const seqB = readOptionalFiniteNumber(b.sequence) ?? 0;
      return seqA - seqB;
    });

  const stops: JourneyStop[] = [];

  for (let index = 0; index < rawStops.length; index += 1) {
    const item = rawStops[index]!;
    const sequence = readOptionalFiniteNumber(item.sequence);
    const stationCode = readOptionalNonEmptyString(item.stationCode);
    const stationName = readOptionalNonEmptyString(item.stationName);
    const rawStopStatus = readOptionalNonEmptyString(item.status);
    const isHalt = typeof item.isHalt === "boolean" ? item.isHalt : true;

    if (sequence === null || !stationCode || !stationName || !rawStopStatus) {
      throw new UpstreamSchemaError(
        "Route stop is missing required sequence, stationCode, stationName, or status."
      );
    }

    const isDiverted = item.isDiverted === true;
    const isCancelledAtStop =
      status === "cancelled" ||
      rawStopStatus === "cancelled" ||
      cancelledCodes.has(stationCode.toUpperCase());
    const isSkippedByDiversion = rawStopStatus === "diverted";

    const matchesCurrentLocation =
      status === "running" &&
      currentLocationObj !== null &&
      currentLocationCode === stationCode &&
      (currentLocationSeq === null || currentLocationSeq === sequence);

    const isReliableCurrent =
      status === "running" &&
      (rawStopStatus === "at-station" ||
        (matchesCurrentLocation && currentLocationStatus === "at-station"));

    let state: StationTimelineState;
    let skipReason: "cancelled" | "diverted" | null = null;

    if (isCancelledAtStop) {
      state = "skipped";
      skipReason = "cancelled";
    } else if (isSkippedByDiversion) {
      state = "skipped";
      skipReason = "diverted";
    } else if (isReliableCurrent) {
      state = "current";
    } else if (rawStopStatus === "departed") {
      state = "passed";
    } else {
      state = "upcoming";
    }

    const actualArrival =
      readOptionalNonEmptyString(item.actualArrival) ??
      readOptionalNonEmptyString(item.estimatedArrival);
    const actualDeparture =
      readOptionalNonEmptyString(item.actualDeparture) ??
      readOptionalNonEmptyString(item.estimatedDeparture);

    let provenance = parseTimeProvenance(item.provenance);
    if (provenance === null && (actualArrival !== null || actualDeparture !== null)) {
      // Only treat explicit estimatedArrival/Departure without provenance as predicted;
      // do not upgrade untagged actual fields to "observed".
      provenance =
        readOptionalNonEmptyString(item.estimatedArrival) !== null ||
        readOptionalNonEmptyString(item.estimatedDeparture) !== null
          ? "predicted"
          : null;
    }

    const directStopCoord = normalizeGeoCoordinate(item.lng, item.lat);
    const enrichedCoord =
      directStopCoord ??
      geometryStopsLookup.get(`seq:${sequence}:${stationCode.toUpperCase()}`) ??
      geometryStopsLookup.get(`code:${stationCode.toUpperCase()}`) ??
      null;

    stops.push({
      sequence,
      stationCode,
      stationName,
      isHalt,
      state,
      rawStatus: rawStopStatus,
      scheduledArrival: readOptionalNonEmptyString(item.scheduledArrival),
      scheduledDeparture: readOptionalNonEmptyString(item.scheduledDeparture),
      arrivalDay: readOptionalInteger(item.arrivalDay),
      departureDay: readOptionalInteger(item.departureDay),
      actualOrEstimatedArrival: actualArrival,
      actualOrEstimatedDeparture: actualDeparture,
      provenance,
      delayArrivalMinutes: readOptionalInteger(item.delayArrival),
      delayDepartureMinutes: readOptionalInteger(item.delayDeparture),
      platform: readOptionalNonEmptyString(item.platform),
      distanceKm: readOptionalNonNegativeFiniteNumber(item.distance),
      coordinates: enrichedCoord,
      isOrigin: index === 0,
      isDestination: index === rawStops.length - 1,
      isDiverted,
      skipReason,
    });
  }

  const firstStop = stops[0];
  const lastStop = stops[stops.length - 1];

  const origin =
    parseStationEndpointRef(
      trainInfo.source,
      firstStop?.stationCode,
      firstStop?.stationName
    ) ?? { code: "ORIG", name: "Origin" };

  const destination =
    parseStationEndpointRef(
      trainInfo.destination,
      lastStop?.stationCode,
      lastStop?.stationName
    ) ?? { code: "DEST", name: "Destination" };

  const trainDistance =
    readOptionalPositiveFiniteNumber(trainInfo.distance) ??
    readOptionalPositiveFiniteNumber(lastStop?.distanceKm);

  const progress = computeDistanceProgress({
    status,
    isLive,
    totalDistanceKm: trainDistance,
    currentLocation: currentLocationObj,
    stops,
  });

  const previousHalt = parseHaltContext(data.previousHalt, stops, "departure");

  let nextHalt = parseHaltContext(data.nextHalt, stops, "arrival");
  if (!nextHalt && (status === "running" || status === "not-started")) {
    const fallbackNextStop = stops.find(
      (stop) => stop.isHalt && stop.state === "upcoming"
    );
    if (fallbackNextStop) {
      nextHalt = buildHaltSummaryFromStop(fallbackNextStop, "arrival");
    }
  }

  const destinationStopCandidate =
    [...stops].reverse().find((stop) => stop.stationCode === destination.code) ??
    [...stops].reverse().find((stop) => stop.state !== "skipped") ??
    lastStop ??
    null;

  const destinationStop = destinationStopCandidate
    ? buildHaltSummaryFromStop(destinationStopCandidate, "arrival")
    : null;

  const lastUpdatedAt = readOptionalNonEmptyString(data.lastUpdatedAt);
  const referenceNowMs = options?.nowMs ?? Date.now();
  const freshness = getObservationFreshness(lastUpdatedAt, status, referenceNowMs);

  const runDays = (readStringArray(trainInfo.runDays) ?? []).map((day) =>
    day.toLowerCase()
  );

  const stationCoordinatesCount = stops.filter((s) => s.coordinates !== null).length;
  const hasValidTrackGeometry =
    geoValidation.geometry !== null ||
    diversionSegments.some((segment) => segment.geometry !== null);
  const hasSchematicFallback =
    !hasValidTrackGeometry && stationCoordinatesCount >= 2;
  const hasGeometryGaps = Boolean(geoValidation.geometry?.hasGeometryGaps);
  const routeWarnings = [...geoValidation.warnings];
  if (
    stops.some((stop) => stop.isDiverted || stop.skipReason === "diverted") &&
    diversionSegments.length === 0
  ) {
    routeWarnings.push(
      "Service has diverted halts; scheduled track geometry may not reflect the diversion."
    );
  }

  const routeGeometry: JourneyRouteGeometry = {
    scheduledRoute: geoValidation.geometry,
    diversionSegments,
    stationCoordinatesCount,
    hasValidTrackGeometry,
    hasSchematicFallback,
    hasGeometryGaps,
    isDivertedRoute: hasDivertedFlag,
    warnings: routeWarnings,
  };

  return {
    trainNumber,
    trainName,
    trainType: readOptionalNonEmptyString(trainInfo.type),
    trainCategory: readOptionalNonEmptyString(trainInfo.category),
    origin,
    destination,
    departureDate: startDate,
    runDays,
    status,
    isLive,
    trackingMode,
    delayMinutes:
      status === "cancelled" ? null : readOptionalInteger(data.delayMinutes),
    lastUpdatedAt,
    evaluatedAt: new Date(referenceNowMs).toISOString(),
    freshnessTier: freshness.freshnessTier,
    observationAgeSeconds: freshness.observationAgeSeconds,
    isStale: freshness.isStale,
    staleAgeMinutes: freshness.staleAgeMinutes,
    progress,
    previousHalt,
    nextHalt,
    destinationStop,
    exceptions,
    stops,
    routeGeometry,
    cached: false,
    polling: getJourneyPollingConfig(),
  };
}

/**
 * Validates and normalizes RailRadar `/v1/trains/{number}/route` 200 JSON responses.
 */
export function parseRailRadarRouteResponse(
  payload: unknown,
  expectedTrainNumber: string
): TrainRouteGeometryResponse {
  if (!isPlainObject(payload) || payload.success !== true || !isPlainObject(payload.data)) {
    throw new UpstreamSchemaError("Upstream route geometry payload did not return a valid data object.");
  }

  const requestedTrainNumber = expectedTrainNumber.trim();
  const data = payload.data;
  const reportedTrainNumber = readOptionalNonEmptyString(data.trainNumber);
  const scope: RouteGeometryScope = "scheduled";

  const validation = validateUpstreamRouteGeometry({
    rawRouteContainer: data,
    expectedTrainNumber: requestedTrainNumber,
    source: "provider-route",
    scope,
    isDivertedRoute: false,
  });

  if (!validation.trainNumberMatches) {
    throw new UpstreamSchemaError(
      "Route geometry train number did not match requested train."
    );
  }

  const stops: RouteStopCoordinate[] = [];
  if (Array.isArray(data.stops)) {
    for (const item of data.stops) {
      if (!isPlainObject(item)) {
        continue;
      }
      const sequence = readOptionalFiniteNumber(item.sequence);
      const stationCode =
        readOptionalNonEmptyString(item.code) ??
        readOptionalNonEmptyString(item.stationCode);
      const stationName =
        readOptionalNonEmptyString(item.name) ??
        readOptionalNonEmptyString(item.stationName) ??
        stationCode;
      if (sequence === null || !stationCode || !stationName) {
        continue;
      }
      stops.push({
        sequence,
        stationCode,
        stationName,
        coordinates: normalizeGeoCoordinate(item.lng, item.lat),
      });
    }
  }

  return {
    trainNumber: reportedTrainNumber ?? requestedTrainNumber,
    geometry: validation.geometry,
    stops,
    warnings: validation.warnings,
    cached: false,
  };
}

/**
 * Parses `422 TRAIN_NOT_RUNNING` candidate metadata when a train does not start on the requested IST date.
 */
export function parseRailRadarTrainNotRunningDetails(
  payload: unknown
): TrainNotRunningDetails | undefined {
  if (!isPlainObject(payload) || !isPlainObject(payload.error)) {
    return undefined;
  }

  const details = payload.error.details;
  if (!isPlainObject(details)) {
    return undefined;
  }

  const runDays = (readStringArray(details.runDays) ?? []).map((d) => d.toLowerCase());
  const candidates: TrainRunCandidate[] = [];

  if (Array.isArray(details.candidates)) {
    for (const item of details.candidates) {
      if (!isPlainObject(item)) {
        continue;
      }
      const journeyDate = readOptionalNonEmptyString(item.journeyDate);
      if (!journeyDate || !isValidCalendarDate(journeyDate)) {
        continue;
      }
      candidates.push({
        journeyDate,
        scheduledStart: readOptionalNonEmptyString(item.scheduledStart),
        scheduledEnd: readOptionalNonEmptyString(item.scheduledEnd),
        phase: readOptionalNonEmptyString(item.phase),
        source: readOptionalNonEmptyString(item.source),
        delayMinutes: readOptionalInteger(item.delayMinutes),
        lastUpdatedAt: readOptionalNonEmptyString(item.lastUpdatedAt),
      });
    }
  }

  return {
    trainNumber: readOptionalNonEmptyString(details.trainNumber),
    requestedDate: readOptionalNonEmptyString(details.requestedDate),
    runDays,
    candidates,
  };
}

export interface ParsedUpstreamError {
  readonly code: string | null;
  readonly traceId: string | null;
}

/**
 * Safely extracts non-secret error code and traceId metadata from a RailRadar error payload.
 */
export function parseRailRadarErrorPayload(payload: unknown): ParsedUpstreamError {
  if (!isPlainObject(payload)) {
    return { code: null, traceId: null };
  }

  const errorObj = isPlainObject(payload.error) ? payload.error : null;
  const metaObj = isPlainObject(payload.meta) ? payload.meta : null;

  return {
    code: errorObj ? readOptionalNonEmptyString(errorObj.code) : null,
    traceId: metaObj ? readOptionalNonEmptyString(metaObj.traceId) : null,
  };
}
