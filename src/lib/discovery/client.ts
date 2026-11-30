import {
  classifyOsmTags,
  extractVerifiedDistrictBoundaries,
} from "./categories";
import { getServerDeploymentPolicy } from "../policy";
import {
  QuotaStoreFailureError,
  reportProviderRestrictionToStore,
  reserveAuthoritativeProviderQuota,
  type QuotaStoreBackend,
} from "../quota-store";
import { getAuthoritativeSharedQuotaBackend } from "../quota-upstash";
import {
  isRejectedRedirectResponse,
  validateProviderEndpointUrl,
} from "../security/provider-url";
import {
  associateFeatureWithCorridor,
  buildCorridorQuerySections,
  classifyFeatureJourneyStatus,
  classifyRouteRelation,
  computeDiscoveryGeometryFingerprint,
  extractOrderedTrackSegments,
  prioritizeAndSelectDefaultSection,
  resolveCurrentJourneyChainageKm,
  resolveDiscoveryTelemetryBasis,
  resolveValidatedTrackGeometryForDiscovery,
  resolveVerifiedDistrictName,
  type OrderedTrackSegment,
} from "./geometry";
import {
  ALL_DISCOVERY_GROUPS,
  buildOverpassDiscoveryQuery,
  normalizeFilterGroupsKey,
  runDiscoveryPreflight,
} from "./query-builder";
import {
  buildDiscoveryCacheKey,
  DEFAULT_DISCOVERY_COOLDOWN_MS,
  getSharedDiscoveryQuotaState,
  type CachedStaticDiscoveryResult,
  type DiscoveryQuotaState,
} from "./quota";
import {
  computeDiscoveryRankingScore,
  deduplicateAndRankDiscoveryFeaturesWithStats,
} from "./ranking";
import {
  DISCOVERY_CLIENT_DEFAULT_TIMEOUT_MS,
  DISCOVERY_CLIENT_MAX_RESPONSE_BYTES,
  DISCOVERY_DEFAULT_RADIUS_METERS,
  DISCOVERY_SCHEMA_VERSION,
  type DiscoveredGeoFeature,
  type DiscoveryCorridorSection,
  type DiscoveryErrorCode,
  type DiscoveryFilterGroup,
  type DiscoveryPipelineDiagnostics,
  type DiscoveryQueryStrategy,
  type JourneyDiscoveryResponse,
  type OsmElementType,
  type RawOsmElement,
} from "./types";
import {
  DiscoveryValidationError,
  extractElementAnchorAndGeometry,
  parseOverpassJsonResponse,
} from "./validation";
import type { TrainJourneyResponse } from "../railradar/types";

const DEFAULT_OVERPASS_API_URL = "https://overpass-api.de/api/interpreter";
const MIN_OVERPASS_TIMEOUT_MS = 1_000;
const MAX_OVERPASS_TIMEOUT_MS = 90_000;
const MAX_CONCURRENT_OVERPASS_REQUESTS = 1;

export class DiscoveryServiceError extends Error {
  readonly code: DiscoveryErrorCode;
  readonly httpStatus: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: DiscoveryErrorCode,
    httpStatus: number,
    message: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "DiscoveryServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface DiscoveryServiceDependencies {
  readonly endpointUrl?: string;
  readonly userAgent?: string;
  readonly fetchFn?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
  readonly quotaState?: DiscoveryQuotaState;
  readonly quotaStoreBackend?: QuotaStoreBackend | null;
  readonly now?: () => number;
  readonly clientKey?: string;
  readonly sectionIndex?: number;
  readonly radiusMeters?: number;
  readonly filterGroups?: readonly Exclude<DiscoveryFilterGroup, "all">[];
  readonly strategy?: DiscoveryQueryStrategy;
  readonly forceRefresh?: boolean;
  /**
   * Permitted ONLY for direct local CLI/test harness verification; never exposed to
   * HTTP handlers or production runtime deployments.
   */
  readonly allowNonCommercialLocal?: boolean;
  readonly allowDemoGeometry?: boolean;
}

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error("Overpass discovery client cannot execute in browser code.");
  }
}

