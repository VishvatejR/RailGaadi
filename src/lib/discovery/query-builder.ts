import { measureOverpassBboxKm } from "./geometry";
import {
  DISCOVERY_MAX_RADIUS_METERS,
  DISCOVERY_MAX_SECTION_LENGTH_KM,
  DISCOVERY_OVERPASS_QUERY_TIMEOUT_SEC,
  DISCOVERY_OVERPASS_SERVER_MAX_RAM_BYTES,
  type DiscoveryCorridorSection,
  type DiscoveryFilterGroup,
  type DiscoveryPreflightResult,
  type DiscoveryQueryStrategy,
} from "./types";

const MAX_BOUNDING_SPAN_DEGREES = 0.45;
const MAX_BBOX_AXIS_KM = 38;
const MAX_BBOX_AREA_KM2 = 1_050;
const MAX_ALLOWED_VERTICES = 60;
const MAX_ESTIMATED_PAYLOAD_BYTES = 18 * 1024;

export const ALL_DISCOVERY_GROUPS: readonly Exclude<DiscoveryFilterGroup, "all">[] = [
  "nature",
  "landmarks",
  "railway",
  "cities",
];

export function normalizeFilterGroupsKey(
  groups?: readonly Exclude<DiscoveryFilterGroup, "all">[]
): string {
  const unique = Array.from(
    new Set(groups && groups.length > 0 ? groups : ALL_DISCOVERY_GROUPS)
  ).sort();
  return unique.join(",");
}

function buildCompactBboxClauses(
  groups: readonly Exclude<DiscoveryFilterGroup, "all">[]
): readonly string[] {
  const activeGroups = new Set(groups.length > 0 ? groups : ALL_DISCOVERY_GROUPS);
  const statements: string[] = [];

  if (activeGroups.has("nature")) {
    statements.push(`  way["waterway"~"^(river|stream|waterfall)$"]["name"];`);
    statements.push(`  way["natural"="water"]["water"~"^(lake|reservoir|river)$"]["name"];`);
    statements.push(`  node["waterway"="waterfall"];`);
    statements.push(`  node["natural"~"^(peak|saddle)$"];`);
    statements.push(`  node["mountain_pass"="yes"];`);
  }

  if (activeGroups.has("railway")) {
    statements.push(`  way["railway"~"^(rail|narrow_gauge)$"]["bridge"]["bridge"!="no"];`);
    statements.push(`  way["railway"~"^(rail|narrow_gauge)$"]["tunnel"]["tunnel"!="no"];`);
  }

  if (activeGroups.has("landmarks")) {
    statements.push(`  node["historic"~"^(monument|fort|castle|memorial|ruins)$"];`);
    statements.push(`  way["historic"~"^(monument|fort|castle|memorial|archaeological_site|ruins)$"];`);
    statements.push(`  node["tourism"~"^(attraction|museum|viewpoint)$"]["name"];`);
    statements.push(`  node["heritage"]["name"];`);
  }

  if (activeGroups.has("cities")) {
    statements.push(`  node["place"~"^(city|town)$"]["name"];`);
  }

  return statements;
}

