import type { GeoCoordinate, LngLatTuple } from "../railradar/types";

export const DISCOVERY_SCHEMA_VERSION = "discovery-v2";
export const DISCOVERY_DEFAULT_RADIUS_METERS = 3_000;
export const DISCOVERY_MAX_RADIUS_METERS = 8_000;
export const DISCOVERY_MAX_SECTION_LENGTH_KM = 20;
export const DISCOVERY_MIN_SECTION_LENGTH_KM = 3;
export const DISCOVERY_DEFAULT_SECTION_LENGTH_KM = 15;

/**
 * Provisional development settings separating server-side Overpass resource limits
 * from client streamed download limits (not measured production capacity guarantees):
 * - Server execution timeout: 25s
 * - Server query memory declaration (`maxsize`): 64 MiB
 * - Client full-response AbortController timeout: 60s
 * - Client streamed response ceiling: 5 MiB
 */
export const DISCOVERY_OVERPASS_QUERY_TIMEOUT_SEC = 25;
export const DISCOVERY_OVERPASS_SERVER_MAX_RAM_BYTES = 64 * 1024 * 1024; // 64 MiB
export const DISCOVERY_CLIENT_DEFAULT_TIMEOUT_MS = 60_000;
export const DISCOVERY_CLIENT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MiB

export type DiscoveryQueryStrategy = "compact-bbox" | "polyline-around";

export type DiscoveryFilterGroup =
  | "all"
  | "nature"
  | "landmarks"
  | "railway"
  | "cities";

export type DiscoveryCategory =
  | "waterbody"
  | "peak_pass"
  | "railway_structure"
  | "landmark"
  | "settlement";

export type DiscoveryRouteRelation =
  | "crosses-route"
  | "along-route"
  | "near-corridor";

export type DiscoveryAlignmentConfidence =
  | "verified-alignment"
  | "crossing-line"
  | "nearby-uncertain"
  | "none";

export type DiscoveryJourneyRelativeStatus =
  | "ahead"
  | "passed"
  | "near-train"
  | "unknown";

export type DiscoveryDataSource =
  | "overpass-live"
  | "overpass-cache"
  | "demo-fixture";

export type DiscoveryErrorCode =
  | "INVALID_QUERY"
  | "DEMO_DISABLED"
  | "FEATURE_DISABLED"
  | "JOURNEY_EXPIRED"
  | "GEOMETRY_UNAVAILABLE"
  | "OVERPASS_DISABLED"
  | "PRODUCTION_PROVIDER_NOT_CONFIGURED"
  | "RATE_LIMITED"
  | "COOLDOWN_ACTIVE"
  | "DEV_BUDGET_EXCEEDED"
  | "CONCURRENCY_LIMIT"
  | "PREFLIGHT_REJECTED"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_ERROR"
  | "RESPONSE_TOO_LARGE"
  | "QUERY_REMARK_INCOMPLETE";

export type OsmElementType = "node" | "way" | "relation";

export interface RawOsmRelationMember {
  readonly type: OsmElementType;
  readonly ref: number;
  readonly role?: string;
  readonly geometry?: readonly { readonly lat: number; readonly lon: number }[];
}

export interface RawOsmElement {
  readonly type: OsmElementType;
  readonly id: number;
  readonly lat?: number;
  readonly lon?: number;
  readonly center?: { readonly lat: number; readonly lon: number };
  readonly bounds?: {
    readonly minlat: number;
    readonly minlon: number;
    readonly maxlat: number;
    readonly maxlon: number;
  };
  readonly geometry?: readonly { readonly lat: number; readonly lon: number }[];
  readonly members?: readonly RawOsmRelationMember[];
  readonly tags?: Readonly<Record<string, string>>;
}

export interface ParsedOverpassPayload {
  readonly elements: readonly RawOsmElement[];
  readonly copyrightNotice: string | null;
  readonly timestampOsmBase: string | null;
  readonly remark: string | null;
  readonly remarkIndicatesFailure: boolean;
  readonly remarkIndicatesIncomplete: boolean;
}

export interface DiscoveredFeatureFacts {
  readonly wikipediaUrl: string | null;
  readonly wikidataUrl: string | null;
  readonly population: number | null;
  readonly heritageDesignation: string | null;
  readonly lengthMeters: number | null;
  readonly bridgeOrTunnelType: string | null;
  readonly waterwayType: string | null;
}

