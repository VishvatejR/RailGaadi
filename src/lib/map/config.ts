import { getPublicEnv } from "@/lib/env";

/**
 * Current MapTiler Dataviz Dark style identifier (v4 generation).
 * Verified against MapTiler Maps API docs: https://api.maptiler.com/maps/dataviz-v4-dark/style.json
 */
export const MAPTILER_DATAVIZ_DARK_STYLE_ID = "dataviz-v4-dark";

export const INDIA_DEFAULT_CENTER: readonly [number, number] = [78.9629, 22.5937];
export const INDIA_DEFAULT_ZOOM = 4.3;
export const OFFLINE_DEV_MAP_STYLE_URL = "/dev-offline-map-style.json";
export const PORTFOLIO_ROUTE_MAP_STYLE_URL = "/portfolio-route-map-style.json";

export type MapResourceFailureKind =
  | "auth"
  | "rate-limit"
  | "network"
  | "invalid-style"
  | "tile-error";

export interface MapResourceFailureState {
  readonly kind: MapResourceFailureKind;
  readonly phase: "style-load" | "tile-load";
  readonly title: string;
  readonly message: string;
  readonly retryable: boolean;
}

/**
 * Translates raw MapLibre/MapTiler HTTP status codes or error events into safe,
 * passenger-friendly failure states without exposing API keys or raw upstream responses.
 */
export function classifyMapResourceFailure(params: {
  readonly status?: number | null;
  readonly message?: string | null;
  readonly phase: "style-load" | "tile-load";
}): MapResourceFailureState {
  const status = typeof params.status === "number" ? params.status : null;
  const msg = params.message ?? "";

  if (status === 401 || status === 403 || /unauthorized|forbidden/i.test(msg)) {
    return {
      kind: "auth",
      phase: params.phase,
      title:
        params.phase === "style-load"
          ? "Map basemap authorization failed"
          : "Map tile authorization failed",
      message:
        "MapTiler rejected access to map tiles. Train tracking and station details remain available.",
      retryable: false,
    };
  }

  if (status === 429 || /rate limit|too many requests|quota/i.test(msg)) {
    return {
      kind: "rate-limit",
      phase: params.phase,
      title: "Map tile limit reached",
      message:
        "Background map tiles are temporarily rate-limited. Automatic retries are paused; route details stay available.",
      retryable: false,
    };
  }

  if (
    params.phase === "style-load" &&
    (/style|json|parse|syntax|version|sprite|glyph/i.test(msg) || status === 404)
  ) {
    return {
      kind: "invalid-style",
      phase: "style-load",
      title: "Map style unavailable",
      message:
        "The dark basemap style could not be loaded. Journey status and timetable remain unaffected.",
      retryable: true,
    };
  }

  if (params.phase === "tile-load") {
    return {
      kind: "tile-error",
      phase: "tile-load",
      title: "Some background map tiles failed to load",
      message:
        "Railway corridor overlays remain active, though background streets or labels may appear incomplete.",
      retryable: true,
    };
  }

  return {
    kind: "network",
    phase: "style-load",
    title: "Network issue loading map basemap",
    message:
      "Unable to reach the map tile service right now. You can retry manually or use the timeline and summary views.",
    retryable: true,
  };
}

/**
 * Checks whether the current style URL points to the development-only offline blank canvas.
 * Always evaluates to false in production builds so offline assets cannot affect production.
 */
export function isOfflineDevMapStyleUrl(url: string | null | undefined): boolean {
  return process.env.NODE_ENV !== "production" && url === OFFLINE_DEV_MAP_STYLE_URL;
}

/**
 * Checks whether the style URL points to the simplified local route-only style used
 * in production-compatible Portfolio showcase mode (zero external tiles, zero glyph PBF).
 */
export function isPortfolioRouteMapStyleUrl(url: string | null | undefined): boolean {
  return url === PORTFOLIO_ROUTE_MAP_STYLE_URL;
}

export type DevMapMockErrorCode = "401" | "403" | "429" | "network" | "invalid-style" | "tile-error";

/**
 * Resolves `mapMockError` strictly in local development alongside an active demo scenario.
 * Returns `null` unconditionally in production builds or live journeys.
 */
export function resolveDevMapMockError(params: {
  readonly demoScenario?: string | null;
  readonly search?: string | null;
}): DevMapMockErrorCode | null {
  if (process.env.NODE_ENV !== "development" || !params.demoScenario || !params.search) {
    return null;
  }
  const raw = new URLSearchParams(params.search).get("mapMockError");
  if (
    raw === "401" ||
    raw === "403" ||
    raw === "429" ||
    raw === "network" ||
    raw === "invalid-style" ||
    raw === "tile-error"
  ) {
    return raw;
  }
  return null;
}

/**
 * Builds the MapTiler Dataviz Dark style.json URL when a valid public API key is configured.
 * Returns null if the key is absent so the map component can render an explicit fallback state.
 */
export function getMapTilerStyleUrl(overrideKey?: string | null): string | null {
  if (
    process.env.NODE_ENV === "development" &&
    process.env.NEXT_PUBLIC_OFFLINE_MAP_STYLE === "1"
  ) {
    return OFFLINE_DEV_MAP_STYLE_URL;
  }

  const key = (overrideKey ?? getPublicEnv().maptilerKey)?.trim();
  if (!key || /\s/.test(key)) {
    return null;
  }

  return `https://api.maptiler.com/maps/${MAPTILER_DATAVIZ_DARK_STYLE_ID}/style.json?key=${encodeURIComponent(key)}`;
}