function buildPolylineAroundClauses(
  section: DiscoveryCorridorSection,
  groups: readonly Exclude<DiscoveryFilterGroup, "all">[]
): readonly string[] {
  const coordPairText = section.overpassPolyline
    .map(([lat, lng]) => `${lat.toFixed(6)},${lng.toFixed(6)}`)
    .join(",");

  const mainRadius = Math.round(section.effectiveSearchRadiusMeters);
  const railRadius = Math.min(
    450,
    Math.max(180, Math.round(section.simplificationToleranceKm * 1000 + 150))
  );
  const settlementRadius = Math.min(8_000, Math.max(mainRadius, 5_000));

  const mainAround = `(around:${mainRadius},${coordPairText})`;
  const railAround = `(around:${railRadius},${coordPairText})`;
  const settlementAround = `(around:${settlementRadius},${coordPairText})`;

  const activeGroups = new Set(groups.length > 0 ? groups : ALL_DISCOVERY_GROUPS);
  const statements: string[] = [];

  if (activeGroups.has("nature")) {
    statements.push(`  way["waterway"~"^(river|stream|waterfall)$"]["name"]${mainAround};`);
    statements.push(`  way["natural"="water"]["water"~"^(lake|reservoir|river)$"]["name"]${mainAround};`);
    statements.push(`  node["waterway"="waterfall"]${mainAround};`);
    statements.push(`  node["natural"~"^(peak|saddle)$"]${mainAround};`);
    statements.push(`  node["mountain_pass"="yes"]${mainAround};`);
  }

  if (activeGroups.has("railway")) {
    statements.push(`  way["railway"~"^(rail|narrow_gauge)$"]["bridge"]["bridge"!="no"]${railAround};`);
    statements.push(`  way["railway"~"^(rail|narrow_gauge)$"]["tunnel"]["tunnel"!="no"]${railAround};`);
  }

  if (activeGroups.has("landmarks")) {
    statements.push(`  node["historic"~"^(monument|fort|castle|memorial|ruins)$"]${mainAround};`);
    statements.push(`  way["historic"~"^(monument|fort|castle|memorial|archaeological_site|ruins)$"]${mainAround};`);
    statements.push(`  node["tourism"~"^(attraction|museum|viewpoint)$"]["name"]${mainAround};`);
    statements.push(`  node["heritage"]["name"]${mainAround};`);
  }

  if (activeGroups.has("cities")) {
    statements.push(`  node["place"~"^(city|town)$"]["name"]${settlementAround};`);
  }

  return statements;
}

/**
 * Evaluates bounding-box area, corridor span, vertex count, and radius caps
 * before dispatching any Overpass QL query.
 */
export function runDiscoveryPreflight(
  section: DiscoveryCorridorSection,
  options?: {
    readonly strategy?: DiscoveryQueryStrategy;
    readonly groups?: readonly Exclude<DiscoveryFilterGroup, "all">[];
  }
): DiscoveryPreflightResult {
  const strategy: DiscoveryQueryStrategy = options?.strategy ?? "compact-bbox";
  const groups = options?.groups?.length ? options.groups : ALL_DISCOVERY_GROUPS;
  const clauses =
    strategy === "compact-bbox"
      ? buildCompactBboxClauses(groups)
      : buildPolylineAroundClauses(section, groups);

  const [south, west, north, east] = section.overpassPaddedBbox;
  const latSpan = Math.abs(north - south);
  const lngSpan = Math.abs(east - west);
  const bboxSpanDegrees = Math.round(Math.max(latSpan, lngSpan) * 1000) / 1000;
  const dims = measureOverpassBboxKm(section.overpassPaddedBbox);

  const reject = (reason: string): DiscoveryPreflightResult => ({
    approved: false,
    strategy,
    reason,
    vertexCount: section.overpassPolyline.length,
    unionClauseCount: clauses.length,
    corridorLengthKm: section.lengthKm,
    effectiveRadiusMeters: section.effectiveSearchRadiusMeters,
    simplificationToleranceKm: section.simplificationToleranceKm,
    bboxSpanDegrees,
    bboxWidthKm: dims.widthKm,
    bboxHeightKm: dims.heightKm,
    bboxAreaKm2: dims.areaKm2,
    estimatedPayloadBytes: 0,
  });

  if (section.overpassPolyline.length < 2) {
    return reject("Corridor section requires at least two valid coordinates.");
  }

  if (section.overpassPolyline.length > MAX_ALLOWED_VERTICES) {
    return reject(
      `Polyline vertex count (${section.overpassPolyline.length}) exceeds cap (${MAX_ALLOWED_VERTICES}).`
    );
  }

  if (section.lengthKm > DISCOVERY_MAX_SECTION_LENGTH_KM + 5) {
    return reject(
      `Corridor section (${section.lengthKm} km) exceeds ${DISCOVERY_MAX_SECTION_LENGTH_KM} km safety bound.`
    );
  }

  if (section.baseSearchRadiusMeters > DISCOVERY_MAX_RADIUS_METERS) {
    return reject(
      `Search radius (${section.baseSearchRadiusMeters} m) exceeds ${DISCOVERY_MAX_RADIUS_METERS} m cap.`
    );
  }

  if (bboxSpanDegrees > MAX_BOUNDING_SPAN_DEGREES) {
    return reject(
      `Padded corridor span (${bboxSpanDegrees}°) exceeds bounded limit (${MAX_BOUNDING_SPAN_DEGREES}°).`
    );
  }

  if (
    dims.widthKm > MAX_BBOX_AXIS_KM ||
    dims.heightKm > MAX_BBOX_AXIS_KM ||
    dims.areaKm2 > MAX_BBOX_AREA_KM2
  ) {
    return reject(
      `Bounding box (${dims.widthKm}x${dims.heightKm} km = ${dims.areaKm2} km²) exceeds safe single-query bounds (${MAX_BBOX_AXIS_KM} km / ${MAX_BBOX_AREA_KM2} km²).`
    );
  }

  const estimatedPayloadBytes =
    strategy === "compact-bbox"
      ? clauses.join("\n").length + 120
      : clauses.join("\n").length + 110;

  if (estimatedPayloadBytes > MAX_ESTIMATED_PAYLOAD_BYTES) {
    return reject("Estimated Overpass QL payload exceeds bounded cap.");
  }

  return {
    approved: true,
    strategy,
    reason: null,
    vertexCount: section.overpassPolyline.length,
    unionClauseCount: clauses.length,
    corridorLengthKm: section.lengthKm,
    effectiveRadiusMeters: section.effectiveSearchRadiusMeters,
    simplificationToleranceKm: section.simplificationToleranceKm,
    bboxSpanDegrees,
    bboxWidthKm: dims.widthKm,
    bboxHeightKm: dims.heightKm,
    bboxAreaKm2: dims.areaKm2,
    estimatedPayloadBytes,
  };
}

