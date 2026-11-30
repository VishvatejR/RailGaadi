import { fromArrayBuffer } from "geotiff";
import {
  DEFAULT_MAX_CELL_RASTER_MEMORY_BYTES,
  DEFAULT_MAX_RESPONSE_BYTES,
  type DecodedGeoTiffRaster,
  type ElevationSamplingMethod,
} from "./types";

const MAX_RASTER_PIXELS = 4_000_000;
const SUPPORTED_GEOGRAPHIC_CRS_CODES = new Set<number>([4326]); // WGS 84 geographic degrees
const SUPPORTED_LINEAR_VERTICAL_UNIT_CODES = new Set<number>([9001]); // metres

export class ElevationRasterError extends Error {
  readonly code: "UNSUPPORTED_RASTER_FORMAT" | "INVALID_RASTER_METADATA" | "MEMORY_BUDGET_EXCEEDED";

  constructor(
    code: "UNSUPPORTED_RASTER_FORMAT" | "INVALID_RASTER_METADATA" | "MEMORY_BUDGET_EXCEEDED",
    message: string
  ) {
    super(message);
    this.name = "ElevationRasterError";
    this.code = code;
  }
}

function hasTiffMagicHeader(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 8) {
    return false;
  }
  const bytes = new Uint8Array(buffer, 0, 4);
  // Little-endian TIFF (II 42) or Big-endian TIFF (MM 42)
  const isLittleEndian =
    bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00;
  const isBigEndian =
    bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a;
  return isLittleEndian || isBigEndian;
}

function resolveVerticalDatumLabel(geoKeys: Record<string, unknown> | null): string {
  const verticalCode =
    typeof geoKeys?.VerticalCSTypeGeoKey === "number"
      ? geoKeys.VerticalCSTypeGeoKey
      : null;

  if (verticalCode === 3855) {
    return "EGM2008 geoid (EPSG:3855, metres)";
  }
  if (verticalCode === 5773) {
    return "EGM96 geoid (EPSG:5773, metres)";
  }
  if (verticalCode === 5030) {
    return "WGS 84 ellipsoidal height (EPSG:5030, metres)";
  }
  if (verticalCode !== null) {
    return `Vertical EPSG:${verticalCode} (metres)`;
  }

  return "EGM2008 geoid (COP90 specification, metres)";
}

function validateGeoKeys(geoKeys: Record<string, unknown> | null): {
  readonly crsCode: number | null;
  readonly verticalDatum: string;
  readonly pixelIsAreaFromKey: boolean | null;
} {
  if (geoKeys) {
    const projectedCode =
      typeof geoKeys.ProjectedCSTypeGeoKey === "number"
        ? geoKeys.ProjectedCSTypeGeoKey
        : null;
    if (projectedCode !== null && projectedCode !== 32767) {
      throw new ElevationRasterError(
        "UNSUPPORTED_RASTER_FORMAT",
        `Projected GeoTIFF CRS EPSG:${projectedCode} is unsupported; expected WGS 84 geographic degrees.`
      );
    }

    const modelType =
      typeof geoKeys.GTModelTypeGeoKey === "number" ? geoKeys.GTModelTypeGeoKey : null;
    if (modelType !== null && modelType !== 2) {
      throw new ElevationRasterError(
        "UNSUPPORTED_RASTER_FORMAT",
        `Unsupported GeoTIFF model type (${modelType}); expected geographic coordinate system.`
      );
    }

    const geoCode =
      typeof geoKeys.GeographicTypeGeoKey === "number"
        ? geoKeys.GeographicTypeGeoKey
        : null;
    if (geoCode !== null && !SUPPORTED_GEOGRAPHIC_CRS_CODES.has(geoCode)) {
      throw new ElevationRasterError(
        "UNSUPPORTED_RASTER_FORMAT",
        `Unsupported geographic CRS EPSG:${geoCode}; expected WGS 84 (EPSG:4326).`
      );
    }

    const verticalUnits =
      typeof geoKeys.VerticalUnitsGeoKey === "number"
        ? geoKeys.VerticalUnitsGeoKey
        : null;
    if (
      verticalUnits !== null &&
      !SUPPORTED_LINEAR_VERTICAL_UNIT_CODES.has(verticalUnits)
    ) {
      throw new ElevationRasterError(
        "UNSUPPORTED_RASTER_FORMAT",
        `Unsupported vertical elevation units (${verticalUnits}); expected metres (9001).`
      );
    }

    const angularUnits =
      typeof geoKeys.GeogAngularUnitsGeoKey === "number"
        ? geoKeys.GeogAngularUnitsGeoKey
        : null;
    if (angularUnits !== null && angularUnits !== 9102) {
      throw new ElevationRasterError(
        "UNSUPPORTED_RASTER_FORMAT",
        `Unsupported angular units (${angularUnits}); expected decimal degrees (9102).`
      );
    }

    const rasterType =
      typeof geoKeys.GTRasterTypeGeoKey === "number"
        ? geoKeys.GTRasterTypeGeoKey
        : null;
    const pixelIsAreaFromKey =
      rasterType === 1 ? true : rasterType === 2 ? false : null;

    return {
      crsCode: geoCode ?? 4326,
      verticalDatum: resolveVerticalDatumLabel(geoKeys),
      pixelIsAreaFromKey,
    };
  }

  throw new ElevationRasterError(
    "INVALID_RASTER_METADATA",
    "GeoTIFF header is missing GeoKey coordinate reference metadata."
  );
}

