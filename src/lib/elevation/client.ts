import { requireServerEnv } from "../env";
import { getServerDeploymentPolicy } from "../policy";
import {
  QuotaStoreFailureError,
  reportProviderRestrictionToStore,
  reserveAuthoritativeProviderQuota,
  type QuotaStoreBackend,
} from "../quota-store";
import { getAuthoritativeSharedQuotaBackend } from "../quota-upstash";
import type { TrainJourneyResponse, ValidatedRouteGeometry } from "../railradar/types";
import {
  isRejectedRedirectResponse,
  validateProviderEndpointUrl,
} from "../security/provider-url";
import { ElevationBudgetError, partitionSamplesIntoBoundedCells } from "./cells";
import {
  decodeAndValidateGeoTiff,
  ElevationRasterError,
  sampleRasterElevation,
} from "./geotiff-decoder";
import {
  applyJourneyTelemetryToElevationProfile,
  buildStaticElevationProfile,
} from "./profile";
import {
  buildElevationCacheKey,
  getSharedElevationQuotaState,
  type ElevationQuotaState,
} from "./quota";
import { sampleValidatedRouteGeometry } from "./sampler";
import {
  DEFAULT_MAX_RASTER_REQUESTS_PER_PROFILE,
  DEFAULT_MAX_RESPONSE_BYTES,
  ELEVATION_ALGORITHM_VERSION,
  type DecodedGeoTiffRaster,
  type ElevationErrorCode,
  type ElevationProfileResponse,
  type ElevationSamplingMethod,
} from "./types";

const OPENTOPOGRAPHY_GLOBALDEM_URL = "https://portal.opentopography.org/API/globaldem";
const DEFAULT_OPENTOPOGRAPHY_TIMEOUT_MS = 60_000;
const MIN_OPENTOPOGRAPHY_TIMEOUT_MS = 1_000;
const MAX_OPENTOPOGRAPHY_TIMEOUT_MS = 120_000;
const DEFAULT_OPENTOPOGRAPHY_PROFILE_DEADLINE_MS = 150_000;
const MIN_OPENTOPOGRAPHY_PROFILE_DEADLINE_MS = 1_000;
const MAX_OPENTOPOGRAPHY_PROFILE_DEADLINE_MS = 240_000;
const MAX_CONCURRENT_ELEVATION_PROFILES = 2;

function clampIntegerMs(
  value: number,
  minMs: number,
  maxMs: number
): number {
  return Math.min(maxMs, Math.max(minMs, value));
}

function parseStrictPositiveIntEnv(raw: string | undefined): number | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }
  return parsed;
}

export function resolveOpenTopographyTimeoutMs(overrideMs?: number): number {
  if (overrideMs !== undefined) {
    if (!Number.isFinite(overrideMs) || !Number.isInteger(overrideMs) || overrideMs <= 0) {
      return DEFAULT_OPENTOPOGRAPHY_TIMEOUT_MS;
    }
    return clampIntegerMs(
      overrideMs,
      MIN_OPENTOPOGRAPHY_TIMEOUT_MS,
      MAX_OPENTOPOGRAPHY_TIMEOUT_MS
    );
  }

  const parsedEnv = parseStrictPositiveIntEnv(process.env.OPENTOPOGRAPHY_TIMEOUT_MS);
  if (parsedEnv !== null) {
    return clampIntegerMs(
      parsedEnv,
      MIN_OPENTOPOGRAPHY_TIMEOUT_MS,
      MAX_OPENTOPOGRAPHY_TIMEOUT_MS
    );
  }

  return DEFAULT_OPENTOPOGRAPHY_TIMEOUT_MS;
}