/**
 * Generates an optimized Overpass QL script for a validated bounded section:
 * - Primary (`compact-bbox`): Uses global `[bbox:south,west,north,east]`, explicit `way`/`node`
 *   clauses (avoiding `nwr` wildcards, recursive queries, and large admin relations),
 *   separate `[timeout:25]` and `[maxsize:67108864]` (64 MiB server RAM), and `out geom qt;`
 *   so local spatial calculations operate on full way geometries rather than bbox centers.
 * - Fallback/Benchmark (`polyline-around`): Uses simplified `lat,lng` polyline `(around:...)`.
 */
export function buildOverpassDiscoveryQuery(
  section: DiscoveryCorridorSection,
  groups: readonly Exclude<DiscoveryFilterGroup, "all">[] = ALL_DISCOVERY_GROUPS,
  options?: { readonly strategy?: DiscoveryQueryStrategy }
): string {
  const strategy: DiscoveryQueryStrategy = options?.strategy ?? "compact-bbox";
  const preflight = runDiscoveryPreflight(section, { strategy, groups });
  if (!preflight.approved) {
    throw new Error(preflight.reason ?? "Discovery preflight check failed.");
  }

  if (strategy === "polyline-around") {
    const clauses = buildPolylineAroundClauses(section, groups);
    return [
      `[out:json][timeout:${DISCOVERY_OVERPASS_QUERY_TIMEOUT_SEC}][maxsize:${DISCOVERY_OVERPASS_SERVER_MAX_RAM_BYTES}];`,
      `(`,
      ...clauses,
      `);`,
      `out geom qt;`,
    ].join("\n");
  }

  const [south, west, north, east] = section.overpassPaddedBbox;
  const clauses = buildCompactBboxClauses(groups);

  return [
    `[out:json][timeout:${DISCOVERY_OVERPASS_QUERY_TIMEOUT_SEC}][maxsize:${DISCOVERY_OVERPASS_SERVER_MAX_RAM_BYTES}][bbox:${south.toFixed(6)},${west.toFixed(6)},${north.toFixed(6)},${east.toFixed(6)}];`,
    `(`,
    ...clauses,
    `);`,
    `out geom qt;`,
  ].join("\n");
}
