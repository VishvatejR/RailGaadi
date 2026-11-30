export type MapViewportContext = "dashboard" | "fullscreen";

export interface MapCameraState {
  readonly lng: number;
  readonly lat: number;
  readonly zoom: number;
  readonly bearing: number;
  readonly pitch: number;
  readonly followTrain: boolean;
  readonly userAdjusted?: boolean;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
}

const CAMERA_STORAGE_PREFIX = "railgaadi:map-camera:";

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Validates and clamps a persisted map camera viewport state.
 */
export function normalizeMapCameraState(candidate: unknown): MapCameraState | null {
  if (typeof candidate !== "object" || candidate === null) {
    return null;
  }

  const obj = candidate as Record<string, unknown>;
  const lng = parseFiniteNumber(obj.lng);
  const lat = parseFiniteNumber(obj.lat);
  const zoom = parseFiniteNumber(obj.zoom);
  const bearing = parseFiniteNumber(obj.bearing ?? 0);
  const pitch = parseFiniteNumber(obj.pitch ?? 0);

  if (
    lng === null ||
    lat === null ||
    zoom === null ||
    bearing === null ||
    pitch === null
  ) {
    return null;
  }

  if (lng < -180 || lng > 180 || lat < -90 || lat > 90 || zoom < 1 || zoom > 20) {
    return null;
  }

  const viewportWidth = parseFiniteNumber(obj.viewportWidth);
  const viewportHeight = parseFiniteNumber(obj.viewportHeight);

  return {
    lng: Math.round(lng * 100_000) / 100_000,
    lat: Math.round(lat * 100_000) / 100_000,
    zoom: Math.round(zoom * 100) / 100,
    bearing: Math.round(bearing * 10) / 10,
    pitch: Math.max(0, Math.min(60, Math.round(pitch * 10) / 10)),
    followTrain: Boolean(obj.followTrain),
    ...(typeof obj.userAdjusted === "boolean"
      ? { userAdjusted: obj.userAdjusted }
      : {}),
    ...(viewportWidth !== null && viewportWidth > 0
      ? { viewportWidth: Math.round(viewportWidth) }
      : {}),
    ...(viewportHeight !== null && viewportHeight > 0
      ? { viewportHeight: Math.round(viewportHeight) }
      : {}),
  };
}

/**
 * Builds an isolated `sessionStorage` key per train run and map presentation context
 * (`dashboard` vs `fullscreen`) so fullscreen zoom never leaks back onto the embedded map.
 */
export function getCameraStorageKey(
  trainNumber: string,
  departureDate: string,
  context: MapViewportContext = "dashboard"
): string {
  return `${CAMERA_STORAGE_PREFIX}${trainNumber.trim()}::${departureDate}::${context}`;
}

/**
 * Adapts a restored camera state for viewport size changes:
 * - If the saved camera was simply an auto-fitted overview (`userAdjusted !== true`) and
 *   the container size changed materially, returns `null` so `fitBounds` re-frames the full route.
 * - If the user intentionally zoomed/panned (`userAdjusted === true`) and the viewport shrank
 *   or expanded materially, scales zoom logarithmically to avoid clipping.
 */
export function resolveCompatibleCameraState(
  saved: MapCameraState | null,
  currentWidth: number,
  currentHeight: number
): MapCameraState | null {
  if (!saved) {
    return null;
  }

  const prevW = saved.viewportWidth ?? 0;
  const prevH = saved.viewportHeight ?? 0;

  if (prevW <= 0 || prevH <= 0 || currentWidth <= 0 || currentHeight <= 0) {
    return saved;
  }

  const widthDeltaRatio = Math.abs(currentWidth - prevW) / prevW;
  const heightDeltaRatio = Math.abs(currentHeight - prevH) / prevH;

  if (widthDeltaRatio <= 0.2 && heightDeltaRatio <= 0.2) {
    return saved;
  }

  if (!saved.userAdjusted) {
    return null;
  }

  const scaleFactor = Math.min(currentWidth / prevW, currentHeight / prevH);
  const zoomDelta = Math.log2(Math.max(0.25, Math.min(4, scaleFactor)));
  const adjustedZoom = Math.max(2, Math.min(18, saved.zoom + zoomDelta));

  return {
    ...saved,
    zoom: Math.round(adjustedZoom * 100) / 100,
    viewportWidth: Math.round(currentWidth),
    viewportHeight: Math.round(currentHeight),
  };
}

export function saveMapCameraState(
  trainNumber: string,
  departureDate: string,
  state: MapCameraState,
  context: MapViewportContext = "dashboard"
): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.sessionStorage.setItem(
      getCameraStorageKey(trainNumber, departureDate, context),
      JSON.stringify(state)
    );
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