export function resolveOverpassEndpointUrl(overrideUrl?: string): {
  readonly url: string;
  readonly hostLabel: string;
  readonly isPublicOverpassDe: boolean;
} {
  const configuredCustomUrl =
    overrideUrl?.trim() || process.env.OVERPASS_API_URL?.trim();
  const raw = configuredCustomUrl || DEFAULT_OVERPASS_API_URL;

  const customAllowedHosts = (process.env.OVERPASS_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);

  // Public overpass-api.de is allowlisted for local development default; any custom
  // Overpass endpoint MUST be listed in OVERPASS_ALLOWED_HOSTS.
  const allowedHosts = configuredCustomUrl
    ? customAllowedHosts
    : ["overpass-api.de", ...customAllowedHosts];

  try {
    const validated = validateProviderEndpointUrl(raw, {
      provider: "Overpass",
      allowedHosts,
      expectedPathPrefix: "/api/interpreter",
    });
    const isPublicOverpassDe =
      validated.hostname === "overpass-api.de" ||
      validated.hostname.endsWith(".overpass-api.de");
    return {
      url: validated.url,
      hostLabel: validated.hostname,
      isPublicOverpassDe,
    };
  } catch {
    throw new DiscoveryServiceError(
      "PROVIDER_ERROR",
      500,
      "Configured Overpass endpoint URL is invalid or not on the verified allowlist."
    );
  }
}

export function resolveOverpassTimeoutMs(overrideMs?: number): number {
  if (overrideMs !== undefined) {
    if (!Number.isFinite(overrideMs) || overrideMs < MIN_OVERPASS_TIMEOUT_MS) {
      return overrideMs > 0 ? Math.trunc(overrideMs) : DISCOVERY_CLIENT_DEFAULT_TIMEOUT_MS;
    }
    return Math.min(MAX_OVERPASS_TIMEOUT_MS, Math.trunc(overrideMs));
  }
  const rawEnv = process.env.OVERPASS_TIMEOUT_MS;
  if (rawEnv) {
    const parsed = Number.parseInt(rawEnv.trim(), 10);
    if (
      Number.isInteger(parsed) &&
      parsed >= MIN_OVERPASS_TIMEOUT_MS &&
      parsed <= MAX_OVERPASS_TIMEOUT_MS
    ) {
      return parsed;
    }
  }
  return DISCOVERY_CLIENT_DEFAULT_TIMEOUT_MS;
}

/**
 * Strictly blocks production web traffic against shared public `overpass-api.de`
 * instances with zero environment bypasses. Public instance queries require a dedicated/private
 * `OVERPASS_API_URL` in production, or an internal non-production local harness call.
 */
function assertProductionPublicPolicy(
  isPublicOverpassDe: boolean,
  deps: DiscoveryServiceDependencies
): void {
  if (!isPublicOverpassDe || deps.fetchFn !== undefined || deps.allowNonCommercialLocal === true) {
    return;
  }
  if (process.env.NODE_ENV === "production") {
    throw new DiscoveryServiceError(
      "PRODUCTION_PROVIDER_NOT_CONFIGURED",
      503,
      "Public overpass-api.de cannot serve production web traffic. Configure a dedicated private/self-hosted Overpass endpoint (OVERPASS_API_URL) or precomputed OSM extracts."
    );
  }
}

function buildOsmElementUrl(
  osmType: OsmElementType,
  osmId: number,
  isSimulated: boolean
): string | null {
  if (isSimulated) {
    return null;
  }
  return `https://www.openstreetmap.org/${osmType}/${osmId}`;
}

async function readResponseTextBounded(
  response: Response,
  maxBytes: number
): Promise<string> {
  if (!response.body) {
    return response.text();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      received += value.byteLength;
      if (received > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore stream cancel errors
        }
        throw new DiscoveryServiceError(
          "RESPONSE_TOO_LARGE",
          502,
          `Overpass response exceeded maximum ${Math.round(maxBytes / (1024 * 1024))} MiB download ceiling.`
        );
      }
      chunks.push(value);
    }
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

