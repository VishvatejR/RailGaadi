import type {
  DiscoveredFeatureFacts,
  DiscoveryCategory,
  DiscoveryFilterGroup,
  RawOsmElement,
} from "./types";

export interface ClassifiedOsmFeature {
  readonly filterGroup: Exclude<DiscoveryFilterGroup, "all">;
  readonly category: DiscoveryCategory;
  readonly subcategory: string;
  readonly categoryLabel: string;
  readonly name: string | null;
  readonly displayName: string;
  readonly isUnnamed: boolean;
  readonly elevationMeters: number | null;
  readonly facts: DiscoveredFeatureFacts;
  readonly requiresTrackAlignment: boolean;
  readonly maxDistanceFromRouteKm: number;
  readonly baseImportance: number;
}

export type RingCoord = readonly [number, number]; // [lng, lat]

export interface VerifiedDistrictPolygonBoundary {
  readonly name: string;
  readonly adminLevel: "5";
  readonly outerRings: readonly (readonly RingCoord[])[];
  readonly innerRings: readonly (readonly RingCoord[])[];
}

const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/g;

/**
 * Category- and subcategory-specific local spatial proximity thresholds (km)
 * evaluated against validated section route geometry.
 */
export function getCategoryMaxDistanceKm(
  category: DiscoveryCategory,
  subcategory: string
): number {
  switch (category) {
    case "railway_structure":
      return 0.14; // 140m strict candidate eligibility window
    case "waterbody":
      if (subcategory === "stream" || subcategory === "waterfall") {
        return 1.8;
      }
      return 3.0;
    case "peak_pass":
      return 4.0;
    case "landmark":
      return 3.5;
    case "settlement":
      return subcategory === "city" ? 8.0 : 5.0;
    default:
      return 3.0;
  }
}

export function sanitizeOsmTagText(
  raw: string | undefined | null,
  maxLength = 140
): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const cleaned = raw.replace(CONTROL_CHAR_REGEX, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return null;
  }
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

/**
 * Accepts strictly `http:`/`https:` URLs or safe `lang:Title` Wikipedia references.
 * Rejects `javascript:`, `data:`, `vbscript:`, `file:`, `blob:`, or relative untrusted strings.
 */
export function sanitizeSafeWikipediaUrl(raw: string | undefined | null): string | null {
  const cleaned = sanitizeOsmTagText(raw, 220);
  if (!cleaned) {
    return null;
  }

  if (/^(javascript|data|vbscript|file|blob|about):/i.test(cleaned)) {
    return null;
  }

  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  }

  const colonIdx = cleaned.indexOf(":");
  if (colonIdx >= 2 && colonIdx <= 4) {
    const lang = cleaned.slice(0, colonIdx).toLowerCase();
    const title = cleaned.slice(colonIdx + 1).trim();
    if (
      lang !== "data" &&
      lang !== "file" &&
      lang !== "blob" &&
      /^[a-z]{2,3}$/.test(lang) &&
      title.length > 0 &&
      !/^\/\//.test(title)
    ) {
      return `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(
        title.replace(/\s+/g, "_")
      )}`;
    }
  }

  return null;
}

export function sanitizeSafeWikidataUrl(raw: string | undefined | null): string | null {
  const cleaned = sanitizeOsmTagText(raw, 40);
  if (!cleaned) {
    return null;
  }
  if (/^Q\d{1,12}$/i.test(cleaned)) {
    return `https://www.wikidata.org/wiki/${cleaned.toUpperCase()}`;
  }
  return null;
}

export function parseOsmElevationMeters(raw: string | undefined | null): number | null {
  const cleaned = sanitizeOsmTagText(raw, 32);
  if (!cleaned) {
    return null;
  }
  const normalized = cleaned.replace(/\s*(m|meters|metres)$/i, "").trim();
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed) || parsed < -100 || parsed > 8900) {
    return null;
  }
  return Math.round(parsed);
}