export function resolveOpenTopographyProfileDeadlineMs(overrideMs?: number): number {
  if (overrideMs !== undefined) {
    if (!Number.isFinite(overrideMs) || !Number.isInteger(overrideMs) || overrideMs <= 0) {
      return DEFAULT_OPENTOPOGRAPHY_PROFILE_DEADLINE_MS;
    }
    return clampIntegerMs(
      overrideMs,
      MIN_OPENTOPOGRAPHY_PROFILE_DEADLINE_MS,
      MAX_OPENTOPOGRAPHY_PROFILE_DEADLINE_MS
    );
  }

  const parsedEnv = parseStrictPositiveIntEnv(
    process.env.OPENTOPOGRAPHY_PROFILE_DEADLINE_MS
  );
  if (parsedEnv !== null) {
    return clampIntegerMs(
      parsedEnv,
      MIN_OPENTOPOGRAPHY_PROFILE_DEADLINE_MS,
      MAX_OPENTOPOGRAPHY_PROFILE_DEADLINE_MS
    );
  }

  return DEFAULT_OPENTOPOGRAPHY_PROFILE_DEADLINE_MS;
}

export class ElevationServiceError extends Error {
  readonly code: ElevationErrorCode;
  readonly httpStatus: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: ElevationErrorCode,
    httpStatus: number,
    message: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "ElevationServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface ElevationServiceDependencies {
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly fetchFn?: typeof fetch;
  readonly timeoutMs?: number;
  readonly profileDeadlineMs?: number;
  readonly now?: () => number;
  readonly quotaState?: ElevationQuotaState;
  readonly quotaStoreBackend?: QuotaStoreBackend | null;
  readonly maxRequestsPerProfile?: number;
  readonly maxResponseBytes?: number;
  readonly samplingMethod?: ElevationSamplingMethod;
  readonly allowNonCommercialLocal?: boolean;
}

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error("OpenTopography elevation client cannot be used in browser code.");
  }
}

/**
 * Commercial OpenTopography activation stays disabled unless explicitly approved; private personal
 * hosted use requires restricted-production + explicit owner-only deployment attestation, and
 * portfolio deployments are unconditionally barred from live OpenTopography requests.
 */
function assertNonCommercialOrApproved(deps: ElevationServiceDependencies): void {
  const policy = getServerDeploymentPolicy({
    hasOpenTopoKeyOverride: Boolean(deps.apiKey),
    allowNonCommercialElevationLocal: deps.allowNonCommercialLocal,
  });

  if (policy.mode === "portfolio") {
    throw new ElevationServiceError(
      "COMMERCIAL_DISABLED",
      403,
      "Live OpenTopography elevation requests are disabled in portfolio mode."
    );
  }

  if (policy.mode === "test" || policy.mode === "local-development") {
    return;
  }

  const commercialApproved = process.env.OPENTOPOGRAPHY_COMMERCIAL_APPROVED?.trim() === "1";
  if (commercialApproved) {
    return;
  }

  const privatePersonalApproved =
    policy.mode === "restricted-production" &&
    process.env.OPENTOPOGRAPHY_PRIVATE_PERSONAL_USE_APPROVED?.trim() === "1" &&
    process.env.DEPLOYMENT_OWNER_ONLY_ACCESS_ATTESTED?.trim() === "1";
  if (privatePersonalApproved) {
    return;
  }

  throw new ElevationServiceError(
    "COMMERCIAL_DISABLED",
    403,
    process.env.OPENTOPOGRAPHY_PRIVATE_PERSONAL_USE_APPROVED?.trim() === "1" &&
      process.env.DEPLOYMENT_OWNER_ONLY_ACCESS_ATTESTED?.trim() !== "1"
      ? "OpenTopography private personal-use mode requires DEPLOYMENT_OWNER_ONLY_ACCESS_ATTESTED=1 in restricted production."
      : "OpenTopography elevation downloads are restricted in production until commercial licensing or private personal-use approvals are enabled."
  );
}

function resolveApiKey(overrideKey?: string): string {
  if (overrideKey !== undefined) {
    const trimmed = overrideKey.trim();
    if (!trimmed) {
      throw new ElevationServiceError(
        "MISSING_CREDENTIALS",
        500,
        "OpenTopography API credentials are not configured."
      );
    }
    return trimmed;
  }

  try {
    return requireServerEnv("OPENTOPOGRAPHY_API_KEY");
  } catch {
    throw new ElevationServiceError(
      "MISSING_CREDENTIALS",
      500,
      "OpenTopography API credentials are not configured."
    );
  }
}