/**
 * Normalizes parsed Overpass elements strictly within the inspected corridor section
 * (or ordered track segments), enforcing category-specific distance thresholds, strict
 * bridge/tunnel alignment evidence, Indian district boundaries (`admin_level=5`),
 * and detailed candidate rejection telemetry.
 */
export function normalizeOverpassElementsWithDiagnostics(params: {
  readonly elements: readonly RawOsmElement[];
  readonly segments: readonly OrderedTrackSegment[];
  readonly journey: TrainJourneyResponse;
  readonly activeSection?: DiscoveryCorridorSection;
  readonly source: "overpass-live" | "overpass-cache" | "demo-fixture";
  readonly isSimulated?: boolean;
  readonly strategyUsed?: DiscoveryQueryStrategy;
  readonly queryBytes?: number;
}): {
  readonly features: readonly DiscoveredGeoFeature[];
  readonly diagnostics: DiscoveryPipelineDiagnostics;
} {
  const isSimulated = params.isSimulated ?? false;
  const trainChainageKm = resolveCurrentJourneyChainageKm(params.journey, params.segments);
  const adminBoundaries = extractVerifiedDistrictBoundaries(params.elements);
  const rawFeatures: DiscoveredGeoFeature[] = [];

  let normalizedCandidateCount = 0;
  let outOfSection = 0;
  let outOfCategoryRadius = 0;
  let misalignedRailStructure = 0;
  let unclassifiedOrInvalid = 0;

  for (const el of params.elements) {
    const classified = classifyOsmTags(el.tags);
    if (!classified) {
      unclassifiedOrInvalid += 1;
      continue;
    }

    const { coordinates, polylineCoords } = extractElementAnchorAndGeometry(el);
    if (!coordinates) {
      unclassifiedOrInvalid += 1;
      continue;
    }

    normalizedCandidateCount += 1;

    const assoc = associateFeatureWithCorridor({
      anchorCoords: coordinates,
      wayCoords: polylineCoords,
      segments: params.segments,
      stops: params.journey.stops,
      activeSection: params.activeSection,
      maxCategoryDistanceKm: classified.maxDistanceFromRouteKm,
    });

    if (!assoc) {
      unclassifiedOrInvalid += 1;
      continue;
    }

    const relationInfo = classifyRouteRelation({
      distanceFromRouteKm: assoc.distanceFromRouteKm,
      maxCategoryDistanceKm: classified.maxDistanceFromRouteKm,
      wayCoords: polylineCoords,
      segments: params.segments,
      activeSection: params.activeSection,
      requiresTrackAlignment: classified.requiresTrackAlignment,
    });

    if (relationInfo.shouldRejectRailCandidate) {
      misalignedRailStructure += 1;
      continue;
    }

    if (assoc.isOutOfSection || relationInfo.shouldRejectDistance) {
      if (params.activeSection) {
        outOfSection += 1;
      } else {
        outOfCategoryRadius += 1;
      }
      continue;
    }

    const districtName = resolveVerifiedDistrictName(coordinates, adminBoundaries);
    const routeAssociation = {
      relation: relationInfo.relation,
      alignmentConfidence: relationInfo.alignmentConfidence,
      distanceFromRouteKm: assoc.distanceFromRouteKm,
      nearestChainageKm: assoc.nearestChainageKm,
      sectionIndex: params.activeSection?.index ?? assoc.segmentIndex,
      nearestStationCode: assoc.nearestStationCode,
      nearestStationName: assoc.nearestStationName,
      districtName,
      isAlignmentVerified: relationInfo.isAlignmentVerified,
    };

    const rankingScore = computeDiscoveryRankingScore(
      {
        isUnnamed: classified.isUnnamed,
        category: classified.category,
        routeAssociation,
        elevationMeters: classified.elevationMeters,
        facts: classified.facts,
      },
      classified.baseImportance
    );

    rawFeatures.push({
      id: `${el.type}/${el.id}`,
      osmType: el.type,
      osmId: el.id,
      osmUrl: buildOsmElementUrl(el.type, el.id, isSimulated),
      name: classified.name,
      displayName: classified.displayName,
      isUnnamed: classified.isUnnamed,
      filterGroup: classified.filterGroup,
      category: classified.category,
      subcategory: classified.subcategory,
      categoryLabel: classified.categoryLabel,
      coordinates,
      polylineCoords,
      routeAssociation,
      journeyStatus: classifyFeatureJourneyStatus(assoc.nearestChainageKm, trainChainageKm),
      elevationMeters: classified.elevationMeters,
      facts: classified.facts,
      rankingScore,
      source: params.source,
      isSimulated,
    });
  }

  const { ranked, dedupedMergedCount } =
    deduplicateAndRankDiscoveryFeaturesWithStats(rawFeatures);

  const rejectedCount =
    outOfSection +
    outOfCategoryRadius +
    misalignedRailStructure +
    unclassifiedOrInvalid;

  return {
    features: ranked,
    diagnostics: {
      strategyUsed: params.strategyUsed ?? "compact-bbox",
      rawElementCount: params.elements.length,
      normalizedCandidateCount,
      acceptedCount: ranked.length,
      rejectedCount,
      rejectionBreakdown: {
        outOfSection,
        outOfCategoryRadius,
        misalignedRailStructure,
        unclassifiedOrInvalid,
      },
      dedupedMergedCount,
      queryBytes: params.queryBytes ?? 0,
    },
  };
}

