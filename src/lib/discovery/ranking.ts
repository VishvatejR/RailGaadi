import distance from "@turf/distance";
import { point } from "@turf/helpers";
import type { DiscoveredGeoFeature, OsmElementType } from "./types";

const OSM_TYPE_PRIORITY: Record<OsmElementType, number> = {
  relation: 3,
  way: 2,
  node: 1,
};

const STRICT_OVERLAP_NODE_THRESHOLD_KM = 0.03; // 30m exact centroid/node-of-way overlap

function pickPreferredFeature(
  a: DiscoveredGeoFeature,
  b: DiscoveredGeoFeature
): DiscoveredGeoFeature {
  if (a.isUnnamed !== b.isUnnamed) {
    return a.isUnnamed ? b : a;
  }
  if (a.routeAssociation.isAlignmentVerified !== b.routeAssociation.isAlignmentVerified) {
    return a.routeAssociation.isAlignmentVerified ? a : b;
  }
  const richA =
    (a.facts.wikipediaUrl ? 2 : 0) +
    (a.facts.wikidataUrl ? 1 : 0) +
    (a.elevationMeters !== null ? 1 : 0) +
    OSM_TYPE_PRIORITY[a.osmType];
  const richB =
    (b.facts.wikipediaUrl ? 2 : 0) +
    (b.facts.wikidataUrl ? 1 : 0) +
    (b.elevationMeters !== null ? 1 : 0) +
    OSM_TYPE_PRIORITY[b.osmType];
  if (richA !== richB) {
    return richA > richB ? a : b;
  }
  return a.routeAssociation.distanceFromRouteKm <= b.routeAssociation.distanceFromRouteKm
    ? a
    : b;
}

/**
 * Deterministic importance scoring blending category relevance, route relation,
 * proximity, and metadata richness.
 */
export function computeDiscoveryRankingScore(
  feature: Pick<
    DiscoveredGeoFeature,
    "isUnnamed" | "category" | "routeAssociation" | "elevationMeters" | "facts"
  >,
  baseImportance: number
): number {
  let score = baseImportance;

  if (feature.routeAssociation.relation === "crosses-route") {
    score += 24;
  } else if (feature.routeAssociation.relation === "along-route") {
    score += 14;
  }

  if (feature.routeAssociation.isAlignmentVerified) {
    score += 10;
  }

  const proximityBonus = Math.max(
    0,
    20 - feature.routeAssociation.distanceFromRouteKm * 4
  );
  score += proximityBonus;

  if (!feature.isUnnamed) score += 12;
  if (feature.facts.wikipediaUrl || feature.facts.wikidataUrl) score += 8;
  if (feature.elevationMeters !== null) score += 4;
  if (feature.facts.population !== null && feature.facts.population >= 100_000) {
    score += 8;
  }

  return Math.round(score * 10) / 10;
}

function hasStrongSharedIdentity(
  a: DiscoveredGeoFeature,
  b: DiscoveredGeoFeature
): boolean {
  if (a.category !== b.category) {
    return false;
  }

  // Distinct railway bridges, viaducts, and tunnels are NEVER merged merely by name+distance
  if (a.category === "railway_structure" || b.category === "railway_structure") {
    return Boolean(
      a.facts.wikidataUrl &&
        b.facts.wikidataUrl &&
        a.facts.wikidataUrl === b.facts.wikidataUrl
    );
  }

  // Explicit shared Wikidata item indicates the exact same entity across node/way records
  if (
    a.facts.wikidataUrl &&
    b.facts.wikidataUrl &&
    a.facts.wikidataUrl === b.facts.wikidataUrl
  ) {
    return true;
  }

  // For a node+way pair representing the exact same named non-rail entity within 30m
  if (
    a.name &&
    b.name &&
    a.name.trim().toLowerCase() === b.name.trim().toLowerCase() &&
    a.osmType !== b.osmType
  ) {
    const distKm = distance(
      point([a.coordinates.lng, a.coordinates.lat]),
      point([b.coordinates.lng, b.coordinates.lat]),
      { units: "kilometers" }
    );
    return Number.isFinite(distKm) && distKm <= STRICT_OVERLAP_NODE_THRESHOLD_KM;
  }

  return false;
}

/**
 * Deduplicates strictly by exact `osmType/osmId` AND verified shared identity
 * (matching Wikidata URI or node/way centroid pair <= 30m), retaining separate distinct
 * bridges, tunnels, or nearby features whenever uncertain.
 */
export function deduplicateAndRankDiscoveryFeaturesWithStats(
  features: readonly DiscoveredGeoFeature[]
): {
  readonly ranked: readonly DiscoveredGeoFeature[];
  readonly dedupedMergedCount: number;
} {
  let mergedCount = 0;
  const byId = new Map<string, DiscoveredGeoFeature>();

  for (const feat of features) {
    const existing = byId.get(feat.id);
    if (existing) {
      mergedCount += 1;
      byId.set(feat.id, pickPreferredFeature(existing, feat));
    } else {
      byId.set(feat.id, feat);
    }
  }

  const deduped: DiscoveredGeoFeature[] = [];
  for (const candidate of byId.values()) {
    const matchIndex = deduped.findIndex((kept) =>
      hasStrongSharedIdentity(kept, candidate)
    );

    if (matchIndex === -1) {
      deduped.push(candidate);
    } else {
      mergedCount += 1;
      deduped[matchIndex] = pickPreferredFeature(deduped[matchIndex]!, candidate);
    }
  }

  const ranked = deduped.sort((a, b) => {
    if (b.rankingScore !== a.rankingScore) {
      return b.rankingScore - a.rankingScore;
    }
    if (a.routeAssociation.distanceFromRouteKm !== b.routeAssociation.distanceFromRouteKm) {
      return a.routeAssociation.distanceFromRouteKm - b.routeAssociation.distanceFromRouteKm;
    }
    return a.id.localeCompare(b.id);
  });

  return { ranked, dedupedMergedCount: mergedCount };
}

export function deduplicateAndRankDiscoveryFeatures(
  features: readonly DiscoveredGeoFeature[]
): readonly DiscoveredGeoFeature[] {
  return deduplicateAndRankDiscoveryFeaturesWithStats(features).ranked;
}
