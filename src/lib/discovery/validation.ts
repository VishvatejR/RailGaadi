import type { LngLatTuple } from "../railradar/types";
import type {
  OsmElementType,
  ParsedOverpassPayload,
  RawOsmElement,
} from "./types";

export class DiscoveryValidationError extends Error {
  readonly code: "PROVIDER_ERROR" | "QUERY_REMARK_INCOMPLETE";

  constructor(
    code: "PROVIDER_ERROR" | "QUERY_REMARK_INCOMPLETE",
    message: string
  ) {
    super(message);
    this.name = "DiscoveryValidationError";
    this.code = code;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseValidLatLon(
  lat: unknown,
  lon: unknown
): { readonly lat: number; readonly lon: number } | null {
  if (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  ) {
    return { lat, lon };
  }
  return null;
}

function parseTagRecord(rawTags: unknown): Readonly<Record<string, string>> | undefined {
  if (!isPlainObject(rawTags)) {
    return undefined;
  }
  const clean: Record<string, string> = {};
  for (const [key, val] of Object.entries(rawTags)) {
    if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
      clean[key] = String(val);
    }
  }
  return clean;
}

/**
 * Detects HTTP-200 Overpass runtime remarks indicating timeout, memory cap abort, or
 * truncated/incomplete query execution so partial data is never misrepresented as complete.
 */
export function classifyOverpassRemark(remark: string | null): {
  readonly indicatesFailure: boolean;
  readonly indicatesIncomplete: boolean;
} {
  if (!remark) {
    return { indicatesFailure: false, indicatesIncomplete: false };
  }
  const lower = remark.toLowerCase();
  const indicatesFailure =
    lower.includes("runtime error") ||
    lower.includes("timed out") ||
    lower.includes("timeout") ||
    lower.includes("out of memory") ||
    lower.includes("max size") ||
    lower.includes("maxsize") ||
    lower.includes("query aborted");

  const indicatesIncomplete =
    indicatesFailure ||
    lower.includes("incomplete") ||
    lower.includes("truncated") ||
    lower.includes("partial");

  return { indicatesFailure, indicatesIncomplete };
}

/**
 * Parses and strictly validates an Overpass API JSON response envelope.
 */
export function parseOverpassJsonResponse(rawPayload: unknown): ParsedOverpassPayload {
  if (!isPlainObject(rawPayload)) {
    throw new DiscoveryValidationError(
      "PROVIDER_ERROR",
      "Overpass returned a non-object JSON payload."
    );
  }

  const remark =
    typeof rawPayload.remark === "string" && rawPayload.remark.trim().length > 0
      ? rawPayload.remark.trim()
      : null;
  const remarkFlags = classifyOverpassRemark(remark);

  if (!Array.isArray(rawPayload.elements)) {
    if (remarkFlags.indicatesFailure) {
      throw new DiscoveryValidationError(
        "QUERY_REMARK_INCOMPLETE",
        `Overpass query terminated early: ${remark}`
      );
    }
    throw new DiscoveryValidationError(
      "PROVIDER_ERROR",
      "Overpass JSON payload is missing a valid elements array."
    );
  }

  const elements: RawOsmElement[] = [];

  for (const item of rawPayload.elements) {
    if (!isPlainObject(item)) {
      continue;
    }

    const rawType = item.type;
    if (rawType !== "node" && rawType !== "way" && rawType !== "relation") {
      continue;
    }

    const osmId = item.id;
    if (typeof osmId !== "number" || !Number.isInteger(osmId) || osmId <= 0) {
      continue;
    }

    const center = isPlainObject(item.center)
      ? parseValidLatLon(item.center.lat, item.center.lon) ?? undefined
      : undefined;

    let bounds:
      | { minlat: number; minlon: number; maxlat: number; maxlon: number }
      | undefined;
    if (isPlainObject(item.bounds)) {
      const minPt = parseValidLatLon(item.bounds.minlat, item.bounds.minlon);
      const maxPt = parseValidLatLon(item.bounds.maxlat, item.bounds.maxlon);
      if (minPt && maxPt) {
        bounds = {
          minlat: minPt.lat,
          minlon: minPt.lon,
          maxlat: maxPt.lat,
          maxlon: maxPt.lon,
        };
      }
    }

    let geometry: { lat: number; lon: number }[] | undefined;
    if (Array.isArray(item.geometry)) {
      const validPts: { lat: number; lon: number }[] = [];
      for (const g of item.geometry) {
        if (isPlainObject(g)) {
          const parsedPt = parseValidLatLon(g.lat, g.lon);
          if (parsedPt) {
            validPts.push(parsedPt);
          }
        }
      }
      if (validPts.length > 0) {
        geometry = validPts;
      }
    }

    let members:
      | {
          readonly type: OsmElementType;
          readonly ref: number;
          readonly role?: string;
          readonly geometry?: readonly { readonly lat: number; readonly lon: number }[];
        }[]
      | undefined;
    if (Array.isArray(item.members)) {
      const parsedMembers: {
        type: OsmElementType;
        ref: number;
        role?: string;
        geometry?: readonly { readonly lat: number; readonly lon: number }[];
      }[] = [];
      for (const m of item.members) {
        if (!isPlainObject(m)) continue;
        const mType = m.type;
        const mRef = m.ref;
        if (
          (mType !== "node" && mType !== "way" && mType !== "relation") ||
          typeof mRef !== "number" ||
          !Number.isInteger(mRef)
        ) {
          continue;
        }
        let mGeom: { lat: number; lon: number }[] | undefined;
        if (Array.isArray(m.geometry)) {
          const pts: { lat: number; lon: number }[] = [];
          for (const g of m.geometry) {
            if (isPlainObject(g)) {
              const p = parseValidLatLon(g.lat, g.lon);
              if (p) pts.push(p);
            }
          }
          if (pts.length > 0) mGeom = pts;
        }
        parsedMembers.push({
          type: mType,
          ref: mRef,
          role: typeof m.role === "string" ? m.role : undefined,
          geometry: mGeom,
        });
      }
      if (parsedMembers.length > 0) {
        members = parsedMembers;
      }
    }

    const nodePt = parseValidLatLon(item.lat, item.lon);
    const nodeLat = nodePt?.lat;
    const nodeLon = nodePt?.lon;

    elements.push({
      type: rawType as OsmElementType,
      id: osmId,
      lat: nodeLat,
      lon: nodeLon,
      center,
      bounds,
      geometry,
      members,
      tags: parseTagRecord(item.tags),
    });
  }

  // If Overpass sent zero elements AND a failure remark, raise explicit runtime incomplete error
  if (remarkFlags.indicatesFailure && elements.length === 0) {
    throw new DiscoveryValidationError(
      "QUERY_REMARK_INCOMPLETE",
      `Overpass reported an incomplete query: ${remark}`
    );
  }

  let copyrightNotice: string | null = null;
  let timestampOsmBase: string | null = null;
  if (isPlainObject(rawPayload.osm3s)) {
    if (typeof rawPayload.osm3s.copyright === "string") {
      copyrightNotice = rawPayload.osm3s.copyright.trim() || null;
    }
    if (typeof rawPayload.osm3s.timestamp_osm_base === "string") {
      timestampOsmBase = rawPayload.osm3s.timestamp_osm_base.trim() || null;
    }
  }

  return {
    elements,
    copyrightNotice,
    timestampOsmBase,
    remark,
    remarkIndicatesFailure: remarkFlags.indicatesFailure,
    remarkIndicatesIncomplete: remarkFlags.indicatesIncomplete,
  };
}

/**
 * Resolves a validated `[lng, lat]` GeoJSON point and optional polyline for an Overpass element.
 */
export function extractElementAnchorAndGeometry(element: RawOsmElement): {
  readonly coordinates: { readonly lng: number; readonly lat: number } | null;
  readonly polylineCoords?: readonly LngLatTuple[];
} {
  let polylineCoords: LngLatTuple[] | undefined;
  if (element.geometry && element.geometry.length >= 2) {
    polylineCoords = element.geometry.map((pt) => [pt.lon, pt.lat] as LngLatTuple);
  }

  if (element.type === "node" && element.lat !== undefined && element.lon !== undefined) {
    return {
      coordinates: { lng: element.lon, lat: element.lat },
    };
  }

  if (element.center) {
    return {
      coordinates: { lng: element.center.lon, lat: element.center.lat },
      polylineCoords,
    };
  }

  if (polylineCoords && polylineCoords.length > 0) {
    const mid = polylineCoords[Math.floor(polylineCoords.length / 2)]!;
    return {
      coordinates: { lng: mid[0], lat: mid[1] },
      polylineCoords,
    };
  }

  if (element.bounds) {
    return {
      coordinates: {
        lng: (element.bounds.minlon + element.bounds.maxlon) / 2,
        lat: (element.bounds.minlat + element.bounds.maxlat) / 2,
      },
    };
  }

  return { coordinates: null };
}