export function normalizeOverpassElementsForCorridor(params: {
  readonly elements: readonly RawOsmElement[];
  readonly segments: readonly OrderedTrackSegment[];
  readonly journey: TrainJourneyResponse;
  readonly activeSection?: DiscoveryCorridorSection;
  readonly source: "overpass-live" | "overpass-cache" | "demo-fixture";
  readonly isSimulated?: boolean;
}): readonly DiscoveredGeoFeature[] {
  return normalizeOverpassElementsWithDiagnostics(params).features;
}

export function applyTelemetryContextToStaticFeatures(
  features: readonly DiscoveredGeoFeature[],
  journey: TrainJourneyResponse,
  segments: readonly OrderedTrackSegment[],
  source: "overpass-live" | "overpass-cache" | "demo-fixture"
): readonly DiscoveredGeoFeature[] {
  const trainChainageKm = resolveCurrentJourneyChainageKm(journey, segments);
  return features.map((feat) => ({
    ...feat,
    source,
    journeyStatus: classifyFeatureJourneyStatus(
      feat.routeAssociation.nearestChainageKm,
      trainChainageKm
    ),
  }));
}

export function computeCategoryCounts(
  features: readonly DiscoveredGeoFeature[]
): JourneyDiscoveryResponse["categoryCounts"] {
  let nature = 0;
  let landmarks = 0;
  let railway = 0;
  let cities = 0;
  for (const f of features) {
    if (f.filterGroup === "nature") nature += 1;
    else if (f.filterGroup === "landmarks") landmarks += 1;
    else if (f.filterGroup === "railway") railway += 1;
    else if (f.filterGroup === "cities") cities += 1;
  }
  return {
    all: features.length,
    nature,
    landmarks,
    railway,
    cities,
  };
}

/**
 * Discovers geographical features along one bounded, validated corridor section via Overpass QL.
 * Serves cached static OSM data immediately across moving telemetry updates without extra requests.
 */
