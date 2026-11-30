import type {
  AppDeploymentMode,
  FeatureGateStatus,
  PublicFeatureCapabilities,
} from "./capabilities";
import {
  getQuotaStoreBackendInfo,
  hasStableProviderAccountScope,
  resolveProviderAccountingPolicy,
} from "./quota-store";
import { resolveConfiguredUpstashBackend } from "./quota-upstash";

/**
 * Centralized, strictly server-only deployment & feature policy evaluator.
 *
 * Fail-closed design rules:
 * - Unknown, missing, or malformed `NODE_ENV` or `APP_DEPLOYMENT_MODE` evaluates to `restricted-production`.
 * - `NODE_ENV=production` CANNOT be downgraded to `local-development` by any env variable.
 * - Malformed boolean flags (`"yes"`, `"maybe"`, etc.) fail closed (`disabled`).
 * - Demo and mixed-verification modes default to disabled everywhere and are unconditionally
 *   blocked in `restricted-production`.
 * - Public live provider features require explicit compliance/licensing approvals, credentials,
 *   AND a durable external quota backend (`isDurable: true`) in `restricted-production`.
 */

export type TrustedProxyMode = "none" | "vercel" | "cloudflare" | "reverse-proxy";

export interface ServerDeploymentPolicy extends PublicFeatureCapabilities {
  readonly durableQuotaAvailable: boolean;
  readonly trustedProxyMode: TrustedProxyMode;
  readonly hasInvalidConfig: boolean;
  readonly upstreamNetworkDisabled: {
    readonly railradar: boolean;
    readonly opentopography: boolean;
    readonly openweather: boolean;
    readonly overpass: boolean;
  };
}

export interface PolicyEvaluationOverrides {
  /** Strictly for unit tests injecting mocked dependencies cleanly in `test` mode. */
  readonly hasRailRadarKeyOverride?: boolean;
  readonly hasOpenTopoKeyOverride?: boolean;
  readonly hasOpenWeatherKeyOverride?: boolean;
  readonly enforceCredentialsInTest?: boolean;
  readonly allowNonCommercialElevationLocal?: boolean;
  readonly allowNonCommercialDiscoveryLocal?: boolean;
}

interface ParsedBooleanResult {
  readonly value: boolean;
  readonly malformed: boolean;
}

function parseStrictBooleanEnv(
  raw: string | undefined,
  defaultValue: boolean
): ParsedBooleanResult {
  if (raw === undefined) {
    return { value: defaultValue, malformed: false };
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "") {
    return { value: defaultValue, malformed: false };
  }
  if (normalized === "1" || normalized === "true") {
    return { value: true, malformed: false };
  }
  if (normalized === "0" || normalized === "false") {
    return { value: false, malformed: false };
  }
  // Malformed boolean configuration fails closed.
  return { value: false, malformed: true };
}

function hasNonEmptyEnv(name: string): boolean {
  const val = process.env[name];
  return typeof val === "string" && val.trim().length > 0;
}

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error("Server deployment policy cannot execute in browser code.");
  }
}

export function resolveTrustedProxyPolicy(): {
  readonly mode: TrustedProxyMode;
  readonly malformed: boolean;
} {
  assertServerOnly();
  const raw = process.env.TRUSTED_PROXY_MODE;
  if (raw === undefined || raw.trim() === "") {
    return { mode: "none", malformed: false };
  }
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === "none" ||
    normalized === "vercel" ||
    normalized === "cloudflare" ||
    normalized === "reverse-proxy"
  ) {
    return { mode: normalized, malformed: false };
  }
  return { mode: "none", malformed: true };
}

function resolveDeploymentMode(): {
  readonly mode: AppDeploymentMode;
  readonly malformed: boolean;
} {
  const rawNodeEnv = process.env.NODE_ENV;
  const rawAppMode = process.env.APP_DEPLOYMENT_MODE?.trim().toLowerCase();
  const portfolioFlag = parseStrictBooleanEnv(
    process.env.PORTFOLIO_MODE_ENABLED,
    false
  );

  let appModeMalformed = portfolioFlag.malformed;
  if (
    rawAppMode !== undefined &&
    rawAppMode !== "" &&
    rawAppMode !== "restricted-production" &&
    rawAppMode !== "portfolio" &&
    rawAppMode !== "local-development"
  ) {
    appModeMalformed = true;
  }

  // Conflicting restricted-production + portfolio enable flags fail closed.
  if (rawAppMode === "restricted-production" && portfolioFlag.value) {
    return { mode: "restricted-production", malformed: true };
  }

  const nodeEnvMissingOrUnknown =
    rawNodeEnv !== "production" &&
    rawNodeEnv !== "test" &&
    rawNodeEnv !== "development";

  // Malformed flags, missing/unknown NODE_ENV, or explicit restricted-production lock fail closed.
  if (appModeMalformed || nodeEnvMissingOrUnknown) {
    return { mode: "restricted-production", malformed: true };
  }

  if (rawAppMode === "restricted-production") {
    return { mode: "restricted-production", malformed: false };
  }

  // Production-compatible Portfolio showcase mode uses curated synthetic fixtures only.
  if (rawAppMode === "portfolio" || portfolioFlag.value) {
    return { mode: "portfolio", malformed: false };
  }

  if (rawNodeEnv === "production") {
    return { mode: "restricted-production", malformed: false };
  }

  if (rawNodeEnv === "test") {
    return { mode: "test", malformed: false };
  }

  return { mode: "local-development", malformed: false };
}

