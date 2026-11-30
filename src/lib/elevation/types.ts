import type { TrainJourneyResponse, ValidatedRouteGeometry } from "../railradar/types";

export type ElevationDatasetId = "COP90";
export type ElevationSamplingMethod = "bilinear" | "nearest";
export type ElevationDataKind = "sampled" | "nodata" | "out-of-bounds";

export const ELEVATION_ALGORITHM_VERSION = "v1";
export const DEFAULT_SAMPLING_INTERVAL_KM = 1.0;
export const MAX_ELEVATION_SAMPLES = 2500;
export const DEFAULT_MAX_RASTER_REQUESTS_PER_PROFILE = 12;
export const DEFAULT_MAX_CELL_RASTER_MEMORY_BYTES = 16 * 1024 * 1024; // 16 MB
export const DEFAULT_MAX_PROFILE_MEMORY_BYTES = 48 * 1024 * 1024; // 48 MB
export const DEFAULT_MAX_RESPONSE_BYTES = 24 * 1024 * 1024; // 24 MB
export const DEFAULT_SUBSTANTIAL_INCOMPLETE_THRESHOLD_PERCENT = 50;

export type ElevationErrorCode =
  | "INVALID_QUERY"
  | "DEMO_DISABLED"
  | "FEATURE_DISABLED"
  | "MISSING_GEOMETRY"
  | "JOURNEY_GEOMETRY_EXPIRED"
  | "MISSING_CREDENTIALS"
  | "COMMERCIAL_DISABLED"
  | "PROVIDER_AUTH_ERROR"
  | "PROVIDER_QUOTA_EXCEEDED"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_ERROR"
  | "BUDGET_EXCEEDED"
  | "MEMORY_BUDGET_EXCEEDED"
  | "UNSUPPORTED_RASTER_FORMAT"
  | "INVALID_RASTER_METADATA"
  | "NODATA_ONLY";

export interface ElevationSamplePoint {
  readonly index: number;
  readonly segmentIndex: number;
  readonly lng: number;
  readonly lat: number;
  /** Cumulative distance in km along the validated route geometry (distinct from railway chainage). */
  readonly chainageKm: number;
  readonly elevationMeters: number | null;
  readonly dataKind: ElevationDataKind;
  readonly isOrigin?: boolean;
  readonly isDestination?: boolean;
}

export interface ElevationStationAnchor {
  readonly key: string;
  readonly sequence: number;
  readonly stationCode: string;
  readonly stationName: string;
  readonly isHalt: boolean;
  readonly chainageKm: number;
  readonly elevationMeters: number | null;
}

export interface ElevationHighlightPoint {
  readonly index: number;
  readonly chainageKm: number;
  readonly elevationMeters: number;
  readonly lng: number;
  readonly lat: number;
}

export interface ElevationStats {
  readonly totalGeometryKm: number;
  readonly coveredGeometryKm: number | null;
  readonly remainingGeometryKm: number | null;
  readonly trainChainageKm: number | null;
  readonly trainPositionKind: "provider-reported" | "estimated" | "last-reported" | "completed" | "unavailable";
  readonly trainPositionElevationMeters: number | null;
  readonly sampleCount: number;
  readonly validSampleCount: number;
  readonly missingSampleCount: number;
  readonly coveragePercent: number | null;
  readonly isSubstantiallyIncomplete: boolean;
  readonly highestSample: ElevationHighlightPoint | null;
  readonly lowestSample: ElevationHighlightPoint | null;
  readonly highestCoveredElevationMeters: number | null;
  readonly highestRemainingElevationMeters: number | null;
  readonly originElevationMeters: number | null;
  readonly destinationElevationMeters: number | null;
  readonly originDestinationDeltaMeters: number | null;
}

export interface ElevationProfileResponse {
  readonly trainNumber: string;
  readonly departureDate: string;
  readonly geometryRevision: string;
  readonly dataset: ElevationDatasetId;
  readonly datasetLabel: string;
  readonly resolutionApproxLabel: string;
  readonly samplingIntervalKm: number;
  readonly samplingAlgorithmVersion: string;
  readonly samplingMethod: ElevationSamplingMethod;
  readonly verticalDatum: string;
  readonly attribution: string;
  readonly explanationNote: string;
  readonly isSimulated: boolean;
  readonly isPartial: boolean;
  readonly requestCountUsed: number;
  readonly estimatedRasterMemoryBytes: number;
  readonly warnings: readonly string[];
  readonly samples: readonly ElevationSamplePoint[];
  readonly stationAnchors: readonly ElevationStationAnchor[];
  readonly stats: ElevationStats;
  readonly cached: boolean;
}

export interface SampledCorridorPoint {
  readonly index: number;
  readonly segmentIndex: number;
  readonly lng: number;
  readonly lat: number;
  readonly chainageKm: number;
  readonly isOrigin: boolean;
  readonly isDestination: boolean;
}

export interface SampledCorridorResult {
  readonly geometry: ValidatedRouteGeometry;
  readonly geometryRevision: string;
  readonly totalGeometryKm: number;
  readonly samplingIntervalKm: number;
  readonly points: readonly SampledCorridorPoint[];
  readonly stationAnchors: readonly ElevationStationAnchor[];
  readonly trainChainageKm: number | null;
  readonly hasDisconnectedGaps: boolean;
}

export interface DecodedGeoTiffRaster {
  readonly width: number;
  readonly height: number;
  readonly originX: number;
  readonly originY: number;
  readonly resX: number;
  readonly resY: number;
  readonly pixelIsArea: boolean;
  readonly bounds: readonly [number, number, number, number];
  readonly crsCode: number | null;
  readonly verticalDatum: string;
  readonly noDataValue: number | null;
  readonly data: ArrayLike<number>;
}

export interface RasterTileCell {
  readonly id: string;
  readonly south: number;
  readonly north: number;
  readonly west: number;
  readonly east: number;
  readonly pointIndices: readonly number[];
  readonly estimatedPixels: number;
  readonly estimatedBytes: number;
}

export interface SelectedElevationMapSample {
  readonly index: number;
  readonly lng: number;
  readonly lat: number;
  readonly chainageKm: number;
  readonly elevationMeters: number | null;
  readonly isSimulated: boolean;
}

export interface ElevationFetchContext {
  readonly journey: TrainJourneyResponse;
}