export async function getJourneyGeographicalDiscovery(
  journey: TrainJourneyResponse,
  deps: DiscoveryServiceDependencies = {}
): Promise<JourneyDiscoveryResponse> {
  assertServerOnly();

  const geometry = resolveValidatedTrackGeometryForDiscovery(journey, {
    allowDemo: deps.allowDemoGeometry ?? true,
  });

  if (!geometry) {
    throw new DiscoveryServiceError(
      "GEOMETRY_UNAVAILABLE",
      422,
      "Validated railway track geometry is unavailable for this train. Synthetic station-only connectors are not queried against OpenStreetMap."
    );
  }

  const segments = extractOrderedTrackSegments(geometry);
  if (segments.length === 0) {
    throw new DiscoveryServiceError(
      "GEOMETRY_UNAVAILABLE",
      422,
      "Route geometry contains no valid multi-point track segments."
    );
  }

  const totalRouteLengthKm =
    Math.round(segments.reduce((acc, s) => acc + s.lengthKm, 0) * 10) / 10;

  const baseRadiusMeters = Math.min(
    8_000,
    Math.max(500, deps.radiusMeters ?? DISCOVERY_DEFAULT_RADIUS_METERS)
  );
  const rawSections = buildCorridorQuerySections(segments, journey.stops, {
    baseRadiusMeters,
  });

  if (rawSections.length === 0) {
    throw new DiscoveryServiceError(
      "GEOMETRY_UNAVAILABLE",
      422,
      "Unable to partition route track geometry into valid query corridors."
    );
  }

  const { defaultIndex, annotatedSections } = prioritizeAndSelectDefaultSection(
    journey,
    segments,
    rawSections
  );

  const activeSectionIdx =
    deps.sectionIndex !== undefined &&
    deps.sectionIndex >= 0 &&
    deps.sectionIndex < annotatedSections.length
      ? deps.sectionIndex
      : defaultIndex;
  const activeSection: DiscoveryCorridorSection = annotatedSections[activeSectionIdx]!;

  const strategy: DiscoveryQueryStrategy = deps.strategy ?? "compact-bbox";
  const filterGroups = deps.filterGroups?.length ? deps.filterGroups : ALL_DISCOVERY_GROUPS;
  const preflight = runDiscoveryPreflight(activeSection, { strategy, groups: filterGroups });
  if (!preflight.approved) {
    throw new DiscoveryServiceError(
      "PREFLIGHT_REJECTED",
      400,
      preflight.reason ?? "Overpass query rejected by corridor safety bounds."
    );
  }

  const categoriesKey = normalizeFilterGroupsKey(filterGroups);
  const endpointInfo = resolveOverpassEndpointUrl(deps.endpointUrl);
  const geometryFingerprint = computeDiscoveryGeometryFingerprint(geometry);
  const cacheKey = buildDiscoveryCacheKey({
    geometryFingerprint,
    sectionIndex: activeSection.index,
    effectiveRadiusMeters: activeSection.effectiveSearchRadiusMeters,
    categoriesKey,
    providerHost: endpointInfo.hostLabel,
    strategy,
    schemaVersion: DISCOVERY_SCHEMA_VERSION,
  });

  const quota = deps.quotaState ?? getSharedDiscoveryQuotaState();
  const now = (deps.now ?? Date.now)();
  const clientKey = deps.clientKey ?? "untrusted:direct";
  const policy = getServerDeploymentPolicy({
    allowNonCommercialDiscoveryLocal: deps.allowNonCommercialLocal,
  });

  if (journey.isDemo && !policy.mixedVerification.enabled && deps.fetchFn === undefined) {
    throw new DiscoveryServiceError(
      "DEMO_DISABLED",
      403,
      policy.mixedVerification.message
    );
  }

  const telemetryBasis = resolveDiscoveryTelemetryBasis(journey);
  const isMixedVerification =
    Boolean(journey.isDemo) &&
    geometry.source === "demo" &&
    policy.mixedVerification.enabled &&
    deps.fetchFn === undefined &&
    process.env.OVERPASS_DISABLE_UPSTREAM !== "1";

  const buildFinalResponse = (
    staticEntry: CachedStaticDiscoveryResult,
    cached: boolean
  ): JourneyDiscoveryResponse => {
    const featuresWithTelemetry = applyTelemetryContextToStaticFeatures(
      staticEntry.features,
      journey,
      segments,
      cached ? "overpass-cache" : "overpass-live"
    );
    const remarks: string[] = [];
    if (journey.staticContextNotice) {
      remarks.push(journey.staticContextNotice);
    }
    if (journey.isStaticContextOnly && journey.status !== "completed") {
      remarks.push(
        journey.routeGeometry?.isDivertedRoute
          ? "Live rail telemetry expired (>2m) after a reported diversion. Showing static SCHEDULED corridor exploration only without live train position or ahead/passed indicators."
          : "Live rail telemetry expired (>2m). Showing static corridor section exploration without live train position or ahead/passed indicators."
      );
    }
    if (staticEntry.remark) {
      remarks.push(`Provider notice: ${staticEntry.remark}`);
    }
    if (geometry.hasGeometryGaps) {
      remarks.push("Track geometry contains disconnected corridor segments.");
    }
    if (geometry.isDivertedRoute) {
      remarks.push("Diverted route active — discovery aligns with reported corridor.");
    }
    if (annotatedSections.length > 1) {
      remarks.push(
        `Inspecting bounded ${activeSection.startKm.toFixed(1)}–${activeSection.endKm.toFixed(1)} km section (${activeSection.lengthKm.toFixed(1)} km of ${totalRouteLengthKm.toFixed(0)} km route). Choose another slice above to explore more.`
      );
    }

    return {
      trainNumber: journey.trainNumber,
      trainName: journey.trainName,
      departureDate: journey.departureDate,
      provider: "openstreetmap-overpass",
      providerEndpointLabel: staticEntry.providerEndpointLabel,
      attribution: {
        requiredText: "© OpenStreetMap contributors",
        copyrightUrl: "https://www.openstreetmap.org/copyright",
        licenseName: "ODbL",
        separatedFromRailRadar: true,
      },
      geometryFingerprint,
      generatedAtIso: staticEntry.cachedAtIso,
      osmDataTimestampIso: staticEntry.osmDataTimestampIso,
      cached,
      isSimulated: false,
      isMixedVerification,
      testGeometryNote: isMixedVerification
        ? "Real OpenStreetMap features queried over an independently verified test railway corridor (not live RailRadar track geometry)."
        : null,
      categoryCounts: computeCategoryCounts(featuresWithTelemetry),
      coverage: {
        queriedLengthKm: activeSection.lengthKm,
        totalRouteLengthKm,
        coveredStartKm: activeSection.startKm,
        coveredEndKm: activeSection.endKm,
        coverageMode:
          annotatedSections.length === 1 ? "full-corridor" : "section",
        activeSectionIndex: activeSection.index,
        sections: annotatedSections,
        hasGeometryGaps: geometry.hasGeometryGaps,
        isDivertedRoute: geometry.isDivertedRoute,
        isPartialOrTruncated:
          staticEntry.remarkIndicatesIncomplete || annotatedSections.length > 1,
        remarks,
        telemetryBasis,
        preflight,
      },
      diagnostics: staticEntry.diagnostics,
      features: featuresWithTelemetry,
    };
  };

  if (!deps.forceRefresh) {
    const cached = quota.cache.get(cacheKey, now);
    if (cached) {
      return buildFinalResponse(cached, true);
    }
  } else {
    const lastManual = quota.lastManualFetchAtByKey.get(cacheKey);
    if (lastManual !== undefined && now - lastManual < DEFAULT_DISCOVERY_COOLDOWN_MS) {
      const waitSec = Math.max(
        1,
        Math.ceil((DEFAULT_DISCOVERY_COOLDOWN_MS - (now - lastManual)) / 1000)
      );
      throw new DiscoveryServiceError(
        "COOLDOWN_ACTIVE",
        429,
        `Geographical discovery refresh cooldown active. Wait ${waitSec}s before retrying.`,
        waitSec
      );
    }
  }

  const inFlight = quota.inFlight.get(cacheKey);
  if (inFlight) {
    const resolved = await inFlight;
    return buildFinalResponse(resolved, true);
  }

  // Strictly block public overpass-api.de in production web runtime
  assertProductionPublicPolicy(endpointInfo.isPublicOverpassDe, deps);

  if (!policy.discovery.enabled && !(deps.fetchFn !== undefined && policy.mode === "test")) {
    throw new DiscoveryServiceError(
      "FEATURE_DISABLED",
      503,
      policy.discovery.message
    );
  }

  if (
    deps.fetchFn === undefined &&
    (process.env.OVERPASS_DISABLE_UPSTREAM === "1" || process.env.NODE_ENV === "test")
  ) {
    throw new DiscoveryServiceError(
      "OVERPASS_DISABLED",
      503,
      "OpenStreetMap Overpass upstream queries are disabled by server/test guard."
    );
  }

  const globalRateResult = quota.globalRateLimiter.consume("global", now);
  if (!globalRateResult.allowed) {
    throw new DiscoveryServiceError(
      "RATE_LIMITED",
      429,
      "Discovery query capacity temporarily reached. Please wait briefly.",
      globalRateResult.retryAfterSeconds
    );
  }

  const rateResult = quota.clientRateLimiter.consume(clientKey, now);
  if (!rateResult.allowed) {
    throw new DiscoveryServiceError(
      "RATE_LIMITED",
      429,
      "Discovery request rate limit reached. Please wait briefly before loading more sections.",
      rateResult.retryAfterSeconds
    );
  }

  if (quota.devBudgetLimit !== null && quota.upstreamCallsCount >= quota.devBudgetLimit) {
    throw new DiscoveryServiceError(
      "DEV_BUDGET_EXCEEDED",
      429,
      `Development Overpass query budget (${quota.devBudgetLimit}) reached for this server session.`
    );
  }

  if (quota.activeUpstreamCount >= MAX_CONCURRENT_OVERPASS_REQUESTS) {
    throw new DiscoveryServiceError(
      "CONCURRENCY_LIMIT",
      429,
      "Another Overpass geographical query is already running. Please retry once it finishes.",
      15
    );
  }

  const queryQl = buildOverpassDiscoveryQuery(activeSection, filterGroups, { strategy });
  const queryBytes = Buffer.byteLength(queryQl, "utf8");
  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = resolveOverpassTimeoutMs(deps.timeoutMs);
  const maxBytes = deps.maxResponseBytes ?? DISCOVERY_CLIENT_MAX_RESPONSE_BYTES;
  const userAgent =
    deps.userAgent?.trim() ||
    process.env.OVERPASS_USER_AGENT?.trim() ||
    "RailGaadi-Discovery/1.1 (+https://github.com/vishv/RailGaadi)";

  let activeBackend: QuotaStoreBackend | null = null;
  try {
    activeBackend = getAuthoritativeSharedQuotaBackend(
      deps.quotaStoreBackend ?? quota.sharedBackend
    );
  } catch (storeErr) {
    throw new DiscoveryServiceError(
      "PROVIDER_ERROR",
      503,
      storeErr instanceof QuotaStoreFailureError
        ? storeErr.message
        : "Quota store configuration is invalid."
    );
  }

  const work = (async (): Promise<CachedStaticDiscoveryResult> => {
    if (activeBackend) {
      const reservation = await reserveAuthoritativeProviderQuota({
        backend: activeBackend,
        provider: "overpass",
        apiKeyOrAccount: endpointInfo.hostLabel,
        nowMs: (deps.now ?? Date.now)(),
        units: 1,
      });
      if (reservation && !reservation.allowed) {
        if (
          reservation.reason === "provider-blocked" ||
          reservation.reason === "period-exhausted" ||
          reservation.reason === "period-expired" ||
          reservation.reason === "short-window-exceeded" ||
          reservation.reason === "cooldown-active"
        ) {
          throw new DiscoveryServiceError(
            "RATE_LIMITED",
            429,
            reservation.message,
            reservation.blocksIndefinitely ? undefined : reservation.retryAfterSeconds
          );
        }
        throw new DiscoveryServiceError("PROVIDER_ERROR", 503, reservation.message);
      }
    }

    quota.activeUpstreamCount += 1;
    quota.upstreamCallsCount += 1;
    if (deps.forceRefresh) {
      quota.lastManualFetchAtByKey.set(cacheKey, now);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchFn(endpointInfo.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          Accept: "application/json",
          "User-Agent": userAgent,
        },
        body: `data=${encodeURIComponent(queryQl)}`,
        signal: controller.signal,
        cache: "no-store",
        redirect: "error",
      });

      if (isRejectedRedirectResponse(response)) {
        throw new DiscoveryServiceError(
          "PROVIDER_ERROR",
          502,
          "Overpass upstream redirect was rejected."
        );
      }

      if (response.status === 429) {
        const retryAfter = Number.parseInt(
          response.headers.get("retry-after") ?? "60",
          10
        );
        const retrySec = Number.isInteger(retryAfter) && retryAfter > 0 ? retryAfter : 60;
        if (activeBackend) {
          const eventNow = (deps.now ?? Date.now)();
          await reportProviderRestrictionToStore({
            backend: activeBackend,
            provider: "overpass",
            apiKeyOrAccount: endpointInfo.hostLabel,
            nowMs: eventNow,
            blockedUntilMs: eventNow + retrySec * 1000,
          });
        }
        throw new DiscoveryServiceError(
          "RATE_LIMITED",
          429,
          "Overpass API rate limit reached on upstream instance. Try again later.",
          retrySec
        );
      }

      if (response.status === 504 || response.status === 408) {
        throw new DiscoveryServiceError(
          "PROVIDER_TIMEOUT",
          504,
          "Overpass upstream timed out before completing the corridor query."
        );
      }

      if (!response.ok) {
        throw new DiscoveryServiceError(
          "PROVIDER_ERROR",
          502,
          `Overpass API returned HTTP ${response.status}.`
        );
      }

      const rawText = await readResponseTextBounded(response, maxBytes);
      let jsonBody: unknown;
      try {
        jsonBody = JSON.parse(rawText);
      } catch {
        throw new DiscoveryValidationError(
          "PROVIDER_ERROR",
          "Overpass returned invalid non-JSON text."
        );
      }

      const parsed = parseOverpassJsonResponse(jsonBody);
      const { features, diagnostics } = normalizeOverpassElementsWithDiagnostics({
        elements: parsed.elements,
        segments,
        journey,
        activeSection,
        source: "overpass-live",
        isSimulated: false,
        strategyUsed: strategy,
        queryBytes,
      });

      const entry: CachedStaticDiscoveryResult = {
        cachedAtIso: new Date((deps.now ?? Date.now)()).toISOString(),
        osmDataTimestampIso: parsed.timestampOsmBase,
        providerEndpointLabel: endpointInfo.hostLabel,
        copyrightNotice: parsed.copyrightNotice,
        remark: parsed.remark,
        remarkIndicatesIncomplete: parsed.remarkIndicatesIncomplete,
        features,
        diagnostics,
      };

      quota.cache.set(cacheKey, entry, (deps.now ?? Date.now)());
      return entry;
    } catch (error) {
      if (error instanceof DiscoveryServiceError) {
        throw error;
      }
      if (error instanceof DiscoveryValidationError) {
        throw new DiscoveryServiceError(error.code, 502, error.message);
      }
      if (error instanceof Error && error.name === "AbortError") {
        throw new DiscoveryServiceError(
          "PROVIDER_TIMEOUT",
          504,
          `Overpass request aborted after exceeding ${Math.round(timeoutMs / 1000)}s client timeout.`
        );
      }
      throw new DiscoveryServiceError(
        "PROVIDER_ERROR",
        502,
        "Network failure communicating with Overpass API."
      );
    } finally {
      clearTimeout(timer);
      quota.activeUpstreamCount = Math.max(0, quota.activeUpstreamCount - 1);
    }
  })();

  quota.inFlight.set(cacheKey, work);
  try {
    const resolved = await work;
    return buildFinalResponse(resolved, false);
  } finally {
    quota.inFlight.delete(cacheKey);
  }
}
