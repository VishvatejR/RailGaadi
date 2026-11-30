import {
  DEFAULT_MAX_CELL_RASTER_MEMORY_BYTES,
  DEFAULT_MAX_PROFILE_MEMORY_BYTES,
  DEFAULT_MAX_RASTER_REQUESTS_PER_PROFILE,
  type RasterTileCell,
  type SampledCorridorPoint,
} from "./types";

const COP90_DEGREES_PER_PIXEL = 3 / 3600; // ~90m (3 arc-seconds)
const CELL_PADDING_DEGREES = 0.002; // ~2 pixel padding for clean bilinear edge sampling
const BYTES_PER_FLOAT32_PIXEL = 4;
const CANDIDATE_CELL_SPANS_DEG = [0.25, 0.5, 0.75, 1.0, 1.5] as const;

export class ElevationBudgetError extends Error {
  readonly code: "BUDGET_EXCEEDED" | "MEMORY_BUDGET_EXCEEDED";

  constructor(code: "BUDGET_EXCEEDED" | "MEMORY_BUDGET_EXCEEDED", message: string) {
    super(message);
    this.name = "ElevationBudgetError";
    this.code = code;
  }
}

export interface CellPartitionPlan {
  readonly cells: readonly RasterTileCell[];
  readonly cellSpanDegrees: number;
  readonly totalEstimatedBytes: number;
}

function buildCellsForSpan(
  points: readonly SampledCorridorPoint[],
  spanDeg: number
): CellPartitionPlan {
  const cellMap = new Map<
    string,
    {
      indices: number[];
      minLat: number;
      maxLat: number;
      minLng: number;
      maxLng: number;
    }
  >();

  for (const pt of points) {
    const gx = Math.floor(pt.lng / spanDeg);
    const gy = Math.floor(pt.lat / spanDeg);
    const id = `${spanDeg}:${gx}:${gy}`;
    let entry = cellMap.get(id);
    if (!entry) {
      entry = {
        indices: [],
        minLat: pt.lat,
        maxLat: pt.lat,
        minLng: pt.lng,
        maxLng: pt.lng,
      };
      cellMap.set(id, entry);
    }
    entry.indices.push(pt.index);
    if (pt.lat < entry.minLat) entry.minLat = pt.lat;
    if (pt.lat > entry.maxLat) entry.maxLat = pt.lat;
    if (pt.lng < entry.minLng) entry.minLng = pt.lng;
    if (pt.lng > entry.maxLng) entry.maxLng = pt.lng;
  }

  const cells: RasterTileCell[] = [];
  let totalEstimatedBytes = 0;

  for (const [id, entry] of cellMap.entries()) {
    // Request ONLY the tight sub-bounding-box covering points inside this cell (+2px margin)
    // rather than an oversized full grid block, keeping raster downloads compact.
    const south = Math.max(-90, entry.minLat - CELL_PADDING_DEGREES);
    const north = Math.min(90, entry.maxLat + CELL_PADDING_DEGREES);
    const west = Math.max(-180, entry.minLng - CELL_PADDING_DEGREES);
    const east = Math.min(180, entry.maxLng + CELL_PADDING_DEGREES);

    const pxW = Math.max(4, Math.ceil((east - west) / COP90_DEGREES_PER_PIXEL));
    const pxH = Math.max(4, Math.ceil((north - south) / COP90_DEGREES_PER_PIXEL));
    const estimatedPixels = pxW * pxH;
    const estimatedBytes = estimatedPixels * BYTES_PER_FLOAT32_PIXEL;

    totalEstimatedBytes += estimatedBytes;
    cells.push({
      id,
      south,
      north,
      west,
      east,
      pointIndices: entry.indices,
      estimatedPixels,
      estimatedBytes,
    });
  }

  return {
    cells,
    cellSpanDegrees: spanDeg,
    totalEstimatedBytes,
  };
}

/**
 * Partitions route sample coordinates into compact, deduplicated geographic bounding cells
 * and validates request count and estimated memory consumption prior to any HTTP request.
 */
export function partitionSamplesIntoBoundedCells(
  points: readonly SampledCorridorPoint[],
  options?: {
    readonly maxRequests?: number;
    readonly maxCellMemoryBytes?: number;
    readonly maxProfileMemoryBytes?: number;
  }
): CellPartitionPlan {
  if (points.length === 0) {
    return { cells: [], cellSpanDegrees: CANDIDATE_CELL_SPANS_DEG[0], totalEstimatedBytes: 0 };
  }

  const maxRequests = options?.maxRequests ?? DEFAULT_MAX_RASTER_REQUESTS_PER_PROFILE;
  const maxCellBytes =
    options?.maxCellMemoryBytes ?? DEFAULT_MAX_CELL_RASTER_MEMORY_BYTES;
  const maxProfileBytes =
    options?.maxProfileMemoryBytes ?? DEFAULT_MAX_PROFILE_MEMORY_BYTES;

  let bestPlan: CellPartitionPlan | null = null;

  for (const span of CANDIDATE_CELL_SPANS_DEG) {
    const plan = buildCellsForSpan(points, span);
    bestPlan = plan;

    const withinCellMemory = plan.cells.every((c) => c.estimatedBytes <= maxCellBytes);
    const withinTotalMemory = plan.totalEstimatedBytes <= maxProfileBytes;
    const withinRequests = plan.cells.length <= maxRequests;

    if (withinRequests && withinCellMemory && withinTotalMemory) {
      return plan;
    }
  }

  // Do not silently produce an incomplete route if resource budgets are exceeded.
  if (bestPlan && bestPlan.cells.length > maxRequests) {
    throw new ElevationBudgetError(
      "BUDGET_EXCEEDED",
      `Corridor requires ${bestPlan.cells.length} DEM cells, exceeding the per-profile limit of ${maxRequests} requests.`
    );
  }

  throw new ElevationBudgetError(
    "MEMORY_BUDGET_EXCEEDED",
    `Estimated raster decode memory (${Math.round((bestPlan?.totalEstimatedBytes ?? 0) / (1024 * 1024))} MB) exceeds the safe per-profile budget.`
  );
}