export function loadMapCameraState(
  trainNumber: string,
  departureDate: string,
  urlParams?: {
    readonly lng?: string | null;
    readonly lat?: string | null;
    readonly zoom?: string | null;
    readonly bearing?: string | null;
    readonly pitch?: string | null;
    readonly follow?: string | null;
  },
  context: MapViewportContext = "dashboard",
  viewport?: { readonly width: number; readonly height: number }
): MapCameraState | null {
  if (urlParams?.lng && urlParams?.lat && urlParams?.zoom) {
    const fromParams = normalizeMapCameraState({
      lng: urlParams.lng,
      lat: urlParams.lat,
      zoom: urlParams.zoom,
      bearing: urlParams.bearing ?? "0",
      pitch: urlParams.pitch ?? "0",
      followTrain: urlParams.follow === "1" || urlParams.follow === "true",
      userAdjusted: true,
    });
    if (fromParams) {
      return fromParams;
    }
  }

  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.sessionStorage.getItem(
      getCameraStorageKey(trainNumber, departureDate, context)
    );
    if (!raw) {
      return null;
    }
    const parsed = normalizeMapCameraState(JSON.parse(raw));
    if (!parsed) {
      return null;
    }
    return viewport
      ? resolveCompatibleCameraState(parsed, viewport.width, viewport.height)
      : parsed;
  } catch {
    return null;
  }
}

export function buildDashboardJourneyHref(
  trainNumber: string,
  departureDate: string,
  demoOrOptions?:
    | string
    | null
    | {
        readonly demoScenario?: string | null;
        readonly section?: "overview" | "timeline" | "insights" | "companion";
        readonly companionTab?: "weather" | "explore";
        readonly camera?: MapCameraState | null;
      }
): string {
  const basePath = `/journey/${encodeURIComponent(trainNumber)}/${departureDate}`;
  const sp = new URLSearchParams();

  if (typeof demoOrOptions === "string") {
    if (demoOrOptions) {
      sp.set("demo", demoOrOptions);
    }
  } else if (demoOrOptions) {
    if (demoOrOptions.demoScenario) {
      sp.set("demo", demoOrOptions.demoScenario);
    }
    if (demoOrOptions.section && demoOrOptions.section !== "overview") {
      sp.set("section", demoOrOptions.section);
    }
    if (demoOrOptions.section === "companion" && demoOrOptions.companionTab) {
      sp.set("companionTab", demoOrOptions.companionTab);
    }
    if (
      demoOrOptions.camera &&
      (demoOrOptions.camera.userAdjusted || demoOrOptions.camera.followTrain)
    ) {
      sp.set("lng", String(demoOrOptions.camera.lng));
      sp.set("lat", String(demoOrOptions.camera.lat));
      sp.set("zoom", String(demoOrOptions.camera.zoom));
      sp.set("bearing", String(demoOrOptions.camera.bearing));
      sp.set("pitch", String(demoOrOptions.camera.pitch));
      if (demoOrOptions.camera.followTrain) {
        sp.set("follow", "1");
      }
    }
  }

  const query = sp.toString();
  return query.length > 0 ? `${basePath}?${query}` : basePath;
}

export function buildFullscreenMapHref(
  trainNumber: string,
  departureDate: string,
  options?: {
    readonly demoScenario?: string | null;
    readonly camera?: MapCameraState | null;
  }
): string {
  const basePath = `/journey/${encodeURIComponent(trainNumber)}/${departureDate}/map`;
  const sp = new URLSearchParams();

  if (options?.demoScenario) {
    sp.set("demo", options.demoScenario);
  }
  if (
    options?.camera &&
    (options.camera.userAdjusted || options.camera.followTrain)
  ) {
    sp.set("lng", String(options.camera.lng));
    sp.set("lat", String(options.camera.lat));
    sp.set("zoom", String(options.camera.zoom));
    sp.set("bearing", String(options.camera.bearing));
    sp.set("pitch", String(options.camera.pitch));
    if (options.camera.followTrain) {
      sp.set("follow", "1");
    }
  }

  const query = sp.toString();
  return query.length > 0 ? `${basePath}?${query}` : basePath;
}

const SHARE_STRIPPED_PARAMS = new Set([
  "mapMockError",
  "refresh",
  "weather",
  "discover",
]);

/**
 * Builds a clean canonical shareable journey URL from the current browser URL,
 * stripping local development debugging parameters (`mapMockError`, etc.).
 */
export function buildShareableJourneyUrl(currentHref: string): string {
  try {
    const parsed = new URL(currentHref);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SHARE_STRIPPED_PARAMS.has(key)) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return currentHref;
  }
}