function resolveGlobalDemBaseUrl(overrideUrl?: string): string {
  const raw =
    overrideUrl ??
    process.env.OPENTOPOGRAPHY_API_BASE_URL ??
    OPENTOPOGRAPHY_GLOBALDEM_URL;

  try {
    return validateProviderEndpointUrl(raw, {
      provider: "OpenTopography",
      allowedHosts: ["portal.opentopography.org"],
      expectedExactPath: "/API/globaldem",
    }).url;
  } catch {
    throw new ElevationServiceError(
      "PROVIDER_ERROR",
      500,
      "OpenTopography service URL configuration is invalid."
    );
  }
}

function mapProviderHttpError(status: number, headers: Headers): ElevationServiceError {
  if (status === 401 || status === 403) {
    return new ElevationServiceError(
      "PROVIDER_AUTH_ERROR",
      502,
      "OpenTopography authentication or dataset license check failed."
    );
  }
  if (status === 429) {
    const retryHeader = headers.get("retry-after");
    const parsedRetry = retryHeader ? Number.parseInt(retryHeader, 10) : Number.NaN;
    const retryAfterSeconds =
      Number.isInteger(parsedRetry) && parsedRetry > 0 ? parsedRetry : 60;
    return new ElevationServiceError(
      "PROVIDER_QUOTA_EXCEEDED",
      429,
      "OpenTopography daily request limit reached. Requests are paused without auto-retry.",
      retryAfterSeconds
    );
  }
  if (status === 400) {
    return new ElevationServiceError(
      "PROVIDER_ERROR",
      400,
      "OpenTopography rejected the requested geographic bounds or dataset parameters."
    );
  }
  return new ElevationServiceError(
    "PROVIDER_ERROR",
    502,
    "OpenTopography service returned an unexpected error."
  );
}

/**
 * Fetches and decodes a single bounded COP90 GeoTIFF cell under strict request budget,
 * timeout, response size cap, and secret-redacted error boundaries.
 */
function hasTiffMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) {
    return false;
  }
  const isLe =
    bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00;
  const isBe =
    bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a;
  return isLe || isBe;
}

