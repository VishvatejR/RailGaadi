/**
 * Normalized train search result returned by `/api/trains/search`.
 * Train numbers are always preserved as strings (e.g. "02951", "12951").
 */
export interface TrainSearchResult {
  readonly number: string;
  readonly name: string;
  readonly originCode: string | null;
  readonly originName: string | null;
  readonly destinationCode: string | null;
  readonly destinationName: string | null;
  readonly runDays?: readonly string[] | null;
}

export interface TrainSearchResponse {
  readonly query: string;
  readonly results: readonly TrainSearchResult[];
  readonly totalCount: number;
  readonly cached: boolean;
}

export type TrainSearchErrorCode =
  | "INVALID_QUERY"
  | "INVALID_TRAIN_NUMBER"
  | "INVALID_DATE"
  | "DEMO_DISABLED"
  | "FEATURE_DISABLED"
  | "TRAIN_NOT_FOUND"
  | "TRAIN_NOT_RUNNING"
  | "HISTORICAL_NOT_INCLUDED"
  | "LIVE_DATA_UNAVAILABLE"
  | "RATE_LIMITED"
  | "BUDGET_EXCEEDED"
  | "QUOTA_EXCEEDED"
  | "UPSTREAM_AUTH_ERROR"
  | "UPSTREAM_TIMEOUT"
  | "UPSTREAM_ERROR"
  | "INVALID_UPSTREAM_RESPONSE"
  | "CONFIG_ERROR";

export interface TrainRunCandidate {
  readonly journeyDate: string;
  readonly scheduledStart: string | null;
  readonly scheduledEnd: string | null;
  readonly phase: string | null;
  readonly source: string | null;
  readonly delayMinutes: number | null;
  readonly lastUpdatedAt: string | null;
}

export interface TrainNotRunningDetails {
  readonly trainNumber: string | null;
  readonly requestedDate: string | null;
  readonly runDays: readonly string[];
  readonly candidates: readonly TrainRunCandidate[];
}

export interface TrainSearchErrorResponse {
  readonly error: {
    readonly code: TrainSearchErrorCode;
    readonly message: string;
    readonly retryAfterSeconds?: number;
    readonly details?: TrainNotRunningDetails;
  };
}

export type JourneyRunStatus = "running" | "not-started" | "completed" | "cancelled";
export type TrackingMode = "real-time" | "simulated" | "none";
export type TimeProvenance = "observed" | "predicted" | "scheduled";
export type StationTimelineState = "passed" | "current" | "upcoming" | "skipped";
export type ObservationFreshnessTier = "recent" | "stale" | "outdated" | "unknown";

/**
 * Validated WGS84 coordinate tuple in GeoJSON order `[longitude, latitude]`.
 */
export type LngLatTuple = readonly [number, number];

export interface GeoCoordinate {
  readonly lng: number;
  readonly lat: number;
}

export type RouteGeometrySource =
  | "provider-live"
  | "provider-route"
  | "diversion-overlay"
  | "demo"
  | "schematic-fallback"
  | "none";

export type RouteGeometryScope =
  | "scheduled"
  | "diverted"
  | "mixed"
  | "schematic"
  | "none";

export interface ValidatedRouteGeometry {
  readonly type: "LineString" | "MultiLineString";
  readonly coordinates: readonly LngLatTuple[] | readonly (readonly LngLatTuple[])[];
  readonly segmentCount: number;
  readonly pointCount: number;
  readonly hasGeometryGaps: boolean;
  readonly source: RouteGeometrySource;
  readonly scope: RouteGeometryScope;
  readonly isDivertedRoute: boolean;
  readonly trainNumberMatches: boolean;
}

export interface DiversionSegmentGeometry {
  readonly fromStationCode: string | null;
  readonly toStationCode: string | null;
  readonly skippedStationCodes: readonly string[];
  readonly divertedStationCodes: readonly string[];
  readonly geometry: ValidatedRouteGeometry | null;
  readonly bypassedGeometry: ValidatedRouteGeometry | null;
}

export interface JourneyRouteGeometry {
  readonly scheduledRoute: ValidatedRouteGeometry | null;
  readonly diversionSegments: readonly DiversionSegmentGeometry[];
  readonly stationCoordinatesCount: number;
  readonly hasValidTrackGeometry: boolean;
  readonly hasSchematicFallback: boolean;
  readonly hasGeometryGaps: boolean;
  readonly isDivertedRoute: boolean;
  readonly warnings: readonly string[];
}

export interface RouteStopCoordinate {
  readonly sequence: number;
  readonly stationCode: string;
  readonly stationName: string;
  readonly coordinates: GeoCoordinate | null;
}

export interface TrainRouteGeometryResponse {
  readonly trainNumber: string;
  readonly geometry: ValidatedRouteGeometry | null;
  readonly stops: readonly RouteStopCoordinate[];
  readonly warnings: readonly string[];
  readonly cached: boolean;
}

export interface StationEndpointRef {
  readonly code: string;
  readonly name: string;
}

export interface JourneyHaltSummary {
  readonly stationCode: string;
  readonly stationName: string;
  readonly sequence: number;
  readonly distanceKm: number | null;
  readonly scheduledTime: string | null;
  readonly estimatedOrActualTime: string | null;
  readonly provenance: TimeProvenance | null;
  readonly delayMinutes: number | null;
  readonly platform: string | null;
}