export function parsePositiveIntTag(raw: string | undefined | null): number | null {
  const cleaned = sanitizeOsmTagText(raw, 32);
  if (!cleaned) {
    return null;
  }
  const digits = cleaned.replace(/[,\s]/g, "");
  if (!/^\d{1,10}$/.test(digits)) {
    return null;
  }
  const parsed = Number.parseInt(digits, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function extractFeatureName(tags: Readonly<Record<string, string>>): string | null {
  return (
    sanitizeOsmTagText(tags["name:en"]) ??
    sanitizeOsmTagText(tags.name) ??
    sanitizeOsmTagText(tags.official_name) ??
    sanitizeOsmTagText(tags.alt_name) ??
    null
  );
}

function buildGenericUnnamedLabel(subcategory: string): string {
  switch (subcategory) {
    case "river":
      return "Unnamed river";
    case "stream":
      return "Unnamed stream";
    case "lake":
      return "Unnamed lake";
    case "reservoir":
      return "Unnamed reservoir";
    case "waterfall":
      return "Unnamed waterfall";
    case "peak":
      return "Unnamed mountain peak";
    case "mountain_pass":
    case "saddle":
      return "Unnamed mountain pass";
    case "bridge":
      return "Unnamed railway bridge";
    case "viaduct":
      return "Unnamed railway viaduct";
    case "tunnel":
      return "Unnamed railway tunnel";
    case "fort":
      return "Unnamed fort";
    case "monument":
      return "Unnamed monument";
    case "heritage":
      return "Unnamed heritage site";
    case "city":
    case "town":
      return "Unnamed settlement";
    default:
      return "Unnamed landmark";
  }
}

/**
 * Classifies validated OpenStreetMap tags into structured RailGaadi categories,
 * supporting rivers, named streams, waterfalls, lakes, peaks, passes/ghats,
 * railway bridges/tunnels, landmarks, and cities/towns cleanly.
 */
export function classifyOsmTags(
  tags: Readonly<Record<string, string>> | undefined
): ClassifiedOsmFeature | null {
  if (!tags || typeof tags !== "object") {
    return null;
  }

  const rawName = extractFeatureName(tags);
  const facts: DiscoveredFeatureFacts = {
    wikipediaUrl: sanitizeSafeWikipediaUrl(tags.wikipedia),
    wikidataUrl: sanitizeSafeWikidataUrl(tags.wikidata),
    population: parsePositiveIntTag(tags.population),
    heritageDesignation: sanitizeOsmTagText(
      tags.heritage ?? tags["heritage:operator"] ?? tags.historic,
      64
    ),
    lengthMeters: parsePositiveIntTag(tags.length),
    bridgeOrTunnelType: sanitizeOsmTagText(
      tags.bridge !== "no" ? tags.bridge ?? tags.tunnel : tags.tunnel,
      48
    ),
    waterwayType: sanitizeOsmTagText(tags.waterway ?? tags.water, 48),
  };

  // 1. Railway infrastructure: railway bridges, viaducts, and tunnels
  const railwayVal = tags.railway?.toLowerCase();
  const bridgeVal = tags.bridge?.toLowerCase();
  const tunnelVal = tags.tunnel?.toLowerCase();
  if (
    railwayVal === "rail" ||
    railwayVal === "narrow_gauge" ||
    railwayVal === "bridge" ||
    railwayVal === "tunnel" ||
    railwayVal === "viaduct"
  ) {
    if (bridgeVal && bridgeVal !== "no") {
      const sub =
        bridgeVal === "viaduct" || railwayVal === "viaduct" ? "viaduct" : "bridge";
      const label = sub === "viaduct" ? "Railway viaduct" : "Railway bridge";
      return {
        filterGroup: "railway",
        category: "railway_structure",
        subcategory: sub,
        categoryLabel: label,
        name: rawName,
        displayName: rawName ?? buildGenericUnnamedLabel(sub),
        isUnnamed: rawName === null,
        elevationMeters: parseOsmElevationMeters(tags.ele),
        facts,
        requiresTrackAlignment: true,
        maxDistanceFromRouteKm: getCategoryMaxDistanceKm("railway_structure", sub),
        baseImportance: rawName ? 82 : 52,
      };
    }

    if (tunnelVal && tunnelVal !== "no") {
      return {
        filterGroup: "railway",
        category: "railway_structure",
        subcategory: "tunnel",
        categoryLabel: "Railway tunnel",
        name: rawName,
        displayName: rawName ?? buildGenericUnnamedLabel("tunnel"),
        isUnnamed: rawName === null,
        elevationMeters: parseOsmElevationMeters(tags.ele),
        facts,
        requiresTrackAlignment: true,
        maxDistanceFromRouteKm: getCategoryMaxDistanceKm("railway_structure", "tunnel"),
        baseImportance: rawName ? 84 : 54,
      };
    }
  }

  // 2. Waterbodies: Rivers, named streams, waterfalls, lakes, reservoirs
  const waterway = tags.waterway?.toLowerCase();
  const natural = tags.natural?.toLowerCase();
  const water = tags.water?.toLowerCase();
  if (
    waterway === "river" ||
    waterway === "waterfall" ||
    (waterway === "stream" && rawName !== null)
  ) {
    const sub =
      waterway === "waterfall"
        ? "waterfall"
        : waterway === "stream"
          ? "stream"
          : "river";
    return {
      filterGroup: "nature",
      category: "waterbody",
      subcategory: sub,
      categoryLabel:
        sub === "waterfall" ? "Waterfall" : sub === "stream" ? "Stream" : "River",
      name: rawName,
      displayName: rawName ?? buildGenericUnnamedLabel(sub),
      isUnnamed: rawName === null,
      elevationMeters: parseOsmElevationMeters(tags.ele),
      facts,
      requiresTrackAlignment: false,
      maxDistanceFromRouteKm: getCategoryMaxDistanceKm("waterbody", sub),
      baseImportance: sub === "waterfall" ? 78 : sub === "stream" ? 66 : 80,
    };
  }
  if (
    natural === "water" &&
    (water === "lake" || water === "reservoir" || water === "river")
  ) {
    const sub =
      water === "reservoir" ? "reservoir" : water === "river" ? "river" : "lake";
    return {
      filterGroup: "nature",
      category: "waterbody",
      subcategory: sub,
      categoryLabel:
        sub === "reservoir" ? "Reservoir" : sub === "river" ? "River basin" : "Lake",
      name: rawName,
      displayName: rawName ?? buildGenericUnnamedLabel(sub),
      isUnnamed: rawName === null,
      elevationMeters: parseOsmElevationMeters(tags.ele),
      facts,
      requiresTrackAlignment: false,
      maxDistanceFromRouteKm: getCategoryMaxDistanceKm("waterbody", sub),
      baseImportance: 74,
    };
  }

  // 3. Mountains, peaks, passes, ghats
  const mountainPass = tags.mountain_pass?.toLowerCase();
  if (natural === "peak" || natural === "saddle" || mountainPass === "yes") {
    const sub =
      mountainPass === "yes"
        ? "mountain_pass"
        : natural === "saddle"
          ? "saddle"
          : "peak";
    const isGhatNamed = rawName ? /\bghat\b/i.test(rawName) : false;
    return {
      filterGroup: "nature",
      category: "peak_pass",
      subcategory: sub,
      categoryLabel:
        sub === "peak"
          ? "Mountain peak"
          : isGhatNamed
            ? "Mountain pass / ghat"
            : "Mountain pass",
      name: rawName,
      displayName: rawName ?? buildGenericUnnamedLabel(sub),
      isUnnamed: rawName === null,
      elevationMeters: parseOsmElevationMeters(tags.ele),
      facts,
      requiresTrackAlignment: false,
      maxDistanceFromRouteKm: getCategoryMaxDistanceKm("peak_pass", sub),
      baseImportance: 79,
    };
  }

  // 4. Monuments, heritage, forts, historic & tourism attractions
  const historic = tags.historic?.toLowerCase();
  const tourism = tags.tourism?.toLowerCase();
  const heritage = tags.heritage?.toLowerCase();
  if (
    historic === "monument" ||
    historic === "fort" ||
    historic === "castle" ||
    historic === "memorial" ||
    historic === "archaeological_site" ||
    historic === "ruins" ||
    heritage !== undefined ||
    tourism === "attraction" ||
    tourism === "museum" ||
    tourism === "viewpoint"
  ) {
    let sub = "attraction";
    let label = "Landmark";
    if (historic === "fort" || historic === "castle") {
      sub = "fort";
      label = "Historic fort";
    } else if (historic === "monument" || historic === "memorial") {
      sub = "monument";
      label = "Monument";
    } else if (tourism === "museum") {
      sub = "museum";
      label = "Museum";
    } else if (tourism === "viewpoint") {
      sub = "viewpoint";
      label = "Scenic viewpoint";
    } else if (
      heritage !== undefined ||
      historic === "archaeological_site" ||
      historic === "ruins"
    ) {
      sub = "heritage";
      label = "Heritage site";
    } else if (tourism === "attraction") {
      sub = "attraction";
      label = "Notable attraction";
    }

    if (!rawName && sub !== "fort" && sub !== "monument" && sub !== "heritage") {
      return null;
    }

    return {
      filterGroup: "landmarks",
      category: "landmark",
      subcategory: sub,
      categoryLabel: label,
      name: rawName,
      displayName: rawName ?? buildGenericUnnamedLabel(sub),
      isUnnamed: rawName === null,
      elevationMeters: parseOsmElevationMeters(tags.ele),
      facts,
      requiresTrackAlignment: false,
      maxDistanceFromRouteKm: getCategoryMaxDistanceKm("landmark", sub),
      baseImportance: rawName ? 81 : 50,
    };
  }

  // 5. Nearby cities & major towns (strictly NOT district containment)
  const place = tags.place?.toLowerCase();
  if (place === "city" || place === "town") {
    if (!rawName) {
      return null;
    }
    return {
      filterGroup: "cities",
      category: "settlement",
      subcategory: place,
      categoryLabel: place === "city" ? "City" : "Town",
      name: rawName,
      displayName: rawName,
      isUnnamed: false,
      elevationMeters: parseOsmElevationMeters(tags.ele),
      facts,
      requiresTrackAlignment: false,
      maxDistanceFromRouteKm: getCategoryMaxDistanceKm("settlement", place),
      baseImportance: place === "city" ? 86 : 68,
    };
  }

  return null;
}

function toClosedValidatedRing(
  rawPts: readonly { readonly lat: number; readonly lon: number }[] | undefined
): readonly RingCoord[] | null {
  if (!rawPts || rawPts.length < 3) {
    return null;
  }
  const ring: RingCoord[] = [];
  for (const pt of rawPts) {
    if (
      Number.isFinite(pt.lon) &&
      Number.isFinite(pt.lat) &&
      pt.lon >= -180 &&
      pt.lon <= 180 &&
      pt.lat >= -90 &&
      pt.lat <= 90
    ) {
      ring.push([pt.lon, pt.lat]);
    }
  }
  if (ring.length < 3) {
    return null;
  }
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  const closed =
    Math.abs(first[0] - last[0]) <= 1e-6 && Math.abs(first[1] - last[1]) <= 1e-6;
  if (!closed) {
    // Reject open non-closed segments unless already >= 4 pts ending adjacent to start
    if (ring.length < 4) {
      return null;
    }
    const gapDeg = Math.hypot(first[0] - last[0], first[1] - last[1]);
    if (gapDeg > 0.002) {
      return null;
    }
    ring.push(first);
  }
  return ring.length >= 4 ? ring : null;
}

/**
 * Stitches ordered or contiguous open way segments into closed polygon rings cleanly.
 */
function stitchBoundaryMemberRings(
  segments: readonly (readonly RingCoord[])[]
): readonly (readonly RingCoord[])[] {
  const closedRings: RingCoord[][] = [];
  const openChains: RingCoord[][] = segments.map((s) => [...s]);

  let mergedSomething = true;
  while (mergedSomething && openChains.length > 1) {
    mergedSomething = false;
    for (let i = 0; i < openChains.length; i += 1) {
      const a = openChains[i]!;
      const aFirst = a[0]!;
      const aLast = a[a.length - 1]!;
      if (Math.hypot(aFirst[0] - aLast[0], aFirst[1] - aLast[1]) < 1e-6) {
        continue;
      }
      for (let j = i + 1; j < openChains.length; j += 1) {
        const b = openChains[j]!;
        const bFirst = b[0]!;
        const bLast = b[b.length - 1]!;
        if (Math.hypot(aLast[0] - bFirst[0], aLast[1] - bFirst[1]) < 1e-5) {
          a.push(...b.slice(1));
          openChains.splice(j, 1);
          mergedSomething = true;
          break;
        }
        if (Math.hypot(aLast[0] - bLast[0], aLast[1] - bLast[1]) < 1e-5) {
          a.push(...[...b].reverse().slice(1));
          openChains.splice(j, 1);
          mergedSomething = true;
          break;
        }
      }
      if (mergedSomething) break;
    }
  }

  for (const chain of openChains) {
    if (chain.length < 4) continue;
    const first = chain[0]!;
    const last = chain[chain.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-5) {
      closedRings.push(chain);
    }
  }

  return closedRings;
}

/**
 * Extracts verified Indian district polygons strictly following OpenStreetMap India boundary tags:
 * - `admin_level=4` -> State / Union Territory (ignored)
 * - `admin_level=5` -> District (ACCEPTED)
 * - `admin_level=6` -> Subdistrict / Tehsil / Taluka (NEVER classified as district)
 *
 * Supports complete simple polygons AND multipolygon relations with explicit outer rings & inner holes.
 */
export function extractVerifiedDistrictBoundaries(
  elements: readonly RawOsmElement[]
): readonly VerifiedDistrictPolygonBoundary[] {
  const result: VerifiedDistrictPolygonBoundary[] = [];

  for (const el of elements) {
    const tags = el.tags;
    if (!tags) continue;
    if (tags.boundary !== "administrative" || tags.admin_level !== "5") {
      continue;
    }
    const name = extractFeatureName(tags);
    if (!name) {
      continue;
    }

    const outerRings: RingCoord[][] = [];
    const innerRings: RingCoord[][] = [];

    if (el.members && el.members.length > 0) {
      const outerSegs: RingCoord[][] = [];
      const innerSegs: RingCoord[][] = [];
      for (const m of el.members) {
        if (!m.geometry || m.geometry.length < 2) continue;
        const pts: RingCoord[] = [];
        for (const pt of m.geometry) {
          if (
            Number.isFinite(pt.lon) &&
            Number.isFinite(pt.lat) &&
            pt.lon >= -180 &&
            pt.lon <= 180 &&
            pt.lat >= -90 &&
            pt.lat <= 90
          ) {
            pts.push([pt.lon, pt.lat]);
          }
        }
        if (pts.length < 2) continue;
        const role = (m.role ?? "outer").toLowerCase();
        if (role === "inner") {
          innerSegs.push(pts);
        } else if (role === "outer" || role === "") {
          outerSegs.push(pts);
        }
      }
      for (const ring of stitchBoundaryMemberRings(outerSegs)) {
        outerRings.push([...ring]);
      }
      for (const hole of stitchBoundaryMemberRings(innerSegs)) {
        innerRings.push([...hole]);
      }
    } else if (el.geometry) {
      const ring = toClosedValidatedRing(el.geometry);
      if (ring) {
        outerRings.push([...ring]);
      }
    }

    if (outerRings.length > 0) {
      result.push({
        name,
        adminLevel: "5",
        outerRings,
        innerRings,
      });
    }
  }

  return result;
}
