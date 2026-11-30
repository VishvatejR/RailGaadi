import {
  buildLiveCacheKey,
  buildRouteCacheKey,
  buildStaticRouteContextKey,
  type RailRadarQuotaState,
} from "./quota";
import { RAILRADAR_CACHE_CONFIG } from "./polling";
import type {
  JourneyExceptionItem,
  JourneyRouteGeometry,
  JourneyStop,
  LngLatTuple,
  StaticRouteContext,
  StaticRouteContextStop,
  StaticRouteOperationalRestriction,
  StaticRouteStatusHint,
  TrainJourneyResponse,
  ValidatedRouteGeometry,
} from "./types";

function fnv1aHashStrings(parts: readonly string[]): string {
  let hash = 2166136261;
  for (const part of parts) {
    for (let i = 0; i < part.length; i += 1) {
      hash ^= part.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 124; // '|'
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function computeStopSequenceFingerprint(
  stops: readonly {
    readonly sequence: number;
    readonly stationCode: string;
    readonly scheduledArrival?: string | null;
    readonly scheduledDeparture?: string | null;
  }[]
): string {
  const parts: string[] = [String(stops.length)];
  for (const stop of stops) {
    parts.push(
      `${stop.sequence}:${stop.stationCode.trim().toUpperCase()}:${stop.scheduledArrival ?? ""}:${stop.scheduledDeparture ?? ""}`
    );
  }
  return `stops-${stops.length}-${fnv1aHashStrings(parts)}`;
}

export function computeRouteGeometryRevision(
  geometry: ValidatedRouteGeometry | null | undefined
): string | null {
  if (!geometry) {
    return null;
  }
  const rawSegments: readonly (readonly LngLatTuple[])[] =
    geometry.type === "LineString"
      ? [geometry.coordinates as readonly LngLatTuple[]]
      : (geometry.coordinates as readonly (readonly LngLatTuple[])[]);
  const parts: string[] = [geometry.type, String(rawSegments.length)];
  for (const seg of rawSegments) {
    parts.push(`seg:${seg.length}`);
    const step = Math.max(1, Math.floor(seg.length / 40));
    for (let i = 0; i < seg.length; i += step) {
      const pt = seg[i];
      if (pt) {
        parts.push(`${pt[0].toFixed(4)},${pt[1].toFixed(4)}`);
      }
    }
    const last = seg[seg.length - 1];
    if (last) {
      parts.push(`${last[0].toFixed(4)},${last[1].toFixed(4)}`);
    }
  }
  return `geo-${geometry.pointCount}-${fnv1aHashStrings(parts)}`;
}

/**
 * Checks that two ordered stop lists represent the same ordered station sequence
 * (used before associating cached static route geometry with a cached run context).
 */
export function areStopSequencesCompatible(
  stopsA: readonly { readonly sequence: number; readonly stationCode: string }[],
  stopsB: readonly { readonly sequence: number; readonly stationCode: string }[]
): boolean {
  if (stopsA.length === 0 || stopsB.length === 0) {
    return false;
  }
  const len = Math.min(stopsA.length, stopsB.length);
  if (Math.abs(stopsA.length - stopsB.length) > 0) {
    return false;
  }
  for (let i = 0; i < len; i += 1) {
    const a = stopsA[i]!;
    const b = stopsB[i]!;
    if (
      a.sequence !== b.sequence ||
      a.stationCode.trim().toUpperCase() !== b.stationCode.trim().toUpperCase()
    ) {
      return false;
    }
  }
  return true;
}

function sanitizeStaticRouteGeometry(
  routeGeometry: JourneyRouteGeometry | null | undefined,
  isDiverted: boolean
): JourneyRouteGeometry | null {
  if (!routeGeometry) {
    return null;
  }
  const scheduled = routeGeometry.scheduledRoute;
  const hasValidScheduled =
    scheduled !== null &&
    scheduled.trainNumberMatches &&
    scheduled.source !== "schematic-fallback" &&
    scheduled.source !== "none" &&
    scheduled.scope !== "schematic" &&
    scheduled.scope !== "none";

  const warnings = routeGeometry.warnings.filter(
    (w) => !/live telemetry/i.test(w)
  );
  if (
    isDiverted &&
    !warnings.some((w) => /divert/i.test(w))
  ) {
    warnings.push(
      "Last known status indicated a route diversion prior to telemetry expiration; scheduled track geometry shown may not match actual operated track."
    );
  }

  return {
    scheduledRoute: hasValidScheduled ? scheduled : null,
    diversionSegments: [],
    stationCoordinatesCount: routeGeometry.stationCoordinatesCount,
    hasValidTrackGeometry: hasValidScheduled,
    hasSchematicFallback: routeGeometry.hasSchematicFallback,
    hasGeometryGaps: scheduled?.hasGeometryGaps ?? routeGeometry.hasGeometryGaps,
    isDivertedRoute: isDiverted,
    warnings,
  };
}

function deriveOperationalRestriction(
  journey: TrainJourneyResponse,
  retrievedAtMs: number
): StaticRouteOperationalRestriction {
  const isFullCancellation = journey.status === "cancelled";
  const cancelledStopSequences = journey.stops
    .filter((s) => s.skipReason === "cancelled" || (isFullCancellation && s.state === "skipped"))
    .map((s) => s.sequence);
  const divertedStopSequences = journey.stops
    .filter((s) => s.isDiverted || s.skipReason === "diverted")
    .map((s) => s.sequence);
  const isPartialCancellation =
    !isFullCancellation && cancelledStopSequences.length > 0;
  const isDiverted = Boolean(
    journey.progress.isDivertedLocation ||
      journey.routeGeometry?.isDivertedRoute ||
      (journey.routeGeometry?.diversionSegments.length ?? 0) > 0 ||
      divertedStopSequences.length > 0
  );
  const observedAtIso = journey.lastUpdatedAt ?? new Date(retrievedAtMs).toISOString();

  let kind: StaticRouteOperationalRestriction["kind"] = "uncertain";
  let summary: string | null = null;
  if (isFullCancellation) {
    kind = "cancelled";
    summary = `Last known status (${observedAtIso}): Run cancelled for this departure date.`;
  } else if (isDiverted && isPartialCancellation) {
    kind = "diverted";
    summary = `Last known status (${observedAtIso}): Diverted route with skipped/cancelled stops; actual operated route unavailable after live cache expiry.`;
  } else if (isDiverted) {
    kind = "diverted";
    summary = `Last known status (${observedAtIso}): Route diverted; static geometry and timetable reflect scheduled corridor only.`;
  } else if (isPartialCancellation) {
    kind = "partially-cancelled";
    summary = `Last known status (${observedAtIso}): Partial cancellation recorded for ${cancelledStopSequences.length} stop(s).`;
  } else if (journey.status === "completed") {
    kind = "completed";
    summary = `Last known status (${observedAtIso}): Journey marked completed before live telemetry expired.`;
  }

  const exceptions: JourneyExceptionItem[] = journey.exceptions.map((e) => ({
    ...e,
    cancelledStationCodes: [...e.cancelledStationCodes],
  }));

  return {
    kind,
    observedAtIso,
    summary,
    isFullCancellation,
    isPartialCancellation,
    isDiverted,
    cancelledStopSequences,
    divertedStopSequences,
    exceptions,
  };
}

function toStaticStatusHint(
  journey: TrainJourneyResponse,
  restriction: StaticRouteOperationalRestriction
): StaticRouteStatusHint {
  if (restriction.isFullCancellation || journey.status === "cancelled") {
    return "cancelled";
  }
  if (restriction.isDiverted) {
    return "diverted";
  }
  if (restriction.isPartialCancellation) {
    return "partially-cancelled";
  }
  if (journey.status === "completed") {
    return "completed";
  }
  return "scheduled-or-active";
}

/**
 * Extracts immutable static train run context (route identity, ordered stops with scheduled
 * timetable timestamps & validated station coordinates, and validated track geometry) while
 * discarding volatile live telemetry, delays, ETAs, and current train location.
 */
export function extractStaticRouteContext(
  journey: TrainJourneyResponse,
  ttlMs: number,
  retrievedAtMs = Date.now()
): StaticRouteContext | null {
  if (journey.isDemo || journey.isStaticContextOnly) {
    return null;
  }
  if (!journey.trainNumber || !journey.departureDate || journey.stops.length === 0) {
    return null;
  }

  const staticStops: StaticRouteContextStop[] = journey.stops.map((s) => ({
    sequence: s.sequence,
    stationCode: s.stationCode,
    stationName: s.stationName,
    isHalt: s.isHalt,
    scheduledArrival: s.scheduledArrival,
    scheduledDeparture: s.scheduledDeparture,
    arrivalDay: s.arrivalDay,
    departureDay: s.departureDay,
    distanceKm: s.distanceKm,
    coordinates: s.coordinates,
    isOrigin: s.isOrigin,
    isDestination: s.isDestination,
  }));

  const restriction = deriveOperationalRestriction(journey, retrievedAtMs);
  const sanitizedGeometry = sanitizeStaticRouteGeometry(
    journey.routeGeometry,
    restriction.isDiverted
  );
  const geometryRevision = computeRouteGeometryRevision(
    sanitizedGeometry?.scheduledRoute ?? null
  );

  return {
    trainNumber: journey.trainNumber,
    trainName: journey.trainName,
    trainType: journey.trainType,
    trainCategory: journey.trainCategory,
    departureDate: journey.departureDate,
    origin: journey.origin,
    destination: journey.destination,
    runDays: [...journey.runDays],
    stopSequenceFingerprint: computeStopSequenceFingerprint(staticStops),
    geometryRevision,
    stops: staticStops,
    routeGeometry: sanitizedGeometry,
    statusHint: toStaticStatusHint(journey, restriction),
    operationalRestriction: restriction,
    source: "live-derived",
    retrievedAtIso: new Date(retrievedAtMs).toISOString(),
    expiresAtIso: new Date(retrievedAtMs + ttlMs).toISOString(),
  };
}

export function saveStaticRouteContextFromLiveJourney(
  quotaState: RailRadarQuotaState,
  journey: TrainJourneyResponse,
  retrievedAtMs = Date.now()
): StaticRouteContext | null {
  const ctx = extractStaticRouteContext(
    journey,
    quotaState.staticRouteContextTtlMs,
    retrievedAtMs
  );
  if (!ctx) {
    return null;
  }

  const key = buildStaticRouteContextKey(ctx.trainNumber, ctx.departureDate);
  quotaState.staticRouteContextCache.set(key, ctx, retrievedAtMs);
  return ctx;
}

/**
 * Projects a static route context snapshot into a `TrainJourneyResponse`-compatible view
 * with `isStaticContextOnly: true`, stripping all live telemetry and ETA guesses so
 * downstream enrichment modules behave conservatively.
 */
export function buildStaticOnlyJourneyView(
  ctx: StaticRouteContext,
  evaluatedAtMs = Date.now()
): TrainJourneyResponse {
  const restriction = ctx.operationalRestriction;
  const cancelledSet = new Set(restriction?.cancelledStopSequences ?? []);
  const divertedSet = new Set(restriction?.divertedStopSequences ?? []);

  const status =
    restriction?.isFullCancellation || ctx.statusHint === "cancelled"
      ? "cancelled"
      : ctx.statusHint === "completed"
        ? "completed"
        : "not-started";

  const stops: JourneyStop[] = ctx.stops.map((s) => {
    const hasScheduledTime = Boolean(s.scheduledArrival || s.scheduledDeparture);
    const isStopCancelled = status === "cancelled" || cancelledSet.has(s.sequence);
    const isStopDiverted = divertedSet.has(s.sequence);
    const isSkipped = isStopCancelled || isStopDiverted;

    return {
      sequence: s.sequence,
      stationCode: s.stationCode,
      stationName: s.stationName,
      isHalt: s.isHalt,
      state:
        isSkipped
          ? "skipped"
          : status === "completed"
            ? "passed"
            : "upcoming",
      rawStatus:
        isStopCancelled
          ? "Cancelled"
          : isStopDiverted
            ? "Diverted"
            : status === "completed"
              ? "Completed"
              : "Scheduled",
      scheduledArrival: s.scheduledArrival,
      scheduledDeparture: s.scheduledDeparture,
      arrivalDay: s.arrivalDay,
      departureDay: s.departureDay,
      actualOrEstimatedArrival: null,
      actualOrEstimatedDeparture: null,
      provenance: hasScheduledTime ? "scheduled" : null,
      delayArrivalMinutes: null,
      delayDepartureMinutes: null,
      platform: null,
      distanceKm: s.distanceKm,
      coordinates: s.coordinates,
      isOrigin: s.isOrigin,
      isDestination: s.isDestination,
      isDiverted: isStopDiverted,
      skipReason: isStopCancelled ? "cancelled" : isStopDiverted ? "diverted" : null,
    };
  });

  const lastStop = stops[stops.length - 1] ?? null;
  const totalDistanceKm =
    lastStop?.distanceKm !== null &&
    lastStop?.distanceKm !== undefined &&
    Number.isFinite(lastStop.distanceKm) &&
    lastStop.distanceKm > 0
      ? lastStop.distanceKm
      : null;

  return {
    trainNumber: ctx.trainNumber,
    trainName: ctx.trainName,
    trainType: ctx.trainType,
    trainCategory: ctx.trainCategory,
    origin: ctx.origin,
    destination: ctx.destination,
    departureDate: ctx.departureDate,
    runDays: [...ctx.runDays],
    status,
    isLive: false,
    trackingMode: "none",
    delayMinutes: null,
    lastUpdatedAt: null,
    evaluatedAt: new Date(evaluatedAtMs).toISOString(),
    freshnessTier: "unknown",
    observationAgeSeconds: null,
    isStale: false,
    staleAgeMinutes: null,
    progress: {
      distanceCoveredKm: null,
      distanceRemainingKm: null,
      totalDistanceKm,
      completionPercent: null,
      currentPositionLabel: null,
      currentStationCode: null,
      currentStationName: null,
      currentSequence: null,
      currentPositionStatus: null,
      speedKmh: null,
      coordinates: null,
      distanceFromLastStationKm: null,
      segmentProgress: null,
      bearingDegrees: null,
      isDivertedLocation: Boolean(restriction?.isDiverted),
    },
    previousHalt: null,
    nextHalt: null,
    destinationStop: lastStop
      ? {
          sequence: lastStop.sequence,
          stationCode: lastStop.stationCode,
          stationName: lastStop.stationName,
          scheduledTime: lastStop.scheduledArrival,
          estimatedOrActualTime: null,
          provenance: lastStop.scheduledArrival ? "scheduled" : null,
          delayMinutes: null,
          platform: null,
          distanceKm: lastStop.distanceKm,
        }
      : null,
    exceptions: restriction ? [...restriction.exceptions] : [],
    stops,
    routeGeometry: ctx.routeGeometry,
    cached: true,
    polling: {
      enabled: false,
      intervalMs: null,
      manualRefreshCooldownMs: RAILRADAR_CACHE_CONFIG.manualRefreshCooldownMs,
    },
    isStaticContextOnly: true,
    staticContextNotice: restriction?.summary ?? null,
  };
}

export interface ResolvedEnrichmentJourneyContext {
  readonly source: "live-cache" | "static-route-context";
  readonly journey: TrainJourneyResponse;
  readonly staticContext: StaticRouteContext | null;
}

/**
 * Resolves server-side journey context for optional enrichment routes (`/elevation`,
 * `/weather`, `/discovery`) without triggering automatic upstream RailRadar calls.
 *
 * Precedence:
 * 1. Validated live journey entry in `liveCache` (2-minute TTL), keyed by `(trainNumber, departureDate)`.
 * 2. Validated static route context entry in `staticRouteContextCache` (60-minute TTL),
 *    strictly stripped of expired live position/ETAs and keyed by `(trainNumber, departureDate)`.
 */
export function resolveEnrichmentJourneyContext(params: {
  readonly quotaState: RailRadarQuotaState;
  readonly trainNumber: string;
  readonly departureDate: string;
  readonly nowMs?: number;
}): ResolvedEnrichmentJourneyContext | null {
  const nowMs = params.nowMs ?? Date.now();
  const normalizedTrain = params.trainNumber.trim().toUpperCase();
  const liveKey = buildLiveCacheKey(normalizedTrain, params.departureDate);
  const cachedLive = params.quotaState.liveCache.get(liveKey, nowMs);

  if (cachedLive) {
    if (
      cachedLive.trainNumber.trim().toUpperCase() !== normalizedTrain ||
      cachedLive.departureDate !== params.departureDate ||
      cachedLive.isStaticContextOnly
    ) {
      return null;
    }

    const scheduledGeo = cachedLive.routeGeometry?.scheduledRoute;
    if (scheduledGeo && scheduledGeo.trainNumberMatches === false) {
      return null;
    }

    const staticCtxKey = buildStaticRouteContextKey(
      normalizedTrain,
      params.departureDate
    );
    const existingStatic = params.quotaState.staticRouteContextCache.get(
      staticCtxKey,
      nowMs
    );
    if (!existingStatic) {
      saveStaticRouteContextFromLiveJourney(params.quotaState, cachedLive, nowMs);
    }

    return {
      source: "live-cache",
      journey: cachedLive,
      staticContext: existingStatic ?? null,
    };
  }

  const staticKey = buildStaticRouteContextKey(normalizedTrain, params.departureDate);
  const cachedStatic = params.quotaState.staticRouteContextCache.get(staticKey, nowMs);
  if (!cachedStatic) {
    return null;
  }

  if (
    cachedStatic.trainNumber.trim().toUpperCase() !== normalizedTrain ||
    cachedStatic.departureDate !== params.departureDate ||
    cachedStatic.stops.length === 0
  ) {
    return null;
  }

  const expectedStopFp = computeStopSequenceFingerprint(cachedStatic.stops);
  if (cachedStatic.stopSequenceFingerprint !== expectedStopFp) {
    return null;
  }

  let effectiveStaticCtx = cachedStatic;
  if (!cachedStatic.routeGeometry?.scheduledRoute) {
    const cachedRouteGeo = params.quotaState.routeCache.get(
      buildRouteCacheKey(normalizedTrain),
      nowMs
    );
    const fallbackGeo = cachedRouteGeo?.geometry ?? null;
    if (
      cachedRouteGeo &&
      fallbackGeo &&
      cachedRouteGeo.trainNumber.trim().toUpperCase() === normalizedTrain &&
      fallbackGeo.trainNumberMatches &&
      areStopSequencesCompatible(cachedStatic.stops, cachedRouteGeo.stops)
    ) {
      effectiveStaticCtx = {
        ...cachedStatic,
        geometryRevision: computeRouteGeometryRevision(fallbackGeo),
        routeGeometry: {
          scheduledRoute: fallbackGeo,
          diversionSegments: [],
          stationCoordinatesCount: cachedRouteGeo.stops.length,
          hasValidTrackGeometry: true,
          hasSchematicFallback: false,
          hasGeometryGaps: fallbackGeo.hasGeometryGaps,
          isDivertedRoute: false,
          warnings: cachedRouteGeo.warnings,
        },
      };
    }
  }

  if (effectiveStaticCtx.routeGeometry?.scheduledRoute && !effectiveStaticCtx.routeGeometry.scheduledRoute.trainNumberMatches) {
    return null;
  }

  return {
    source: "static-route-context",
    journey: buildStaticOnlyJourneyView(effectiveStaticCtx, nowMs),
    staticContext: effectiveStaticCtx,
  };
}