/**
 * Validates raw GeoTIFF bytes, CRS/vertical metadata, pixel dimensions, NoData values,
 * and affine transform orientation before decoding elevation rasters.
 */
export async function decodeAndValidateGeoTiff(
  arrayBuffer: ArrayBuffer,
  options?: {
    readonly maxResponseBytes?: number;
    readonly maxCellMemoryBytes?: number;
  }
): Promise<DecodedGeoTiffRaster> {
  const maxBytes = options?.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const maxCellMemoryBytes =
    options?.maxCellMemoryBytes ?? DEFAULT_MAX_CELL_RASTER_MEMORY_BYTES;
  if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength === 0) {
    throw new ElevationRasterError(
      "INVALID_RASTER_METADATA",
      "DEM response body was empty."
    );
  }
  if (arrayBuffer.byteLength > maxBytes) {
    throw new ElevationRasterError(
      "UNSUPPORTED_RASTER_FORMAT",
      `DEM raster payload (${arrayBuffer.byteLength} bytes) exceeds maximum response limit.`
    );
  }
  if (!hasTiffMagicHeader(arrayBuffer)) {
    throw new ElevationRasterError(
      "UNSUPPORTED_RASTER_FORMAT",
      "Provider response did not contain a valid GeoTIFF binary header."
    );
  }

  let tiff;
  try {
    tiff = await fromArrayBuffer(arrayBuffer);
  } catch {
    throw new ElevationRasterError(
      "UNSUPPORTED_RASTER_FORMAT",
      "Unable to parse binary GeoTIFF container."
    );
  }

  const image = await tiff.getImage(0);
  const width = image.getWidth();
  const height = image.getHeight();
  const samplesPerPixel = image.getSamplesPerPixel();

  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new ElevationRasterError(
      "INVALID_RASTER_METADATA",
      "GeoTIFF raster has invalid pixel dimensions."
    );
  }
  if (width * height > MAX_RASTER_PIXELS) {
    throw new ElevationRasterError(
      "UNSUPPORTED_RASTER_FORMAT",
      `GeoTIFF dimensions (${width}x${height}) exceed safety pixel ceiling.`
    );
  }
  if (samplesPerPixel !== 1) {
    throw new ElevationRasterError(
      "UNSUPPORTED_RASTER_FORMAT",
      `Expected single-band elevation raster, received ${samplesPerPixel} bands.`
    );
  }

  const geoKeys = image.getGeoKeys() as Record<string, unknown> | null;
  const { crsCode, verticalDatum, pixelIsAreaFromKey } = validateGeoKeys(geoKeys);

  let origin: number[];
  let resolution: number[];
  let boundingBox: number[];
  try {
    origin = image.getOrigin();
    resolution = image.getResolution();
    boundingBox = image.getBoundingBox();
  } catch {
    throw new ElevationRasterError(
      "INVALID_RASTER_METADATA",
      "GeoTIFF image is missing affine tiepoint or pixel scale metadata."
    );
  }

  const originX = origin[0];
  const originY = origin[1];
  const resX = resolution[0];
  const resY = resolution[1];

  if (
    originX === undefined ||
    originY === undefined ||
    resX === undefined ||
    resY === undefined ||
    !Number.isFinite(originX) ||
    !Number.isFinite(originY) ||
    !Number.isFinite(resX) ||
    !Number.isFinite(resY) ||
    resX === 0 ||
    resY === 0
  ) {
    throw new ElevationRasterError(
      "INVALID_RASTER_METADATA",
      "GeoTIFF affine transform resolution or origin values are invalid."
    );
  }

  if (
    boundingBox.length !== 4 ||
    boundingBox.some((coord) => typeof coord !== "number" || !Number.isFinite(coord)) ||
    boundingBox[0]! < -180.5 ||
    boundingBox[2]! > 180.5 ||
    boundingBox[1]! < -90.5 ||
    boundingBox[3]! > 90.5
  ) {
    throw new ElevationRasterError(
      "INVALID_RASTER_METADATA",
      "GeoTIFF geographic bounding box falls outside valid WGS 84 bounds."
    );
  }

  const pixelIsArea =
    pixelIsAreaFromKey !== null
      ? pixelIsAreaFromKey
      : typeof image.pixelIsArea === "function"
        ? image.pixelIsArea()
        : true;

  const rawNoData =
    typeof image.getGDALNoData === "function" ? image.getGDALNoData() : null;
  const noDataValue =
    typeof rawNoData === "number" && Number.isFinite(rawNoData) ? rawNoData : null;

  const bytesPerPixel =
    typeof image.getBytesPerPixel === "function" &&
    Number.isFinite(image.getBytesPerPixel()) &&
    image.getBytesPerPixel() > 0
      ? image.getBytesPerPixel()
      : 4;
  const estimatedDecodedBytes = width * height * bytesPerPixel;
  if (estimatedDecodedBytes > maxCellMemoryBytes) {
    throw new ElevationRasterError(
      "MEMORY_BUDGET_EXCEEDED",
      `Estimated decoded GeoTIFF array size (${Math.round(estimatedDecodedBytes / (1024 * 1024))} MB) exceeds cell memory limit.`
    );
  }

  const raster = await image.readRasters({ interleave: true });
  if (!raster || raster.length !== width * height) {
    throw new ElevationRasterError(
      "INVALID_RASTER_METADATA",
      "Decoded raster length does not match image width and height."
    );
  }

  return {
    width,
    height,
    originX,
    originY,
    resX,
    resY,
    pixelIsArea,
    bounds: [boundingBox[0]!, boundingBox[1]!, boundingBox[2]!, boundingBox[3]!],
    crsCode,
    verticalDatum,
    noDataValue,
    data: raster,
  };
}