function gateDisabled(
  reason: FeatureGateStatus["reason"],
  message: string
): FeatureGateStatus {
  return { enabled: false, reason, message };
}

function gateEnabled(message: string): FeatureGateStatus {
  return { enabled: true, reason: "enabled", message };
}

export function getServerDeploymentPolicy(
  overrides: PolicyEvaluationOverrides = {}
): ServerDeploymentPolicy {
  assertServerOnly();

  const { mode, malformed: modeMalformed } = resolveDeploymentMode();
  const isRestrictedProd = mode === "restricted-production";
  const isPortfolioMode = mode === "portfolio";
  const quotaBackend = getQuotaStoreBackendInfo();
  const configuredUpstash = resolveConfiguredUpstashBackend();
  const quotaStoreVerifiedFlag = parseStrictBooleanEnv(
    process.env.QUOTA_STORE_DEPLOYED_VERIFIED,
    false
  );
  const proxyPolicy = resolveTrustedProxyPolicy();

  const effectiveQuotaStage = quotaBackend.isDurable
    ? quotaBackend.implementationStage
    : configuredUpstash.backend?.implementationStage ?? "process-local-only";

  const durableQuotaAvailable =
    ((quotaBackend.isDurable && quotaBackend.kind === "external-atomic") ||
      (configuredUpstash.backend !== null && !configuredUpstash.malformedConfig)) &&
    effectiveQuotaStage === "deployed-store-verified" &&
    quotaStoreVerifiedFlag.value &&
    !configuredUpstash.malformedConfig &&
    !quotaStoreVerifiedFlag.malformed;

  let hasInvalidConfig =
    modeMalformed ||
    proxyPolicy.malformed ||
    quotaStoreVerifiedFlag.malformed ||
    configuredUpstash.malformedConfig;

  // 1. Demo & Mixed Verification (always default disabled; blocked in restricted-production)
  const demoFlag = parseStrictBooleanEnv(process.env.DEMO_MODE_ENABLED, false);
  const mixedFlag = parseStrictBooleanEnv(process.env.MIXED_VERIFICATION_ENABLED, false);
  if (demoFlag.malformed || mixedFlag.malformed) {
    hasInvalidConfig = true;
  }

  let demo: FeatureGateStatus;
  if (isRestrictedProd) {
    demo = gateDisabled(
      "disabled-by-policy",
      "Demo and verification modes are disabled in restricted production."
    );
  } else if (demoFlag.malformed) {
    demo = gateDisabled("invalid-configuration", "Demo mode configuration is invalid.");
  } else if (isPortfolioMode) {
    demo = gateEnabled(
      "Portfolio showcase active using curated synthetic train journeys only."
    );
  } else if (!demoFlag.value) {
    demo = gateDisabled(
      "disabled-by-flag",
      "Demo verification mode is disabled (set DEMO_MODE_ENABLED=1 in local development to opt in)."
    );
  } else {
    demo = gateEnabled("Authorized local demo fixture mode active.");
  }

  let mixedVerification: FeatureGateStatus;
  if (mixedFlag.malformed) {
    mixedVerification = gateDisabled(
      "invalid-configuration",
      "Mixed-data verification configuration is invalid."
    );
  } else if (isRestrictedProd || isPortfolioMode || !demo.enabled) {
    mixedVerification = gateDisabled(
      "disabled-by-policy",
      "Mixed-data verification is disabled in portfolio and restricted-production modes."
    );
  } else if (!mixedFlag.value) {
    mixedVerification = gateDisabled(
      "disabled-by-flag",
      "Mixed-data verification is disabled by default (set MIXED_VERIFICATION_ENABLED=1 in local development)."
    );
  } else {
    mixedVerification = gateEnabled("Authorized local mixed verification active.");
  }

  const enforceCredentialPresence =
    isRestrictedProd || mode === "local-development" || Boolean(overrides.enforceCredentialsInTest);

  // 2. RailRadar Live Search & Tracking
  const railFlag = parseStrictBooleanEnv(
    process.env.RAILRADAR_LIVE_ENABLED,
    !isRestrictedProd
  );
  const railRights = parseStrictBooleanEnv(
    process.env.RAILRADAR_USAGE_RIGHTS_APPROVED,
    false
  );
  const railAccountingPolicy = resolveProviderAccountingPolicy("railradar");
  if (railFlag.malformed || railRights.malformed || railAccountingPolicy.hasInvalidPeriodConfig) {
    hasInvalidConfig = true;
  }
  const hasRailKey =
    Boolean(overrides.hasRailRadarKeyOverride) || hasNonEmptyEnv("RAILRADAR_API_KEY");

  let liveTracking: FeatureGateStatus;
  if (isPortfolioMode) {
    liveTracking = gateDisabled(
      "disabled-by-policy",
      "Live train search and tracking are disabled in portfolio mode (curated sample catalog active)."
    );
  } else if (railFlag.malformed || railRights.malformed || railAccountingPolicy.hasInvalidPeriodConfig) {
    liveTracking = gateDisabled(
      "invalid-configuration",
      "Live rail tracking or rate-limit configuration is invalid."
    );
  } else if (!railFlag.value) {
    liveTracking = gateDisabled(
      isRestrictedProd ? "disabled-by-policy" : "disabled-by-flag",
      "Live train search and journey tracking are disabled by deployment policy."
    );
  } else if (isRestrictedProd && !railRights.value) {
    liveTracking = gateDisabled(
      "missing-usage-rights",
      "Live train tracking is disabled in production until RailRadar usage and redistribution rights are established."
    );
  } else if (isRestrictedProd && !durableQuotaAvailable) {
    liveTracking = gateDisabled(
      "missing-durable-quota",
      "Live train tracking is disabled in production because no shared durable quota store is configured."
    );
  } else if (isRestrictedProd && !hasStableProviderAccountScope("railradar")) {
    liveTracking = gateDisabled(
      "missing-durable-quota",
      "Live train tracking requires an explicit non-secret RAILRADAR_ACCOUNT_ID in production."
    );
  } else if (enforceCredentialPresence && !hasRailKey) {
    liveTracking = gateDisabled(
      "missing-credentials",
      "RailRadar API credentials are not configured."
    );
  } else {
    liveTracking = gateEnabled("Controlled live train search and tracking enabled.");
  }

  // 3. MapTiler Basemap
  const maptilerFlag = parseStrictBooleanEnv(
    process.env.MAPTILER_ENABLED,
    !isRestrictedProd && !isPortfolioMode
  );
  const maptilerProdReadyFlag = parseStrictBooleanEnv(
    process.env.MAPTILER_PRODUCTION_KEY_READY,
    false
  );
  if (maptilerFlag.malformed || maptilerProdReadyFlag.malformed) {
    hasInvalidConfig = true;
  }
  const hasMaptilerKey = hasNonEmptyEnv("NEXT_PUBLIC_MAPTILER_KEY");

  let mapTiles: FeatureGateStatus;
  if (isPortfolioMode) {
    mapTiles = gateDisabled(
      "disabled-by-policy",
      "External MapTiler vector tiles are disabled in portfolio mode (using simplified local corridor route map)."
    );
  } else if (maptilerFlag.malformed || maptilerProdReadyFlag.malformed) {
    mapTiles = gateDisabled(
      "invalid-configuration",
      "MapTiler configuration flags are invalid."
    );
  } else if (!maptilerFlag.value) {
    mapTiles = gateDisabled(
      isRestrictedProd ? "disabled-by-policy" : "disabled-by-flag",
      "Interactive MapTiler tiles are disabled by deployment policy."
    );
  } else if (isRestrictedProd && !maptilerProdReadyFlag.value) {
    mapTiles = gateDisabled(
      "missing-origin-restriction-ack",
      "Production MapTiler maps are disabled until a separate origin-restricted production key and plan are confirmed."
    );
  } else if (enforceCredentialPresence && !hasMaptilerKey) {
    mapTiles = gateDisabled(
      "missing-credentials",
      "MapTiler public API key (NEXT_PUBLIC_MAPTILER_KEY) is not configured."
    );
  } else {
    mapTiles = gateEnabled("Interactive MapTiler basemap enabled.");
  }

  // 4. OpenTopography Elevation
  const elevationFlag = parseStrictBooleanEnv(
    process.env.ELEVATION_ENABLED,
    !isRestrictedProd && !isPortfolioMode
  );
  const elevationCommercialFlag = parseStrictBooleanEnv(
    process.env.OPENTOPOGRAPHY_COMMERCIAL_APPROVED,
    false
  );
  const elevationPrivatePersonalFlag = parseStrictBooleanEnv(
    process.env.OPENTOPOGRAPHY_PRIVATE_PERSONAL_USE_APPROVED,
    false
  );
  const ownerOnlyAccessAttestedFlag = parseStrictBooleanEnv(
    process.env.DEPLOYMENT_OWNER_ONLY_ACCESS_ATTESTED,
    false
  );
  const elevationAccountingPolicy = resolveProviderAccountingPolicy("opentopography");
  if (
    elevationFlag.malformed ||
    elevationCommercialFlag.malformed ||
    elevationPrivatePersonalFlag.malformed ||
    ownerOnlyAccessAttestedFlag.malformed ||
    elevationAccountingPolicy.hasInvalidPeriodConfig
  ) {
    hasInvalidConfig = true;
  }
  const hasElevationKey =
    Boolean(overrides.hasOpenTopoKeyOverride) ||
    hasNonEmptyEnv("OPENTOPOGRAPHY_API_KEY");

  const elevationUsageApproved =
    elevationCommercialFlag.value ||
    (isRestrictedProd &&
      elevationPrivatePersonalFlag.value &&
      ownerOnlyAccessAttestedFlag.value);

  let elevation: FeatureGateStatus;
  if (isPortfolioMode) {
    elevation = gateDisabled(
      "disabled-by-policy",
      "Live OpenTopography elevation requests are disabled in portfolio mode."
    );
  } else if (
    elevationFlag.malformed ||
    elevationCommercialFlag.malformed ||
    elevationPrivatePersonalFlag.malformed ||
    ownerOnlyAccessAttestedFlag.malformed ||
    elevationAccountingPolicy.hasInvalidPeriodConfig
  ) {
    elevation = gateDisabled(
      "invalid-configuration",
      "Elevation policy or quota configuration is invalid."
    );
  } else if (!elevationFlag.value) {
    elevation = gateDisabled(
      isRestrictedProd ? "disabled-by-policy" : "disabled-by-flag",
      "Terrain elevation profiling is disabled by deployment policy."
    );
  } else if (isRestrictedProd && !elevationUsageApproved) {
    elevation = gateDisabled(
      "missing-commercial-approval",
      elevationPrivatePersonalFlag.value && !ownerOnlyAccessAttestedFlag.value
        ? "OpenTopography private personal-use mode requires DEPLOYMENT_OWNER_ONLY_ACCESS_ATTESTED=1 in restricted production."
        : "OpenTopography elevation is disabled in production without explicit commercial licensing or private personal-use approval."
    );
  } else if (isRestrictedProd && !durableQuotaAvailable) {
    elevation = gateDisabled(
      "missing-durable-quota",
      "Elevation profiling is disabled in production because no shared durable quota store is configured."
    );
  } else if (isRestrictedProd && !hasStableProviderAccountScope("opentopography")) {
    elevation = gateDisabled(
      "missing-durable-quota",
      "Production elevation profiling requires an explicit non-secret OPENTOPOGRAPHY_ACCOUNT_ID."
    );
  } else if (enforceCredentialPresence && !hasElevationKey && !overrides.allowNonCommercialElevationLocal) {
    elevation = gateDisabled(
      "missing-credentials",
      "OpenTopography API credentials are not configured."
    );
  } else {
    elevation = gateEnabled(
      elevationCommercialFlag.value
        ? "Controlled terrain elevation profiling enabled."
        : "Controlled private personal-use terrain elevation profiling enabled."
    );
  }

  // 5. OpenWeather Weather Intelligence
  const weatherFlag = parseStrictBooleanEnv(
    process.env.WEATHER_ENABLED,
    !isRestrictedProd && !isPortfolioMode
  );
  const weatherBrandFlag = parseStrictBooleanEnv(
    process.env.OPENWEATHER_BRAND_COMPLIANCE_APPROVED,
    false
  );
  if (weatherFlag.malformed || weatherBrandFlag.malformed) {
    hasInvalidConfig = true;
  }
  const hasWeatherKey =
    Boolean(overrides.hasOpenWeatherKeyOverride) ||
    hasNonEmptyEnv("OPENWEATHER_API_KEY");

  let weather: FeatureGateStatus;
  if (isPortfolioMode) {
    weather = gateDisabled(
      "disabled-by-policy",
      "Live OpenWeather forecast requests are disabled in portfolio mode."
    );
  } else if (weatherFlag.malformed || weatherBrandFlag.malformed) {
    weather = gateDisabled(
      "invalid-configuration",
      "Weather policy configuration is invalid."
    );
  } else if (!weatherFlag.value) {
    weather = gateDisabled(
      isRestrictedProd ? "disabled-by-policy" : "disabled-by-flag",
      "Journey weather is disabled by deployment policy."
    );
  } else if (isRestrictedProd && !weatherBrandFlag.value) {
    weather = gateDisabled(
      "missing-brand-compliance",
      "Production weather is disabled until official OpenWeather logo branding and licensing compliance are completed."
    );
  } else if (isRestrictedProd && !durableQuotaAvailable) {
    weather = gateDisabled(
      "missing-durable-quota",
      "Journey weather is disabled in production because no shared durable quota store is configured."
    );
  } else if (isRestrictedProd && !hasStableProviderAccountScope("openweather")) {
    weather = gateDisabled(
      "missing-durable-quota",
      "Production weather requires an explicit non-secret OPENWEATHER_ACCOUNT_ID."
    );
  } else if (enforceCredentialPresence && !hasWeatherKey) {
    weather = gateDisabled(
      "missing-credentials",
      "OpenWeather API credentials are not configured."
    );
  } else {
    weather = gateEnabled("Controlled journey weather enabled.");
  }

  // 6. Overpass Geographical Discovery
  const discoveryFlag = parseStrictBooleanEnv(
    process.env.DISCOVERY_ENABLED,
    !isRestrictedProd && !isPortfolioMode
  );
  const overpassVerifiedFlag = parseStrictBooleanEnv(
    process.env.OVERPASS_PROVIDER_VERIFIED,
    false
  );
  if (discoveryFlag.malformed || overpassVerifiedFlag.malformed) {
    hasInvalidConfig = true;
  }

  let discovery: FeatureGateStatus;
  if (isPortfolioMode) {
    discovery = gateDisabled(
      "disabled-by-policy",
      "Live Overpass geographical discovery requests are disabled in portfolio mode."
    );
  } else if (discoveryFlag.malformed || overpassVerifiedFlag.malformed) {
    discovery = gateDisabled(
      "invalid-configuration",
      "Geographical discovery configuration is invalid."
    );
  } else if (!discoveryFlag.value) {
    discovery = gateDisabled(
      isRestrictedProd ? "disabled-by-policy" : "disabled-by-flag",
      "Geographical discovery is disabled by deployment policy."
    );
  } else if (
    isRestrictedProd &&
    (!overpassVerifiedFlag.value || !hasNonEmptyEnv("OVERPASS_API_URL"))
  ) {
    discovery = gateDisabled(
      "unverified-provider",
      "Geographical discovery is disabled in production until a verified dedicated OSM Overpass provider is configured."
    );
  } else if (isRestrictedProd && !durableQuotaAvailable) {
    discovery = gateDisabled(
      "missing-durable-quota",
      "Geographical discovery is disabled in production because no shared durable quota store is configured."
    );
  } else if (isRestrictedProd && !hasStableProviderAccountScope("overpass")) {
    discovery = gateDisabled(
      "missing-durable-quota",
      "Production geographical discovery requires an explicit non-secret OVERPASS_ACCOUNT_ID."
    );
  } else {
    discovery = gateEnabled("Controlled geographical discovery enabled.");
  }

  return {
    mode,
    demo,
    mixedVerification,
    liveTracking,
    mapTiles,
    elevation,
    weather,
    discovery,
    durableQuotaAvailable,
    trustedProxyMode: proxyPolicy.mode,
    hasInvalidConfig,
    upstreamNetworkDisabled: {
      railradar: process.env.RAILRADAR_DISABLE_UPSTREAM === "1",
      opentopography: process.env.OPENTOPOGRAPHY_DISABLE_UPSTREAM === "1",
      openweather: process.env.OPENWEATHER_DISABLE_UPSTREAM === "1",
      overpass: process.env.OVERPASS_DISABLE_UPSTREAM === "1",
    },
  };
}

/**
 * Projects only safe, non-secret capability flags for serialization to Client Components.
 */
export function getPublicFeatureCapabilities(
  policy: ServerDeploymentPolicy = getServerDeploymentPolicy()
): PublicFeatureCapabilities {
  return {
    mode: policy.mode,
    demo: policy.demo,
    mixedVerification: policy.mixedVerification,
    liveTracking: policy.liveTracking,
    mapTiles: policy.mapTiles,
    elevation: policy.elevation,
    weather: policy.weather,
    discovery: policy.discovery,
  };
}
