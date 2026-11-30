/**
 * Client-safe feature availability and demo validation metadata.
 *
 * Server secrets, private approval records, and internal configuration flags
 * must never be added to this module.
 *
 * Build-time vs Runtime Boundary:
 * Static pages (such as `/` and `/saved`) evaluate `getPublicFeatureCapabilities()`
 * at prerender/build time so UI shells stay fast and fail-closed by default, while
 * dynamic SSR pages (`/journey/[number]/[date]`, `/map`) and API route handlers always
 * re-evaluate `getServerDeploymentPolicy()` authoritatively on each incoming request.
 */

export type AppDeploymentMode =
  | "restricted-production"
  | "portfolio"
  | "local-development"
  | "test";

export type FeatureAvailabilityReason =
  | "enabled"
  | "disabled-by-policy"
  | "disabled-by-flag"
  | "invalid-configuration"
  | "missing-credentials"
  | "missing-durable-quota"
  | "missing-usage-rights"
  | "missing-origin-restriction-ack"
  | "missing-commercial-approval"
  | "missing-brand-compliance"
  | "unverified-provider";

export interface FeatureGateStatus {
  readonly enabled: boolean;
  readonly reason: FeatureAvailabilityReason;
  readonly message: string;
}

export interface PublicFeatureCapabilities {
  readonly mode: AppDeploymentMode;
  readonly demo: FeatureGateStatus;
  readonly mixedVerification: FeatureGateStatus;
  readonly liveTracking: FeatureGateStatus;
  readonly mapTiles: FeatureGateStatus;
  readonly elevation: FeatureGateStatus;
  readonly weather: FeatureGateStatus;
  readonly discovery: FeatureGateStatus;
}

export const SUPPORTED_DEMO_JOURNEY_SCENARIOS = [
  "running",
  "completed",
  "dense",
  "estimated",
  "stale",
  "outdated",
  "diverted",
  "schematic",
  "cancelled",
  "missing-location",
  "partial",
] as const;

export type SupportedDemoJourneyScenario =
  (typeof SUPPORTED_DEMO_JOURNEY_SCENARIOS)[number];

const DEMO_SCENARIO_SET = new Set<string>(SUPPORTED_DEMO_JOURNEY_SCENARIOS);

export const SUPPORTED_DEMO_JOURNEY_TRAIN_NUMBERS = ["12951", "02951"] as const;
const DEMO_TRAIN_NUMBER_SET = new Set<string>(SUPPORTED_DEMO_JOURNEY_TRAIN_NUMBERS);

export const SUPPORTED_WEATHER_DEMO_VARIANTS = [
  "clear",
  "cloudy",
  "rainy",
  "thunderstorm",
  "missing-data",
  "partial",
  "stale",
  "out-of-horizon",
  "running",
] as const;

const WEATHER_DEMO_VARIANT_SET = new Set<string>(SUPPORTED_WEATHER_DEMO_VARIANTS);

export const SUPPORTED_DISCOVERY_DEMO_VARIANTS = [
  "empty",
  "partial",
  "default",
  "running",
] as const;

const DISCOVERY_DEMO_VARIANT_SET = new Set<string>(SUPPORTED_DISCOVERY_DEMO_VARIANTS);

export function isSupportedDemoJourneyScenario(
  value: string | null | undefined
): value is SupportedDemoJourneyScenario {
  return typeof value === "string" && DEMO_SCENARIO_SET.has(value.trim());
}

export function isSupportedDemoJourneyTrainNumber(trainNumber: string | null | undefined): boolean {
  return typeof trainNumber === "string" && DEMO_TRAIN_NUMBER_SET.has(trainNumber.trim());
}

export function isSupportedWeatherDemoVariant(value: string | null | undefined): boolean {
  return typeof value === "string" && WEATHER_DEMO_VARIANT_SET.has(value.trim());
}

export function isSupportedDiscoveryDemoVariant(value: string | null | undefined): boolean {
  return typeof value === "string" && DISCOVERY_DEMO_VARIANT_SET.has(value.trim());
}

export const RESTRICTED_DEFAULT_CAPABILITIES: PublicFeatureCapabilities = Object.freeze({
  mode: "restricted-production",
  demo: Object.freeze({
    enabled: false,
    reason: "disabled-by-policy",
    message: "Demo verification mode is disabled in this environment.",
  }),
  mixedVerification: Object.freeze({
    enabled: false,
    reason: "disabled-by-policy",
    message: "Mixed-data verification is disabled in this environment.",
  }),
  liveTracking: Object.freeze({
    enabled: false,
    reason: "disabled-by-policy",
    message:
      "Live train search and tracking are disabled in this deployment until usage rights and durable quota protections are active.",
  }),
  mapTiles: Object.freeze({
    enabled: false,
    reason: "disabled-by-policy",
    message:
      "Interactive MapTiler basemap tiles are disabled until a production origin-restricted key is activated.",
  }),
  elevation: Object.freeze({
    enabled: false,
    reason: "disabled-by-policy",
    message:
      "Terrain elevation profiling is disabled in this deployment pending commercial dataset approval and durable quota enforcement.",
  }),
  weather: Object.freeze({
    enabled: false,
    reason: "disabled-by-policy",
    message:
      "Journey weather is disabled in this deployment pending branding compliance and durable quota enforcement.",
  }),
  discovery: Object.freeze({
    enabled: false,
    reason: "disabled-by-policy",
    message:
      "Geographical discovery is disabled in this deployment until a verified production OSM provider and durable quota enforcement are configured.",
  }),
});
