/**
 * Pure state and interaction helpers for non-modal railway map inspection popups
 * and single-winner prioritized feature click arbitration (`P3-6`, `A11Y-3`).
 */

export type ActiveMapPopupKind = "station" | "elevation" | "weather" | "discovery";

export interface RenderedMapFeatureCandidate {
  readonly layerId: string;
  readonly properties?: Record<string, unknown> | null;
  readonly coordinates?: readonly [number, number] | null;
}

export type MapClickResolution =
  | { readonly kind: "station"; readonly stationKey: string }
  | { readonly kind: "discovery-cluster"; readonly clusterId: number; readonly coordinates: readonly [number, number] }
  | { readonly kind: "discovery-feature"; readonly featureId: string }
  | null;

const CLICK_PRIORITY_ORDER: readonly string[] = [
  "rail-stations-hit",
  "discovery-clusters",
  "discovery-icons",
  "discovery-points",
];

/**
 * Resolves at most one winning interactive target when multiple rendered MapLibre layers
 * overlap under a single pointer click (`P3-6`), preventing simultaneous station and
 * discovery popup handlers from firing together.
 */
export function resolvePriorityMapFeatureClick(
  candidates: readonly RenderedMapFeatureCandidate[]
): MapClickResolution {
  for (const targetLayer of CLICK_PRIORITY_ORDER) {
    for (const candidate of candidates) {
      if (candidate.layerId !== targetLayer) {
        continue;
      }
      const props = candidate.properties ?? {};
      if (targetLayer === "rail-stations-hit" && typeof props.key === "string") {
        return { kind: "station", stationKey: props.key };
      }
      if (
        targetLayer === "discovery-clusters" &&
        typeof props.cluster_id === "number" &&
        candidate.coordinates &&
        candidate.coordinates.length >= 2
      ) {
        return {
          kind: "discovery-cluster",
          clusterId: props.cluster_id,
          coordinates: [candidate.coordinates[0], candidate.coordinates[1]],
        };
      }
      if (
        (targetLayer === "discovery-icons" || targetLayer === "discovery-points") &&
        typeof props.id === "string"
      ) {
        return { kind: "discovery-feature", featureId: props.id };
      }
    }
  }
  return null;
}

/**
 * Determines which single non-modal inspection popup is currently active so station,
 * terrain, weather, and discovery cards never stack or conflict visually.
 */
export function resolveActiveMapPopupKind(params: {
  readonly hasSelectedStation: boolean;
  readonly hasSelectedElevation: boolean;
  readonly hasSelectedWeather: boolean;
  readonly hasSelectedDiscovery: boolean;
}): ActiveMapPopupKind | null {
  if (params.hasSelectedStation) return "station";
  if (params.hasSelectedElevation) return "elevation";
  if (params.hasSelectedDiscovery) return "discovery";
  if (params.hasSelectedWeather) return "weather";
  return null;
}