function isValidRasterValue(value: number | undefined, noDataValue: number | null): value is number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return false;
  }
  if (noDataValue !== null && value === noDataValue) {
    return false;
  }
  // Reject extreme uninitialized IEEE float/int sentinel artifacts beyond Earth bounds.
  if (value < -12000 || value > 10000) {
    return false;
  }
  return true;
}

/**
 * Converts geographic `[lng, lat]` WGS 84 coordinates into fractional pixel coordinates
 * honoring both `PixelIsArea` vs `PixelIsPoint` conventions and raster axis sign orientation.
 */
export function geoCoordToFractionalPixel(
  raster: Pick<
    DecodedGeoTiffRaster,
    "originX" | "originY" | "resX" | "resY" | "pixelIsArea"
  >,
  lng: number,
  lat: number
): { readonly col: number; readonly row: number } {
  const centerOffset = raster.pixelIsArea ? 0.5 : 0;
  const col = (lng - raster.originX) / raster.resX - centerOffset;
  const row = (lat - raster.originY) / raster.resY - centerOffset;
  return { col, row };
}

/**
 * Samples terrain elevation in metres from a decoded GeoTIFF using documented
 * bilinear interpolation (falling back to nearest valid pixel only if edge/NoData borders
 * prevent 4-corner bilinear interpolation). Preserves 0m and negative values; returns null for NoData.
 */
export function sampleRasterElevation(
  raster: DecodedGeoTiffRaster,
  lng: number,
  lat: number,
  method: ElevationSamplingMethod = "bilinear"
): { readonly elevationMeters: number | null; readonly inBounds: boolean } {
  if (
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    lng < -180 ||
    lng > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    return { elevationMeters: null, inBounds: false };
  }

  const [minX, minY, maxX, maxY] = raster.bounds;
  if (lng < minX || lng > maxX || lat < minY || lat > maxY) {
    return { elevationMeters: null, inBounds: false };
  }

  const { col, row } = geoCoordToFractionalPixel(raster, lng, lat);

  // Clamp tiny floating-point edge overhang strictly inside valid bounding extent.
  const clampedCol = Math.max(0, Math.min(raster.width - 1, col));
  const clampedRow = Math.max(0, Math.min(raster.height - 1, row));

  if (method === "nearest") {
    const c = Math.round(clampedCol);
    const r = Math.round(clampedRow);
    const val = raster.data[r * raster.width + c];
    return {
      elevationMeters: isValidRasterValue(val, raster.noDataValue) ? Math.round(val) : null,
      inBounds: true,
    };
  }

  const c0 = Math.floor(clampedCol);
  const r0 = Math.floor(clampedRow);
  const c1 = Math.min(raster.width - 1, c0 + 1);
  const r1 = Math.min(raster.height - 1, r0 + 1);

  const v00 = raster.data[r0 * raster.width + c0];
  const v10 = raster.data[r0 * raster.width + c1];
  const v01 = raster.data[r1 * raster.width + c0];
  const v11 = raster.data[r1 * raster.width + c1];

  if (
    isValidRasterValue(v00, raster.noDataValue) &&
    isValidRasterValue(v10, raster.noDataValue) &&
    isValidRasterValue(v01, raster.noDataValue) &&
    isValidRasterValue(v11, raster.noDataValue)
  ) {
    const fc = clampedCol - c0;
    const fr = clampedRow - r0;
    const top = v00 * (1 - fc) + v10 * fc;
    const bottom = v01 * (1 - fc) + v11 * fc;
    const interpolated = top * (1 - fr) + bottom * fr;
    return {
      elevationMeters: Math.round(interpolated),
      inBounds: true,
    };
  }

  // If neighboring corners hit NoData, inspect the nearest pixel center strictly;
  // do NOT smear across invalid/NoData pixels.
  const nc = Math.round(clampedCol);
  const nr = Math.round(clampedRow);
  const nearestVal = raster.data[nr * raster.width + nc];
  return {
    elevationMeters: isValidRasterValue(nearestVal, raster.noDataValue)
      ? Math.round(nearestVal)
      : null,
    inBounds: true,
  };
}