export interface DiscoveredGeoFeature {
  readonly id: string;
  readonly osmType: OsmElementType;
  readonly osmId: number;
  readonly osmUrl: string | null;
  readonly name: string | null;
  readonly displayName: string;
  readonly isUnnamed: boolean;
  readonly filterGroup: Exclude<DiscoveryFilterGroup, "all">;
  readonly category: DiscoveryCategory;
  readonly subcategory: string;
  readonly categoryLabel: string;
  readonly coordinates: GeoCoordinate;
  readonly polylineCoords?: readonly LngLatTuple[];
  readonly routeAssociation: {
    readonly relation: DiscoveryRouteRelation;
    readonly alignmentConfidence: DiscoveryAlignmentConfidence;
    readonly distanceFromRouteKm: number;
    readonly nearestChainageKm: number;
    readonly sectionIndex: number;
    readonly nearestStationCode: string | null;
    readonly nearestStationName: string | null;
    /**
     * Populated ONLY when verified Indian `admin_level=5` district polygon
     * containment is established (respecting outer rings & inner enclave holes).
     * Never inferred from cities, towns, bbox centers, or subdistricts (`admin_level=6`).
     */
    readonly districtName: string | null;
    readonly isAlignmentVerified: boolean;
  };
  readonly journeyStatus: DiscoveryJourneyRelativeStatus;
  readonly elevationMeters: number | null;
  readonly facts: DiscoveredFeatureFacts;
  readonly rankingScore: number;
  readonly source: DiscoveryDataSource;
  readonly isSimulated: boolean;
}

export interface DiscoveryCorridorSection {
  readonly index: number;
  readonly label: string;
  readonly startKm: number;
  readonly endKm: number;
  readonly lengthKm: number;
  readonly segmentIndex: number;
  readonly priorityTag?: "near-train" | "next-halt" | "destination" | null;
  readonly rawPointCount: number;
  readonly simplifiedPointCount: number;
  readonly simplificationToleranceKm: number;
  readonly baseSearchRadiusMeters: number;
  readonly effectiveSearchRadiusMeters: number;
  /** Full unsimplified section polyline in GeoJSON `[lng, lat]` order */
  readonly sectionCoords: readonly LngLatTuple[];
  /** Query polyline in GeoJSON `[lng, lat]` order */
  readonly sampledPolyline: readonly LngLatTuple[];
  /** Overpass `[lat, lng]` order for `(around:...)` strategy comparison */
  readonly overpassPolyline: readonly (readonly [number, number])[];
  /** Tight unpadded section bounds `[minLng, minLat, maxLng, maxLat]` */
  readonly bbox: readonly [number, number, number, number];
  /** Category-padded Overpass search bounds `[southLat, westLng, northLat, eastLng]` */
  readonly overpassPaddedBbox: readonly [number, number, number, number];
}

export interface DiscoveryPreflightResult {
  readonly approved: boolean;
  readonly strategy: DiscoveryQueryStrategy;
  readonly reason: string | null;
  readonly vertexCount: number;
  readonly unionClauseCount: number;
  readonly corridorLengthKm: number;
  readonly effectiveRadiusMeters: number;
  readonly simplificationToleranceKm: number;
  readonly bboxSpanDegrees: number;
  readonly bboxWidthKm: number;
  readonly bboxHeightKm: number;
  readonly bboxAreaKm2: number;
  readonly estimatedPayloadBytes: number;
}

export interface DiscoveryPipelineDiagnostics {
  readonly strategyUsed: DiscoveryQueryStrategy;
  readonly rawElementCount: number;
  readonly normalizedCandidateCount: number;
  readonly acceptedCount: number;
  readonly rejectedCount: number;
  readonly rejectionBreakdown: {
    readonly outOfSection: number;
    readonly outOfCategoryRadius: number;
    readonly misalignedRailStructure: number;
    readonly unclassifiedOrInvalid: number;
  };
  readonly dedupedMergedCount: number;
  readonly queryBytes: number;
}

export interface DiscoveryCoverageInfo {
  readonly queriedLengthKm: number;
  readonly totalRouteLengthKm: number;
  readonly coveredStartKm: number;
  readonly coveredEndKm: number;
  readonly coverageMode:
    | "section"
    | "full-corridor"
    | "demo-section";
  readonly activeSectionIndex: number;
  readonly sections: readonly DiscoveryCorridorSection[];
  readonly hasGeometryGaps: boolean;
  readonly isDivertedRoute: boolean;
  readonly isPartialOrTruncated: boolean;
  readonly remarks: readonly string[];
  readonly telemetryBasis: "reliable" | "stale-or-uncertain" | "unavailable";
  readonly preflight: DiscoveryPreflightResult;
}

export interface JourneyDiscoveryResponse {
  readonly trainNumber: string;
  readonly trainName: string;
  readonly departureDate: string;
  readonly provider: "openstreetmap-overpass";
  readonly providerEndpointLabel: string;
  readonly attribution: {
    readonly requiredText: "© OpenStreetMap contributors";
    readonly copyrightUrl: "https://www.openstreetmap.org/copyright";
    readonly licenseName: "ODbL";
    readonly separatedFromRailRadar: true;
  };
  readonly geometryFingerprint: string;
  readonly generatedAtIso: string;
  readonly osmDataTimestampIso: string | null;
  readonly cached: boolean;
  readonly isSimulated: boolean;
  readonly isMixedVerification: boolean;
  readonly testGeometryNote: string | null;
  readonly categoryCounts: {
    readonly all: number;
    readonly nature: number;
    readonly landmarks: number;
    readonly railway: number;
    readonly cities: number;
  };
  readonly coverage: DiscoveryCoverageInfo;
  readonly diagnostics: DiscoveryPipelineDiagnostics;
  readonly features: readonly DiscoveredGeoFeature[];
}