export interface JourneyExceptionItem {
  readonly type:
    | "CANCELLED"
    | "PARTIALLY_CANCELLED"
    | "DIVERTED"
    | "RESCHEDULED"
    | "UNKNOWN";
  readonly message: string;
  readonly cancelledStationCodes: readonly string[];
}

export interface JourneyStop {
  readonly sequence: number;
  readonly stationCode: string;
  readonly stationName: string;
  readonly isHalt: boolean;
  readonly state: StationTimelineState;
  readonly rawStatus: string;
  readonly scheduledArrival: string | null;
  readonly scheduledDeparture: string | null;
  readonly arrivalDay: number | null;
  readonly departureDay: number | null;
  readonly actualOrEstimatedArrival: string | null;
  readonly actualOrEstimatedDeparture: string | null;
  readonly provenance: TimeProvenance | null;
  readonly delayArrivalMinutes: number | null;
  readonly delayDepartureMinutes: number | null;
  readonly platform: string | null;
  readonly distanceKm: number | null;
  readonly coordinates: GeoCoordinate | null;
  readonly isOrigin: boolean;
  readonly isDestination: boolean;
  readonly isDiverted: boolean;
  readonly skipReason: "cancelled" | "diverted" | null;
}

export interface JourneyProgress {
  readonly distanceCoveredKm: number | null;
  readonly distanceRemainingKm: number | null;
  readonly totalDistanceKm: number | null;
  readonly completionPercent: number | null;
  readonly currentPositionLabel: string | null;
  readonly currentStationCode: string | null;
  readonly currentStationName: string | null;
  readonly currentSequence: number | null;
  readonly currentPositionStatus: "at-station" | "departed" | null;
  readonly speedKmh: number | null;
  readonly coordinates: GeoCoordinate | null;
  readonly distanceFromLastStationKm: number | null;
  readonly segmentProgress: number | null;
  readonly bearingDegrees: number | null;
  readonly isDivertedLocation: boolean;
}

export interface JourneyPollingConfig {
  readonly enabled: boolean;
  readonly intervalMs: number | null;
  readonly manualRefreshCooldownMs: number;
}

export interface StaticRouteContextStop {
  readonly sequence: number;
  readonly stationCode: string;
  readonly stationName: string;
  readonly isHalt: boolean;
  readonly scheduledArrival: string | null;
  readonly scheduledDeparture: string | null;
  readonly arrivalDay: number | null;
  readonly departureDay: number | null;
  readonly distanceKm: number | null;
  readonly coordinates: GeoCoordinate | null;
  readonly isOrigin: boolean;
  readonly isDestination: boolean;
}

export type StaticRouteStatusHint =
  | "cancelled"
  | "partially-cancelled"
  | "diverted"
  | "completed"
  | "scheduled-or-active";

export interface StaticRouteOperationalRestriction {
  readonly kind: StaticRouteStatusHint | "uncertain";
  readonly observedAtIso: string | null;
  readonly summary: string | null;
  readonly isFullCancellation: boolean;
  readonly isPartialCancellation: boolean;
  readonly isDiverted: boolean;
  readonly cancelledStopSequences: readonly number[];
  readonly divertedStopSequences: readonly number[];
  readonly exceptions: readonly JourneyExceptionItem[];
}

export interface StaticRouteContext {
  readonly trainNumber: string;
  readonly trainName: string;
  readonly trainType: string | null;
  readonly trainCategory: string | null;
  readonly departureDate: string;
  readonly origin: StationEndpointRef;
  readonly destination: StationEndpointRef;
  readonly runDays: readonly string[];
  readonly stopSequenceFingerprint: string;
  readonly geometryRevision: string | null;
  readonly stops: readonly StaticRouteContextStop[];
  readonly routeGeometry: JourneyRouteGeometry | null;
  readonly statusHint: StaticRouteStatusHint;
  readonly operationalRestriction: StaticRouteOperationalRestriction;
  readonly source: "live-derived";
  readonly retrievedAtIso: string;
  readonly expiresAtIso: string;
}

export interface TrainJourneyResponse {
  readonly trainNumber: string;
  readonly trainName: string;
  readonly trainType: string | null;
  readonly trainCategory: string | null;
  readonly origin: StationEndpointRef;
  readonly destination: StationEndpointRef;
  readonly departureDate: string;
  readonly runDays: readonly string[];
  readonly status: JourneyRunStatus;
  readonly isLive: boolean;
  readonly trackingMode: TrackingMode;
  readonly delayMinutes: number | null;
  readonly lastUpdatedAt: string | null;
  readonly evaluatedAt: string;
  readonly freshnessTier: ObservationFreshnessTier;
  readonly observationAgeSeconds: number | null;
  readonly isStale: boolean;
  readonly staleAgeMinutes: number | null;
  readonly progress: JourneyProgress;
  readonly previousHalt: JourneyHaltSummary | null;
  readonly nextHalt: JourneyHaltSummary | null;
  readonly destinationStop: JourneyHaltSummary | null;
  readonly exceptions: readonly JourneyExceptionItem[];
  readonly stops: readonly JourneyStop[];
  readonly routeGeometry: JourneyRouteGeometry | null;
  readonly cached: boolean;
  readonly polling: JourneyPollingConfig;
  readonly isDemo?: boolean;
  readonly isStaticContextOnly?: boolean;
  readonly staticContextNotice?: string | null;
}