function mergeByteChunks(chunks: readonly Uint8Array[], totalBytes: number): ArrayBuffer {
  if (chunks.length === 1) {
    const single = chunks[0]!;
    if (single.byteOffset === 0 && single.byteLength === single.buffer.byteLength) {
      return single.buffer as ArrayBuffer;
    }
    return single.buffer.slice(
      single.byteOffset,
      single.byteOffset + single.byteLength
    ) as ArrayBuffer;
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

async function readResponseBytesBounded(
  response: Response,
  maxBytes: number,
  controller: AbortController
): Promise<ArrayBuffer> {
  const signal = controller.signal;
  if (signal.aborted) {
    const abortErr = new Error("Aborted");
    abortErr.name = "AbortError";
    throw abortErr;
  }

  const body = (response as { readonly body?: ReadableStream<Uint8Array> | null }).body;
  if (!body || typeof body.getReader !== "function") {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      const onAbort = () => {
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        reject(abortErr);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      response.arrayBuffer().then(
        (ab) => {
          signal.removeEventListener("abort", onAbort);
          if (ab.byteLength > maxBytes) {
            controller.abort();
            reject(
              new ElevationServiceError(
                "UNSUPPORTED_RASTER_FORMAT",
                502,
                "Provider DEM response size exceeds configured safety limit."
              )
            );
            return;
          }
          resolve(ab);
        },
        (err) => {
          signal.removeEventListener("abort", onAbort);
          reject(err);
        }
      );
    });
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  const headerProbe = new Uint8Array(4);
  let headerBytes = 0;
  let received = 0;

  const abortAndCancel = async () => {
    try {
      await reader.cancel();
    } catch {
      // Ignore stream cancel errors during abort.
    }
    if (!controller.signal.aborted) {
      controller.abort();
    }
  };

  try {
    while (true) {
      if (signal.aborted) {
        await abortAndCancel();
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }

      const readPromise = reader.read();
      const { done, value } = await new Promise<ReadableStreamReadResult<Uint8Array>>(
        (resolve, reject) => {
          const onAbort = () => {
            const abortErr = new Error("Aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          };
          signal.addEventListener("abort", onAbort, { once: true });
          readPromise.then(
            (res) => {
              signal.removeEventListener("abort", onAbort);
              resolve(res);
            },
            (err) => {
              signal.removeEventListener("abort", onAbort);
              reject(err);
            }
          );
        }
      );

      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }

      if (received + value.byteLength > maxBytes) {
        await abortAndCancel();
        throw new ElevationServiceError(
          "UNSUPPORTED_RASTER_FORMAT",
          502,
          "Provider DEM response size exceeds configured safety limit."
        );
      }

      // Inspect TIFF magic bytes as soon as 4 bytes arrive so HTML/JSON error bodies
      // fail fast before accumulating megabytes into memory.
      if (headerBytes < 4) {
        const take = Math.min(4 - headerBytes, value.byteLength);
        headerProbe.set(value.subarray(0, take), headerBytes);
        headerBytes += take;
        if (headerBytes === 4 && !hasTiffMagicBytes(headerProbe)) {
          await abortAndCancel();
          throw new ElevationServiceError(
            "UNSUPPORTED_RASTER_FORMAT",
            502,
            "Provider returned non-TIFF data instead of a GeoTIFF elevation raster."
          );
        }
      }

      received += value.byteLength;
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock?.();
    } catch {
      // ignore release failures
    }
  }

  return mergeByteChunks(chunks, received);
}

export async function fetchBoundedCop90Cell(
  bbox: {
    readonly south: number;
    readonly north: number;
    readonly west: number;
    readonly east: number;
  },
  deps: ElevationServiceDependencies & { readonly effectiveTimeoutMs?: number } = {}
): Promise<DecodedGeoTiffRaster> {
  assertServerOnly();
  assertNonCommercialOrApproved(deps);

  const quotaState = deps.quotaState ?? getSharedElevationQuotaState();
  if (
    !deps.fetchFn &&
    (process.env.OPENTOPOGRAPHY_DISABLE_UPSTREAM === "1" || process.env.NODE_ENV === "test")
  ) {
    throw new ElevationServiceError(
      "BUDGET_EXCEEDED",
      429,
      "OpenTopography network requests are disabled in verification/test mode."
    );
  }

  if (
    quotaState.devBudgetLimit !== null &&
    quotaState.upstreamCallsCount >= quotaState.devBudgetLimit
  ) {
    throw new ElevationServiceError(
      "BUDGET_EXCEEDED",
      429,
      "OpenTopography development request cap reached. Request blocked before network call."
    );
  }

  const apiKey = resolveApiKey(deps.apiKey);
  const baseUrl = resolveGlobalDemBaseUrl(deps.baseUrl);
  const fetchFn = deps.fetchFn ?? fetch;
  const resolvedTimeoutMs = resolveOpenTopographyTimeoutMs(deps.timeoutMs);
  const timeoutMs =
    deps.effectiveTimeoutMs !== undefined
      ? Math.max(1, Math.min(resolvedTimeoutMs, deps.effectiveTimeoutMs))
      : resolvedTimeoutMs;
  const maxResponseBytes = deps.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;

  const url = new URL(baseUrl);
  url.searchParams.set("demtype", "COP90");
  url.searchParams.set("south", bbox.south.toFixed(6));
  url.searchParams.set("north", bbox.north.toFixed(6));
  url.searchParams.set("west", bbox.west.toFixed(6));
  url.searchParams.set("east", bbox.east.toFixed(6));
  url.searchParams.set("outputFormat", "GTiff");
  url.searchParams.set("API_Key", apiKey);

  const nowFn = deps.now ?? Date.now;
  const nowMs = nowFn();
  let activeBackend: QuotaStoreBackend | null = null;
  try {
    activeBackend = getAuthoritativeSharedQuotaBackend(
      deps.quotaStoreBackend ?? quotaState.sharedBackend
    );
  } catch (storeErr) {
    throw new ElevationServiceError(
      "PROVIDER_ERROR",
      503,
      storeErr instanceof QuotaStoreFailureError
        ? storeErr.message
        : "Quota store configuration is invalid."
    );
  }

  if (activeBackend) {
    const reservation = await reserveAuthoritativeProviderQuota({
      backend: activeBackend,
      provider: "opentopography",
      apiKeyOrAccount: apiKey,
      nowMs,
      units: 1,
    });
    if (reservation && !reservation.allowed) {
      if (
        reservation.reason === "provider-blocked" ||
        reservation.reason === "period-exhausted" ||
        reservation.reason === "period-expired" ||
        reservation.reason === "short-window-exceeded"
      ) {
        throw new ElevationServiceError(
          "PROVIDER_QUOTA_EXCEEDED",
          429,
          reservation.message,
          reservation.blocksIndefinitely ? undefined : reservation.retryAfterSeconds
        );
      }
      throw new ElevationServiceError("PROVIDER_ERROR", 503, reservation.message);
    }
  }

  // Count attempt BEFORE fetch so failed requests consume the cap strictly.
  quotaState.upstreamCallsCount += 1;

  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

  let buffer: ArrayBuffer;
  try {
    // Pass sanitized URL failures cleanly without leaking query-string API_Key.
    // Keep the AbortController active through the full binary body download, not just headers.
    const response = await fetchFn(url.toString(), {
      method: "GET",
      headers: { Accept: "image/tiff, application/octet-stream" },
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });

    if (isRejectedRedirectResponse(response)) {
      throw new ElevationServiceError(
        "PROVIDER_ERROR",
        502,
        "OpenTopography upstream redirect was rejected."
      );
    }

    if (!response.ok) {
      const mapped = mapProviderHttpError(response.status, response.headers);
      if (activeBackend && response.status === 429) {
        await reportProviderRestrictionToStore({
          backend: activeBackend,
          provider: "opentopography",
          apiKeyOrAccount: apiKey,
          nowMs: nowFn(),
          blockedUntilMs:
            nowFn() + Math.max(1, mapped.retryAfterSeconds ?? 60) * 1000,
        });
      }
      throw mapped;
    }

    const declaredLen = response.headers.get("content-length")?.trim();
    if (declaredLen && /^\d+$/.test(declaredLen)) {
      const numericLen = Number.parseInt(declaredLen, 10);
      if (Number.isSafeInteger(numericLen) && numericLen > maxResponseBytes) {
        controller.abort();
        throw new ElevationServiceError(
          "UNSUPPORTED_RASTER_FORMAT",
          502,
          "Provider DEM response size exceeds configured safety limit."
        );
      }
    }

    buffer = await readResponseBytesBounded(response, maxResponseBytes, controller);
  } catch (caught) {
    if (caught instanceof ElevationServiceError) {
      throw caught;
    }
    if (
      controller.signal.aborted ||
      (caught instanceof Error && caught.name === "AbortError")
    ) {
      throw new ElevationServiceError(
        "PROVIDER_TIMEOUT",
        504,
        "OpenTopography raster download timed out."
      );
    }
    if (caught instanceof TypeError || (caught instanceof Error && caught.message.includes("fetch"))) {
      throw new ElevationServiceError(
        "PROVIDER_ERROR",
        502,
        "Unable to reach OpenTopography service."
      );
    }
    throw new ElevationServiceError(
      "PROVIDER_ERROR",
      502,
      "Failed reading OpenTopography response."
    );
  } finally {
    clearTimeout(timeoutHandle);
  }

  try {
    return await decodeAndValidateGeoTiff(buffer, { maxResponseBytes });
  } catch (err) {
    if (err instanceof ElevationRasterError) {
      throw new ElevationServiceError(err.code, 502, err.message);
    }
    throw err;
  }
}

/**
 * Generates or retrieves a cached static terrain elevation profile for a validated
 * railway geometry and overlays live/estimated train telemetry dynamically.
 */
export async function getRouteElevationProfile(
  params: {
    readonly journey: TrainJourneyResponse;
    readonly geometryOverride?: ValidatedRouteGeometry | null;
    readonly clientKey?: string;
  },
  deps: ElevationServiceDependencies = {}
): Promise<ElevationProfileResponse> {
  assertServerOnly();

  const { journey } = params;
  const policy = getServerDeploymentPolicy({
    hasOpenTopoKeyOverride: Boolean(deps.apiKey),
    allowNonCommercialElevationLocal: deps.allowNonCommercialLocal,
  });

  if (!policy.elevation.enabled && !(deps.fetchFn !== undefined && policy.mode === "test")) {
    throw new ElevationServiceError(
      policy.elevation.reason === "missing-commercial-approval"
        ? "COMMERCIAL_DISABLED"
        : "FEATURE_DISABLED",
      policy.elevation.reason === "missing-commercial-approval" ? 403 : 503,
      policy.elevation.message
    );
  }

  if (journey.isDemo && !policy.mixedVerification.enabled && deps.fetchFn === undefined) {
    throw new ElevationServiceError(
      "DEMO_DISABLED",
      403,
      policy.mixedVerification.message
    );
  }
  const geometry = params.geometryOverride ?? journey.routeGeometry?.scheduledRoute ?? null;
  if (!geometry || (journey.routeGeometry && !journey.routeGeometry.hasValidTrackGeometry && !params.geometryOverride)) {
    throw new ElevationServiceError(
      "MISSING_GEOMETRY",
      422,
      "Valid provider railway track geometry is required to generate an elevation profile. Schematic connectors cannot be sampled as terrain corridors."
    );
  }

  const corridor = sampleValidatedRouteGeometry(geometry, journey.stops, journey);
  if (!corridor || corridor.points.length === 0) {
    throw new ElevationServiceError(
      "MISSING_GEOMETRY",
      422,
      "Unable to sample coordinate points from the available railway geometry."
    );
  }

  const quotaState = deps.quotaState ?? getSharedElevationQuotaState();
  const samplingMethod = deps.samplingMethod ?? "bilinear";

  const cacheKey = buildElevationCacheKey({
    geometryRevision: corridor.geometryRevision,
    dataset: "COP90",
    datasetVersion: "glo90-opentopo",
    samplingIntervalKm: corridor.samplingIntervalKm,
    algorithmVersion: ELEVATION_ALGORITHM_VERSION,
    samplingMethod,
  });

  const cachedStatic = quotaState.cache.get(cacheKey);
  if (cachedStatic) {
    return applyJourneyTelemetryToElevationProfile(
      cachedStatic,
      corridor,
      journey,
      true
    );
  }

  const effectiveClientKey = params.clientKey ?? "untrusted:direct";
  const globalRate = quotaState.globalRateLimiter.consume("global");
  if (!globalRate.allowed) {
    throw new ElevationServiceError(
      "PROVIDER_QUOTA_EXCEEDED",
      429,
      `Elevation capacity temporarily reached. Please wait ${globalRate.retryAfterSeconds}s.`,
      globalRate.retryAfterSeconds
    );
  }

  const rate = quotaState.rateLimiter.consume(effectiveClientKey);
  if (!rate.allowed) {
    throw new ElevationServiceError(
      "PROVIDER_QUOTA_EXCEEDED",
      429,
      `Too many elevation requests. Please wait ${rate.retryAfterSeconds}s.`,
      rate.retryAfterSeconds
    );
  }

  const existingInFlight = quotaState.inFlight.get(cacheKey);
  if (existingInFlight) {
    const sharedStatic = await existingInFlight;
    return applyJourneyTelemetryToElevationProfile(
      sharedStatic,
      corridor,
      journey,
      true
    );
  }

  const maxRequests =
    deps.maxRequestsPerProfile ?? DEFAULT_MAX_RASTER_REQUESTS_PER_PROFILE;

  let plan;
  try {
    plan = partitionSamplesIntoBoundedCells(corridor.points, { maxRequests });
  } catch (err) {
    if (err instanceof ElevationBudgetError) {
      throw new ElevationServiceError(err.code, 429, err.message);
    }
    throw err;
  }

  if (quotaState.activeUpstreamProfiles >= MAX_CONCURRENT_ELEVATION_PROFILES) {
    throw new ElevationServiceError(
      "PROVIDER_QUOTA_EXCEEDED",
      429,
      "Terrain elevation processing concurrency limit reached. Please retry shortly.",
      5
    );
  }

  quotaState.activeUpstreamProfiles += 1;

  const workPromise = (async (): Promise<ElevationProfileResponse> => {
    const elevations: (number | null)[] = new Array(corridor.points.length).fill(null);
    const dataKinds: ("sampled" | "nodata" | "out-of-bounds")[] = new Array(
      corridor.points.length
    ).fill("nodata");

    let resolvedVerticalDatum: string | null = null;
    const warnings: string[] = [];
    let requestsUsed = 0;
    const nowFn = deps.now ?? Date.now;
    const profileStartMs = nowFn();
    const profileDeadlineMs = resolveOpenTopographyProfileDeadlineMs(
      deps.profileDeadlineMs
    );

    // Fetch bounded raster cells sequentially within a strict profile-wide deadline,
    // releasing each decoded raster reference immediately after sampling its corridor points.
    for (const cell of plan.cells) {
      const remainingDeadlineMs = profileDeadlineMs - (nowFn() - profileStartMs);
      if (remainingDeadlineMs <= 0) {
        throw new ElevationServiceError(
          "PROVIDER_TIMEOUT",
          504,
          "OpenTopography terrain profile deadline exceeded before all DEM cells completed."
        );
      }

      let raster: DecodedGeoTiffRaster | null = await fetchBoundedCop90Cell(cell, {
        ...deps,
        effectiveTimeoutMs: remainingDeadlineMs,
      });
      try {
        requestsUsed += 1;

        if (resolvedVerticalDatum === null) {
          resolvedVerticalDatum = raster.verticalDatum;
        } else if (resolvedVerticalDatum !== raster.verticalDatum) {
          throw new ElevationServiceError(
            "INVALID_RASTER_METADATA",
            502,
            `Inconsistent vertical datums across DEM tiles (${resolvedVerticalDatum} vs ${raster.verticalDatum}).`
          );
        }

        for (const ptIdx of cell.pointIndices) {
          const pt = corridor.points[ptIdx]!;
          const sampled = sampleRasterElevation(raster, pt.lng, pt.lat, samplingMethod);
          if (!sampled.inBounds) {
            elevations[ptIdx] = null;
            dataKinds[ptIdx] = "out-of-bounds";
          } else if (sampled.elevationMeters === null) {
            elevations[ptIdx] = null;
            dataKinds[ptIdx] = "nodata";
          } else {
            elevations[ptIdx] = sampled.elevationMeters;
            dataKinds[ptIdx] = "sampled";
          }
        }
      } finally {
        raster = null;
      }
    }

    const validCount = elevations.filter((e) => e !== null).length;
    if (validCount === 0) {
      throw new ElevationServiceError(
        "NODATA_ONLY",
        422,
        "Decoded COP90 raster tiles contained only NoData values along this corridor."
      );
    }

    if (corridor.hasDisconnectedGaps) {
      warnings.push(
        "Route contains disconnected geometry segments; elevation chart preserves segment gaps without interpolation."
      );
    }

    const staticProfile = buildStaticElevationProfile({
      trainNumber: journey.trainNumber,
      departureDate: journey.departureDate,
      corridor,
      elevations,
      dataKinds,
      dataset: "COP90",
      samplingMethod,
      verticalDatum:
        resolvedVerticalDatum ?? "EGM2008 geoid (COP90 specification, metres)",
      isSimulated: false,
      requestCountUsed: requestsUsed,
      estimatedRasterMemoryBytes: plan.totalEstimatedBytes,
      warnings,
    });

    quotaState.cache.set(cacheKey, staticProfile);
    return staticProfile;
  })();

  quotaState.inFlight.set(cacheKey, workPromise);
  try {
    const staticProfile = await workPromise;
    return applyJourneyTelemetryToElevationProfile(
      staticProfile,
      corridor,
      journey,
      false
    );
  } finally {
    quotaState.inFlight.delete(cacheKey);
    quotaState.activeUpstreamProfiles = Math.max(0, quotaState.activeUpstreamProfiles - 1);
  }
}
