"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AttributionControl,
  Map as MaplibreMap,
  Marker,
  setWorkerUrl,
  type ErrorEvent,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type LngLatBoundsLike,
  type MapLayerMouseEvent,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  Compass,
  Expand,
  ExternalLink,
  Landmark,
  Layers,
  LocateFixed,
  MapPin,
  Minus,
  Navigation,
  Plus,
  RefreshCw,
  RotateCw,
  Route,
  X,
} from "lucide-react";
import {
  applyDarkNavyBasemapTheme,
  DARK_NAVY_BASEMAP_PALETTE,
} from "@/lib/map/basemap-theme";
import {
  buildFullscreenMapHref,
  loadMapCameraState,
  saveMapCameraState,
  type MapCameraState,
} from "@/lib/map/camera";
import {
  classifyMapResourceFailure,
  getMapTilerStyleUrl,
  INDIA_DEFAULT_CENTER,
  INDIA_DEFAULT_ZOOM,
  isOfflineDevMapStyleUrl,
  isPortfolioRouteMapStyleUrl,
  resolveDevMapMockError,
  type MapResourceFailureState,
} from "@/lib/map/config";
import {
  buildDiscoveryFeatureCollection,
  buildStationsFeatureCollection,
  createTerrainPinDom,
  createTrainMarkerDom,
  createWeatherPinDom,
  formatDiscoveryRelationBadge,
  formatStopTimeSummary,
  getFitRoutePadding,
  getStationSelectionKey,
  registerDiscoveryCategoryIcons,
  updateWeatherPinSelectionDom,
} from "@/lib/map/overlays";
import {
  resolveActiveMapPopupKind,
  resolvePriorityMapFeatureClick,
} from "@/lib/map/popup-state";
import { formatIstTime } from "@/lib/railradar/dates";
import {
  buildStationFilterExpressions,
  computeJourneyMapData,
  STATION_VISIBILITY_ZOOM_THRESHOLDS,
} from "@/lib/railradar/geospatial";
import {
  formatMapLegendTrainLabel,
  type TrainPositionProvenanceKind,
} from "@/lib/railradar/provenance";
import { formatWeatherConditionLabel } from "@/lib/weather/conditions";
import type {
  DiscoveredGeoFeature,
  DiscoveryFilterGroup,
  JourneyDiscoveryResponse,
} from "@/lib/discovery/types";
import type {
  JourneyWeatherResponse,
  StationWeatherForecastItem,
} from "@/lib/weather/types";
import type { SelectedElevationMapSample } from "@/lib/elevation/types";
import type { TrainJourneyResponse } from "@/lib/railradar/types";
import { OpenStreetMapAttribution } from "./discovery-attribution";
import { OpenWeatherAttribution, WeatherConditionIcon } from "./weather-condition-icon";

const SRC_COMPLETED = "rail-completed-route";
const SRC_REMAINING = "rail-remaining-route";
const SRC_DIVERSION = "rail-diversion-route";
const SRC_SCHEMATIC_COMPLETED = "rail-schematic-completed";
const SRC_SCHEMATIC_REMAINING = "rail-schematic-remaining";
const SRC_STATIONS = "rail-stations";
const SRC_DISCOVERY = "rail-osm-discovery";

interface JourneyMapProps {
  readonly journey: TrainJourneyResponse;
  readonly demoScenario?: string | null;
  readonly variant?: "dashboard" | "fullscreen";
  readonly selectedStationKey?: string | null;
  readonly onSelectStation?: (stationKey: string | null) => void;
  readonly selectedElevationSample?: SelectedElevationMapSample | null;
  readonly onClearElevationSample?: () => void;
  readonly weatherData?: JourneyWeatherResponse | null;
  readonly weatherLoading?: boolean;
  readonly showWeatherLayer?: boolean;
  readonly onToggleWeatherLayer?: () => void;
  readonly selectedWeatherLocationKey?: string | null;
  readonly onSelectWeatherLocation?: (locationKey: string | null) => void;
  readonly discoveryData?: JourneyDiscoveryResponse | null;
  readonly discoveryLoading?: boolean;
  readonly showExploreLayer?: boolean;
  readonly onToggleExploreLayer?: () => void;
  readonly selectedDiscoveryFeatureId?: string | null;
  readonly onSelectDiscoveryFeature?: (featureId: string | null) => void;
  readonly exploreFilterGroup?: DiscoveryFilterGroup;
  readonly onOpenCompanion?: (subTab?: "weather" | "explore") => void;
  readonly mapTilesEnabled?: boolean;
  readonly mapTilesDisabledReason?: string;
  readonly portfolioMapMode?: boolean;
  readonly weatherFeatureEnabled?: boolean;
  readonly exploreFeatureEnabled?: boolean;
  readonly initialUrlCamera?: {
    readonly lng?: string | null;
    readonly lat?: string | null;
    readonly zoom?: string | null;
    readonly bearing?: string | null;
    readonly pitch?: string | null;
    readonly follow?: string | null;
  };
}

function checkWebGLSupport(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext("webgl2") ||
          canvas.getContext("webgl") ||
          canvas.getContext("experimental-webgl"))
    );
  } catch {
    return false;
  }
}

function checkPrefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export { getStationSelectionKey };

/**
 * Interactive lazy-loaded dark MapLibre + MapTiler railway corridor map.
 */
export function JourneyMap({
  journey,
  demoScenario,
  variant = "dashboard",
  selectedStationKey: controlledStationKey,
  onSelectStation,
  selectedElevationSample = null,
  onClearElevationSample,
  weatherData = null,
  weatherLoading = false,
  showWeatherLayer: controlledWeatherLayer,
  onToggleWeatherLayer,
  selectedWeatherLocationKey: controlledWeatherKey,
  onSelectWeatherLocation,
  discoveryData = null,
  discoveryLoading = false,
  showExploreLayer: controlledExploreLayer,
  onToggleExploreLayer,
  selectedDiscoveryFeatureId: controlledDiscoveryId,
  onSelectDiscoveryFeature,
  exploreFilterGroup = "all",
  onOpenCompanion,
  mapTilesEnabled = false,
  mapTilesDisabledReason,
  portfolioMapMode = false,
  weatherFeatureEnabled = false,
  exploreFeatureEnabled = false,
  initialUrlCamera,
}: JourneyMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MaplibreMap | null>(null);
  const sourcesReadyRef = useRef(false);
  const trainMarkerRef = useRef<Marker | null>(null);
  const trainMarkerDomRef = useRef<ReturnType<typeof createTrainMarkerDom> | null>(null);
  const elevationMarkerRef = useRef<Marker | null>(null);
  const weatherMarkersRef = useRef<
    {
      readonly key: string;
      readonly marker: Marker;
      readonly el: HTMLButtonElement;
      readonly isSimulated: boolean;
    }[]
  >([]);
  const offlineEndpointMarkersRef = useRef<Marker[]>([]);
  const mapCanvasFocusRef = useRef<HTMLDivElement | null>(null);
  const activePopupRef = useRef<HTMLDivElement | null>(null);
  const lastElevationSampleKeyRef = useRef<string | null>(null);
  const lastWeatherPanKeyRef = useRef<string | null>(null);
  const lastDiscoveryPanKeyRef = useRef<string | null>(null);
  const lastAcceptedPosRef = useRef<{ lng: number; lat: number } | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const focusRestoreRafRef = useRef<number | null>(null);
  const initialBoundsAppliedRef = useRef(false);
  const userAdjustedCameraRef = useRef(false);

  const [webglSupported] = useState<boolean>(() => checkWebGLSupport());
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() =>
    checkPrefersReducedMotion()
  );
  const prefersReducedMotionRef = useRef(prefersReducedMotion);
  useEffect(() => {
    prefersReducedMotionRef.current = prefersReducedMotion;
  }, [prefersReducedMotion]);
  const [styleFailure, setStyleFailure] = useState<MapResourceFailureState | null>(() => {
    if (typeof window === "undefined") {
      return null;
    }
    const devMockError = resolveDevMapMockError({
      demoScenario,
      search: window.location.search,
    });
    if (devMockError && devMockError !== "tile-error") {
      return classifyMapResourceFailure({
        status:
          devMockError === "401"
            ? 401
            : devMockError === "403"
              ? 403
              : devMockError === "429"
                ? 429
                : undefined,
        message:
          devMockError === "invalid-style"
            ? "Invalid basemap style payload"
            : devMockError === "network"
              ? "Failed to fetch basemap style"
              : null,
        phase: "style-load",
      });
    }
    return null;
  });
  const [tileWarning, setTileWarning] = useState<MapResourceFailureState | null>(null);
  const [mapRetryNonce, setMapRetryNonce] = useState(0);
  const [dismissedHints, setDismissedHints] = useState<{
    readonly weather: boolean;
    readonly explore: boolean;
  }>({ weather: false, explore: false });
  const [internalStationKey, setInternalStationKey] = useState<string | null>(null);
  const [showAllStations, setShowAllStations] = useState<boolean>(false);
  const [internalWeatherLayer, setInternalWeatherLayer] = useState<boolean>(false);
  const [internalWeatherKey, setInternalWeatherKey] = useState<string | null>(null);
  const [internalExploreLayer, setInternalExploreLayer] = useState<boolean>(false);
  const [internalDiscoveryId, setInternalDiscoveryId] = useState<string | null>(null);

  const weatherLayerEnabled =
    controlledWeatherLayer !== undefined ? controlledWeatherLayer : internalWeatherLayer;
  const activeWeatherKey =
    controlledWeatherKey !== undefined ? controlledWeatherKey : internalWeatherKey;
  const exploreLayerEnabled =
    controlledExploreLayer !== undefined ? controlledExploreLayer : internalExploreLayer;
  const activeDiscoveryId =
    controlledDiscoveryId !== undefined ? controlledDiscoveryId : internalDiscoveryId;

  const toggleWeatherLayer = useCallback(() => {
    setDismissedHints((prev) => ({ ...prev, weather: false }));
    if (onToggleWeatherLayer) {
      onToggleWeatherLayer();
    } else {
      setInternalWeatherLayer((prev) => !prev);
    }
  }, [onToggleWeatherLayer]);

  const setWeatherSelection = useCallback(
    (nextKey: string | null) => {
      if (onSelectWeatherLocation) {
        onSelectWeatherLocation(nextKey);
      } else {
        setInternalWeatherKey(nextKey);
      }
    },
    [onSelectWeatherLocation]
  );

  const toggleExploreLayer = useCallback(() => {
    setDismissedHints((prev) => ({ ...prev, explore: false }));
    if (onToggleExploreLayer) {
      onToggleExploreLayer();
    } else {
      setInternalExploreLayer((prev) => !prev);
    }
  }, [onToggleExploreLayer]);

  const setDiscoverySelection = useCallback(
    (nextId: string | null) => {
      if (onSelectDiscoveryFeature) {
        onSelectDiscoveryFeature(nextId);
      } else {
        setInternalDiscoveryId(nextId);
      }
    },
    [onSelectDiscoveryFeature]
  );

  const selectedDiscoveryFeature: DiscoveredGeoFeature | null = useMemo(() => {
    if (!discoveryData || !activeDiscoveryId) {
      return null;
    }
    return (
      discoveryData.features.find((f) => f.id === activeDiscoveryId) ?? null
    );
  }, [discoveryData, activeDiscoveryId]);

  const availableWeatherMarkers = useMemo(() => {
    if (!weatherData) {
      return [];
    }
    const items: StationWeatherForecastItem[] = [];
    const seen = new Set<string>();
    const pushItem = (item: StationWeatherForecastItem | null | undefined) => {
      if (!item || !item.coordinates || !item.weather || item.matchStatus !== "matched") {
        return;
      }
      if (seen.has(item.locationKey)) {
        return;
      }
      seen.add(item.locationKey);
      items.push(item);
    };
    pushItem(weatherData.currentWeather);
    for (const s of weatherData.upcomingStations) {
      pushItem(s);
    }
    return items;
  }, [weatherData]);

  const selectedWeatherItem = useMemo(
    () =>
      activeWeatherKey
        ? availableWeatherMarkers.find((item) => item.locationKey === activeWeatherKey) ?? null
        : null,
    [activeWeatherKey, availableWeatherMarkers]
  );

  const restoredCamera = useMemo(
    () =>
      loadMapCameraState(
        journey.trainNumber,
        journey.departureDate,
        initialUrlCamera,
        variant
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [journey.trainNumber, journey.departureDate, variant]
  );

  const [followTrain, setFollowTrain] = useState<boolean>(
    restoredCamera?.followTrain ?? false
  );
  const [bearingDeg, setBearingDeg] = useState<number>(restoredCamera?.bearing ?? 0);
  const [pitchDeg, setPitchDeg] = useState<number>(restoredCamera?.pitch ?? 0);
  const [cameraSnapshot, setCameraSnapshot] = useState<MapCameraState | null>(
    restoredCamera
  );

  const styleUrl = useMemo(
    () =>
      mapTilesEnabled
        ? getMapTilerStyleUrl()
        : portfolioMapMode
          ? "/portfolio-route-map-style.json"
          : null,
    [mapTilesEnabled, portfolioMapMode]
  );
  const mapData = useMemo(() => computeJourneyMapData(journey), [journey]);
  const stationsGeoJson = useMemo(
    () => buildStationsFeatureCollection(mapData),
    [mapData]
  );

  const activeStationKey =
    controlledStationKey !== undefined ? controlledStationKey : internalStationKey;

  const setStationSelection = useCallback(
    (nextKey: string | null) => {
      if (onSelectStation) {
        onSelectStation(nextKey);
      } else {
        setInternalStationKey(nextKey);
      }
    },
    [onSelectStation]
  );

  const selectableStations = useMemo(
    () => mapData.stationPoints.map((pt) => pt.stop),
    [mapData]
  );

  const selectedStationIndex = useMemo(() => {
    if (!activeStationKey) {
      return -1;
    }
    return selectableStations.findIndex(
      (stop) => getStationSelectionKey(stop) === activeStationKey
    );
  }, [activeStationKey, selectableStations]);

  const selectedStation =
    selectedStationIndex >= 0 ? selectableStations[selectedStationIndex]! : null;

  const activePopupKind = resolveActiveMapPopupKind({
    hasSelectedStation: Boolean(selectedStation),
    hasSelectedElevation: Boolean(selectedElevationSample),
    hasSelectedWeather: Boolean(
      weatherLayerEnabled && selectedWeatherItem && selectedWeatherItem.weather
    ),
    hasSelectedDiscovery: Boolean(exploreLayerEnabled && selectedDiscoveryFeature),
  });

  const dismissActivePopup = useCallback(
    (restoreFocusToCanvas = false) => {
      if (selectedStation) {
        setStationSelection(null);
      } else if (selectedElevationSample) {
        onClearElevationSample?.();
      } else if (exploreLayerEnabled && selectedDiscoveryFeature) {
        setDiscoverySelection(null);
      } else if (weatherLayerEnabled && selectedWeatherItem) {
        setWeatherSelection(null);
      }
      if (restoreFocusToCanvas) {
        if (focusRestoreRafRef.current !== null) {
          cancelAnimationFrame(focusRestoreRafRef.current);
        }
        focusRestoreRafRef.current = requestAnimationFrame(() => {
          focusRestoreRafRef.current = null;
          mapCanvasFocusRef.current?.focus();
        });
      }
    },
    [
      selectedStation,
      selectedElevationSample,
      exploreLayerEnabled,
      selectedDiscoveryFeature,
      weatherLayerEnabled,
      selectedWeatherItem,
      setStationSelection,
      onClearElevationSample,
      setDiscoverySelection,
      setWeatherSelection,
    ]
  );

  // Non-modal popup keyboard dismissal: Escape closes the open inspection popup and restores focus cleanly
  useEffect(() => {
    if (!activePopupKind) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismissActivePopup(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activePopupKind, dismissActivePopup]);

  const followTrainRef = useRef(followTrain);
  useEffect(() => {
    followTrainRef.current = followTrain;
  }, [followTrain]);

  const selectedStationKeyRef = useRef(activeStationKey);
  useEffect(() => {
    selectedStationKeyRef.current = activeStationKey;
  }, [activeStationKey]);

  const lastMapClickedKeyRef = useRef<string | null>(null);

  const setStationSelectionRef = useRef(setStationSelection);
  useEffect(() => {
    setStationSelectionRef.current = setStationSelection;
  }, [setStationSelection]);

  const setDiscoverySelectionRef = useRef(setDiscoverySelection);
  useEffect(() => {
    setDiscoverySelectionRef.current = setDiscoverySelection;
  }, [setDiscoverySelection]);

  const discoveryGeoJson = useMemo(
    () => buildDiscoveryFeatureCollection(discoveryData, exploreFilterGroup),
    [discoveryData, exploreFilterGroup]
  );
  const discoveryGeoJsonRef = useRef(discoveryGeoJson);
  useEffect(() => {
    discoveryGeoJsonRef.current = discoveryGeoJson;
  }, [discoveryGeoJson]);

  const exploreLayerEnabledRef = useRef(exploreLayerEnabled);
  useEffect(() => {
    exploreLayerEnabledRef.current = exploreLayerEnabled;
  }, [exploreLayerEnabled]);

  const mapDataRef = useRef(mapData);
  useEffect(() => {
    mapDataRef.current = mapData;
  }, [mapData]);

  const showAllStationsRef = useRef(showAllStations);
  useEffect(() => {
    showAllStationsRef.current = showAllStations;
  }, [showAllStations]);

  // Listen to prefers-reduced-motion changes dynamically
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const listener = (e: MediaQueryListEvent) => {
      setPrefersReducedMotion(e.matches);
    };
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  const persistCurrentCamera = useCallback(
    (overrideFollow?: boolean) => {
      const map = mapRef.current;
      const container = containerRef.current;
      if (!map) {
        return;
      }
      const center = map.getCenter();
      const snap: MapCameraState = {
        lng: Math.round(center.lng * 100_000) / 100_000,
        lat: Math.round(center.lat * 100_000) / 100_000,
        zoom: Math.round(map.getZoom() * 100) / 100,
        bearing: Math.round(map.getBearing() * 10) / 10,
        pitch: Math.round(map.getPitch() * 10) / 10,
        followTrain: overrideFollow ?? followTrainRef.current,
        userAdjusted: userAdjustedCameraRef.current,
        viewportWidth: container?.clientWidth ?? 0,
        viewportHeight: container?.clientHeight ?? 0,
      };
      setCameraSnapshot(snap);
      setBearingDeg(snap.bearing);
      setPitchDeg(snap.pitch);
      saveMapCameraState(journey.trainNumber, journey.departureDate, snap, variant);
    },
    [journey.trainNumber, journey.departureDate, variant]
  );

  // Initialize single MapLibre map instance (reuses instance across journey updates)
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !webglSupported || !styleUrl) {
      return;
    }

    let isDisposed = false;
    sourcesReadyRef.current = false;
    initialBoundsAppliedRef.current = false;
    setWorkerUrl("/maplibre/maplibre-gl-worker.js");

    const isOfflineStyle = isOfflineDevMapStyleUrl(styleUrl);
    const isPortfolioStyle = isPortfolioRouteMapStyleUrl(styleUrl);
    const isNoBasemapStyle = isOfflineStyle || isPortfolioStyle;

    const devMockError =
      typeof window !== "undefined"
        ? resolveDevMapMockError({ demoScenario, search: window.location.search })
        : null;

    if (devMockError && devMockError !== "tile-error") {
      return;
    }

    const effectiveInitialCamera = loadMapCameraState(
      journey.trainNumber,
      journey.departureDate,
      initialUrlCamera,
      variant,
      {
        width: container.clientWidth,
        height: container.clientHeight,
      }
    );
    userAdjustedCameraRef.current = Boolean(effectiveInitialCamera?.userAdjusted);

    const map = new MaplibreMap({
      container,
      style: styleUrl,
      center: effectiveInitialCamera
        ? [effectiveInitialCamera.lng, effectiveInitialCamera.lat]
        : [INDIA_DEFAULT_CENTER[0], INDIA_DEFAULT_CENTER[1]],
      zoom: effectiveInitialCamera ? effectiveInitialCamera.zoom : INDIA_DEFAULT_ZOOM,
      bearing: effectiveInitialCamera ? effectiveInitialCamera.bearing : 0,
      pitch: effectiveInitialCamera ? effectiveInitialCamera.pitch : 0,
      maxPitch: 60,
      attributionControl: false,
      dragRotate: true,
      touchPitch: true,
      cooperativeGestures: false,
    });

    map.addControl(
      new AttributionControl({
        compact: true,
        customAttribution: isPortfolioStyle
          ? "Portfolio route map · Curated synthetic corridor (external map tiles off)"
          : isOfflineStyle
            ? "Offline demo map · Local fixture geometry (MapTiler inactive)"
            : undefined,
      }),
      "bottom-right"
    );

    // MapLibre auto-expands compact attribution (adds `maplibregl-compact-show`)
    // on initial mount/style updates. Collapse it on narrow viewports so it stays
    // an icon button clear of the bottom-left legend unless the user taps it.
    const attribEl = container.querySelector<HTMLElement>(".maplibregl-ctrl-attrib");
    const attribButton = attribEl?.querySelector<HTMLElement>(
      ".maplibregl-ctrl-attrib-button"
    );
    let userToggledAttribution = false;
    const handleAttribButtonClick = () => {
      userToggledAttribution = true;
    };
    attribButton?.addEventListener("click", handleAttribButtonClick);

    const collapseMobileAttribution = () => {
      if (isDisposed || !attribEl || userToggledAttribution) {
        return;
      }
      if (container.clientWidth > 0 && container.clientWidth <= 560) {
        attribEl.classList.remove("maplibregl-compact-show");
      }
    };
    collapseMobileAttribution();
    map.on("styledata", collapseMobileAttribution);
    map.on("sourcedata", collapseMobileAttribution);

    mapRef.current = map;

    const handleUserGestureStart = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) {
        userAdjustedCameraRef.current = true;
        if (followTrainRef.current) {
          setFollowTrain(false);
          followTrainRef.current = false;
          persistCurrentCamera(false);
        }
      }
    };

    map.on("dragstart", handleUserGestureStart);
    map.on("zoomstart", handleUserGestureStart);
    map.on("rotatestart", handleUserGestureStart);
    map.on("pitchstart", handleUserGestureStart);

    map.on("moveend", () => {
      if (!isDisposed) {
        persistCurrentCamera();
      }
    });

    map.on("error", (evt: ErrorEvent) => {
      if (isDisposed) {
        return;
      }
      const errObj = evt?.error as { status?: number; message?: string } | undefined;
      const status = errObj?.status;
      if (!sourcesReadyRef.current) {
        if (
          status === 401 ||
          status === 403 ||
          status === 429 ||
          status === 404 ||
          (errObj?.message &&
            /style|failed to fetch|unauthorized|forbidden|network|json|parse/i.test(
              errObj.message
            ))
        ) {
          setStyleFailure(
            classifyMapResourceFailure({
              status,
              message: errObj?.message,
              phase: "style-load",
            })
          );
        }
        return;
      }

      if (
        status === 401 ||
        status === 403 ||
        status === 429 ||
        (errObj?.message &&
          /tile|pbf|mvt|failed to fetch|unauthorized|forbidden|rate/i.test(
            errObj.message
          ))
      ) {
        setTileWarning(
          classifyMapResourceFailure({
            status,
            message: errObj?.message,
            phase: "tile-load",
          })
        );
      }
    });

    map.on("load", () => {
      if (isDisposed) {
        return;
      }

      // Refine MapTiler dataviz-v4-dark into a restrained dark navy-charcoal palette
      // before mounting RailGaadi corridor & station overlay layers.
      if (!isNoBasemapStyle) {
        applyDarkNavyBasemapTheme(map);
      }

      const initialData = mapDataRef.current;
      const { dotFilter, labelFilter } = buildStationFilterExpressions(
        showAllStationsRef.current
      );

      map.addSource(SRC_REMAINING, {
        type: "geojson",
        data: initialData.remainingLines,
      });
      map.addSource(SRC_COMPLETED, {
        type: "geojson",
        data: initialData.completedLines,
      });
      map.addSource(SRC_DIVERSION, {
        type: "geojson",
        data: initialData.diversionLines,
      });
      map.addSource(SRC_SCHEMATIC_REMAINING, {
        type: "geojson",
        data: initialData.schematicRemainingLines,
      });
      map.addSource(SRC_SCHEMATIC_COMPLETED, {
        type: "geojson",
        data: initialData.schematicCompletedLines,
      });
      map.addSource(SRC_STATIONS, {
        type: "geojson",
        data: buildStationsFeatureCollection(initialData),
      });
      map.addSource(SRC_DISCOVERY, {
        type: "geojson",
        data: discoveryGeoJsonRef.current,
        cluster: true,
        clusterMaxZoom: 9,
        clusterRadius: 42,
      });

      // 1. Remaining route dark casing & subdued dashed track
      map.addLayer({
        id: "rail-remaining-casing",
        type: "line",
        source: SRC_REMAINING,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#0A1422",
          "line-width": ["interpolate", ["linear"], ["zoom"], 4, 4.4, 8, 5.6, 12, 6.8],
          "line-opacity": 0.72,
        },
      });
      map.addLayer({
        id: "rail-remaining-line",
        type: "line",
        source: SRC_REMAINING,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": journey.status === "cancelled" ? "#F87171" : "#7E90A8",
          "line-width": ["interpolate", ["linear"], ["zoom"], 4, 2.2, 8, 2.8, 12, 3.4],
          "line-opacity": journey.status === "cancelled" ? 0.5 : 0.82,
          "line-dasharray": [2.4, 2.2],
        },
      });

      // 2. Schematic fallback connectors (distinct dotted aesthetic when geometry unavailable)
      map.addLayer({
        id: "rail-schematic-remaining-line",
        type: "line",
        source: SRC_SCHEMATIC_REMAINING,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#7E90A8",
          "line-width": 1.8,
          "line-opacity": 0.65,
          "line-dasharray": [1, 2.4],
        },
      });
      map.addLayer({
        id: "rail-schematic-completed-line",
        type: "line",
        source: SRC_SCHEMATIC_COMPLETED,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#60A5FA",
          "line-width": 2.1,
          "line-opacity": 0.82,
          "line-dasharray": [1, 2.2],
        },
      });

      // 3. Diversion overlay (amber casing & dashed stroke)
      map.addLayer({
        id: "rail-diversion-casing",
        type: "line",
        source: SRC_DIVERSION,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#0A1422",
          "line-width": 5.4,
          "line-opacity": 0.75,
        },
      });
      map.addLayer({
        id: "rail-diversion-line",
        type: "line",
        source: SRC_DIVERSION,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#F59E0B",
          "line-width": 3,
          "line-opacity": 0.9,
          "line-dasharray": [3, 1.5],
        },
      });

      // 4. Completed route restrained backlight, crisp casing & dominant vivid blue stroke
      map.addLayer({
        id: "rail-completed-glow",
        type: "line",
        source: SRC_COMPLETED,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#2563EB",
          "line-width": 9,
          "line-opacity": 0.14,
          "line-blur": 3,
        },
      });
      map.addLayer({
        id: "rail-completed-casing",
        type: "line",
        source: SRC_COMPLETED,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#091322",
          "line-width": ["interpolate", ["linear"], ["zoom"], 4, 5.2, 8, 6.6, 12, 8.2],
          "line-opacity": 0.92,
        },
      });
      map.addLayer({
        id: "rail-completed-line",
        type: "line",
        source: SRC_COMPLETED,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#3B82F6",
          "line-width": ["interpolate", ["linear"], ["zoom"], 4, 3.2, 8, 4.1, 12, 5.1],
          "line-opacity": 0.98,
        },
      });

      // 5. Station markers (outer halo, progressive zoom filter, selected ring, collision-aware labels)
      map.addLayer({
        id: "rail-stations-current-halo",
        type: "circle",
        source: SRC_STATIONS,
        filter: ["==", ["get", "isCurrentReport"], true],
        paint: {
          "circle-radius": 9.5,
          "circle-color": "rgba(59, 130, 246, 0.22)",
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#60A5FA",
        },
      });

      map.addLayer({
        id: "rail-stations-selected",
        type: "circle",
        source: SRC_STATIONS,
        filter: ["==", ["get", "key"], selectedStationKeyRef.current ?? ""],
        paint: {
          "circle-radius": 12.5,
          "circle-color": "rgba(255, 255, 255, 0.1)",
          "circle-stroke-width": 2,
          "circle-stroke-color": "#FFFFFF",
        },
      });

      const stationFillExpr: ExpressionSpecification = [
        "case",
        ["==", ["get", "state"], "skipped"],
        "#F87171",
        ["any", ["==", ["get", "isOrigin"], true], ["==", ["get", "isDestination"], true]],
        "#FFFFFF",
        ["==", ["get", "isCurrentReport"], true],
        "#60A5FA",
        ["==", ["get", "isNextHalt"], true],
        "#E2E8F0",
        ["==", ["get", "state"], "passed"],
        "#3B82F6",
        "#94A3B8",
      ];

      const stationRadiusExpr: ExpressionSpecification = [
        "case",
        ["any", ["==", ["get", "isOrigin"], true], ["==", ["get", "isDestination"], true]],
        6,
        ["==", ["get", "isCurrentReport"], true],
        5,
        ["==", ["get", "isNextHalt"], true],
        4.6,
        ["==", ["get", "isHalt"], true],
        3.6,
        2.2,
      ];

      map.addLayer({
        id: "rail-stations-dot",
        type: "circle",
        source: SRC_STATIONS,
        filter: dotFilter as FilterSpecification,
        paint: {
          "circle-radius": stationRadiusExpr,
          "circle-color": stationFillExpr,
          "circle-stroke-width": 1.6,
          "circle-stroke-color": "#08111E",
        },
      });

      map.addLayer({
        id: "rail-stations-hit",
        type: "circle",
        source: SRC_STATIONS,
        filter: dotFilter as FilterSpecification,
        paint: {
          "circle-radius": 16,
          "circle-opacity": 0,
        },
      });

      if (!isNoBasemapStyle) {
        map.addLayer({
          id: "rail-stations-label",
          type: "symbol",
          source: SRC_STATIONS,
          minzoom: 2,
          filter: labelFilter as FilterSpecification,
          layout: {
            "text-field": [
              "step",
              ["zoom"],
              [
                "case",
                ["any", ["==", ["get", "isOrigin"], true], ["==", ["get", "isDestination"], true]],
                ["concat", ["get", "stationName"], " (", ["get", "stationCode"], ")"],
                ["get", "stationCode"],
              ],
              STATION_VISIBILITY_ZOOM_THRESHOLDS.fullNameHaltMinZoom,
              [
                "case",
                ["any", ["==", ["get", "isOrigin"], true], ["==", ["get", "isDestination"], true]],
                ["concat", ["get", "stationName"], " (", ["get", "stationCode"], ")"],
                [
                  "any",
                  ["==", ["get", "isCurrentReport"], true],
                  ["==", ["get", "isNextHalt"], true],
                  ["==", ["get", "isHalt"], true],
                ],
                ["get", "stationName"],
                ["get", "stationCode"],
              ],
              STATION_VISIBILITY_ZOOM_THRESHOLDS.fullNameAllMinZoom,
              ["concat", ["get", "stationName"], " (", ["get", "stationCode"], ")"],
            ],
            "text-font": ["Open Sans Semibold", "Arial Unicode MS Bold"],
            "text-size": [
              "case",
              ["any", ["==", ["get", "isOrigin"], true], ["==", ["get", "isDestination"], true]],
              11.5,
              ["any", ["==", ["get", "isCurrentReport"], true], ["==", ["get", "isNextHalt"], true]],
              11,
              ["==", ["get", "isHalt"], true],
              10.5,
              9.8,
            ],
            "text-variable-anchor": [
              "top",
              "bottom",
              "left",
              "right",
              "top-left",
              "top-right",
              "bottom-left",
              "bottom-right",
            ],
            "text-radial-offset": 0.95,
            "text-padding": 6,
            "text-allow-overlap": false,
            "text-ignore-placement": false,
            "text-optional": true,
            "symbol-sort-key": [
              "case",
              ["any", ["==", ["get", "isOrigin"], true], ["==", ["get", "isDestination"], true]],
              0,
              ["==", ["get", "isCurrentReport"], true],
              1,
              ["==", ["get", "isNextHalt"], true],
              2,
              ["==", ["get", "isHalt"], true],
              4,
              8,
            ],
          },
          paint: {
            "text-color": [
              "case",
              ["any", ["==", ["get", "isOrigin"], true], ["==", ["get", "isDestination"], true]],
              "#F8FAFC",
              ["any", ["==", ["get", "isCurrentReport"], true], ["==", ["get", "isNextHalt"], true]],
              "#E2E8F0",
              "#B8C5D6",
            ],
            "text-halo-color": DARK_NAVY_BASEMAP_PALETTE.labelHalo,
            "text-halo-width": 1.6,
          },
        });
      }

      // 6. Optional OpenStreetMap Geographical Discovery layers (disabled by default until toggled on)
      registerDiscoveryCategoryIcons(map);
      const initialExploreVisibility = exploreLayerEnabledRef.current ? "visible" : "none";
      map.addLayer({
        id: "discovery-clusters",
        type: "circle",
        source: SRC_DISCOVERY,
        filter: ["has", "point_count"],
        layout: { visibility: initialExploreVisibility },
        paint: {
          "circle-color": "rgba(15, 118, 110, 0.86)",
          "circle-radius": ["step", ["get", "point_count"], 11, 6, 13.5, 15, 16],
          "circle-stroke-width": 1.4,
          "circle-stroke-color": "#5EEAD4",
          "circle-opacity": 0.9,
        },
      });

      if (!isNoBasemapStyle) {
        map.addLayer({
          id: "discovery-cluster-count",
          type: "symbol",
          source: SRC_DISCOVERY,
          filter: ["has", "point_count"],
          layout: {
            visibility: initialExploreVisibility,
            "text-field": ["get", "point_count_abbreviated"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": 10.5,
          },
          paint: {
            "text-color": "#F0FDFA",
          },
        });
      }

      map.addLayer({
        id: "discovery-selected-ring",
        type: "circle",
        source: SRC_DISCOVERY,
        filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "id"], ""]],
        layout: { visibility: initialExploreVisibility },
        paint: {
          "circle-radius": 13,
          "circle-color": "rgba(94, 234, 212, 0.16)",
          "circle-stroke-width": 2,
          "circle-stroke-color": "#FFFFFF",
        },
      });

      map.addLayer({
        id: "discovery-points",
        type: "circle",
        source: SRC_DISCOVERY,
        filter: ["!", ["has", "point_count"]],
        layout: { visibility: initialExploreVisibility },
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            4,
            4.5,
            8,
            6.5,
            12,
            7.5,
          ],
          "circle-color": [
            "match",
            ["get", "category"],
            "waterbody",
            "#06B6D4",
            "peak_pass",
            "#10B981",
            "railway_structure",
            "#F59E0B",
            "landmark",
            "#A855F7",
            "#94A3B8",
          ],
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#08111E",
          "circle-opacity": 0.95,
        },
      });

      map.addLayer({
        id: "discovery-icons",
        type: "symbol",
        source: SRC_DISCOVERY,
        minzoom: 8.2,
        filter: ["!", ["has", "point_count"]],
        layout: {
          visibility: initialExploreVisibility,
          "icon-image": ["concat", "discovery-icon-", ["get", "category"]],
          "icon-size": 1,
          "icon-allow-overlap": false,
          "icon-ignore-placement": false,
          "icon-optional": true,
        },
      });

      if (!isNoBasemapStyle) {
        map.addLayer({
          id: "discovery-labels",
          type: "symbol",
          source: SRC_DISCOVERY,
          minzoom: 7.8,
          filter: ["!", ["has", "point_count"]],
          layout: {
            visibility: initialExploreVisibility,
            "text-field": ["get", "displayName"],
            "text-font": ["Open Sans Semibold", "Arial Unicode MS Regular"],
            "text-size": 10.5,
            "text-variable-anchor": ["top", "bottom", "left", "right"],
            "text-radial-offset": 1.15,
            "text-padding": 6,
            "text-optional": true,
          },
          paint: {
            "text-color": "#E2E8F0",
            "text-halo-color": DARK_NAVY_BASEMAP_PALETTE.labelHalo,
            "text-halo-width": 1.5,
          },
        });
      }

      // Single prioritized click/hover arbitration prevents simultaneous station & discovery popups (P3-6)
      const interactiveLayers = [
        "rail-stations-hit",
        "discovery-clusters",
        "discovery-icons",
        "discovery-points",
      ].filter((layerId) => Boolean(map.getLayer(layerId)));

      map.on("mousemove", (e: MapLayerMouseEvent) => {
        if (interactiveLayers.length === 0) {
          return;
        }
        const hovered = map.queryRenderedFeatures(e.point, {
          layers: interactiveLayers,
        });
        map.getCanvas().style.cursor = hovered.length > 0 ? "pointer" : "";
      });

      map.on("click", (e: MapLayerMouseEvent) => {
        if (interactiveLayers.length === 0) {
          return;
        }
        const rendered = map.queryRenderedFeatures(e.point, {
          layers: interactiveLayers,
        });
        const resolution = resolvePriorityMapFeatureClick(
          rendered.map((f) => ({
            layerId: f.layer.id,
            properties: f.properties as Record<string, unknown>,
            coordinates:
              f.geometry.type === "Point"
                ? [f.geometry.coordinates[0]!, f.geometry.coordinates[1]!]
                : null,
          }))
        );
        if (!resolution) {
          return;
        }
        if (resolution.kind === "station") {
          lastMapClickedKeyRef.current = resolution.stationKey;
          setDiscoverySelectionRef.current(null);
          setWeatherSelection(null);
          onClearElevationSample?.();
          setStationSelectionRef.current(resolution.stationKey);
          return;
        }
        if (resolution.kind === "discovery-cluster") {
          const src = map.getSource(SRC_DISCOVERY) as GeoJSONSource | undefined;
          if (!src) return;
          void src
            .getClusterExpansionZoom(resolution.clusterId)
            .then((zoom) => {
              map.easeTo({
                center: [resolution.coordinates[0], resolution.coordinates[1]],
                zoom,
                duration: prefersReducedMotionRef.current ? 0 : 320,
              });
            })
            .catch(() => {});
          return;
        }
        if (resolution.kind === "discovery-feature") {
          setStationSelectionRef.current(null);
          setWeatherSelection(null);
          onClearElevationSample?.();
          setDiscoverySelectionRef.current(resolution.featureId);
        }
      });

      if (isNoBasemapStyle) {
        const endpointMarkers: Marker[] = [];
        for (const pt of initialData.stationPoints) {
          if (!pt.stop.isOrigin && !pt.stop.isDestination && !pt.isNextHalt) {
            continue;
          }
          const badge = document.createElement("span");
          badge.className = "railgaadi-offline-station-badge";
          badge.textContent = pt.stop.stationCode;
          badge.style.padding = "1px 5px";
          badge.style.borderRadius = "4px";
          badge.style.fontSize = "10px";
          badge.style.fontWeight = "600";
          badge.style.fontFamily = "var(--font-mono), monospace";
          badge.style.color = pt.stop.isOrigin || pt.stop.isDestination ? "#FFFFFF" : "#CBD5E1";
          badge.style.backgroundColor = "rgba(8, 17, 30, 0.88)";
          badge.style.border = "1px solid rgba(148, 163, 184, 0.45)";
          badge.style.pointerEvents = "none";
          badge.style.zIndex = "5";
          badge.style.transform = "translateY(-14px)";
          const mk = new Marker({ element: badge, anchor: "bottom" })
            .setLngLat([pt.coordinates[0], pt.coordinates[1]])
            .addTo(map);
          endpointMarkers.push(mk);
        }
        offlineEndpointMarkersRef.current = endpointMarkers;
      }

      if (devMockError === "tile-error") {
        setTileWarning(classifyMapResourceFailure({ phase: "tile-load" }));
      }

      sourcesReadyRef.current = true;

      if (!effectiveInitialCamera && !initialBoundsAppliedRef.current && initialData.bounds) {
        initialBoundsAppliedRef.current = true;
        map.fitBounds(initialData.bounds as LngLatBoundsLike, {
          padding: getFitRoutePadding(variant, container.clientWidth),
          duration: 0,
          maxZoom: 11,
        });
      }
      collapseMobileAttribution();
      persistCurrentCamera();
    });

    let lastMeasuredWidth = container.clientWidth;
    let lastMeasuredHeight = container.clientHeight;
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (isDisposed) {
              return;
            }
            const nextW = container.clientWidth;
            const nextH = container.clientHeight;
            if (nextW === 0 || nextH === 0) {
              return;
            }
            map.resize();
            collapseMobileAttribution();
            const movedMaterially =
              Math.abs(nextW - lastMeasuredWidth) >= 24 ||
              Math.abs(nextH - lastMeasuredHeight) >= 24;
            if (movedMaterially) {
              lastMeasuredWidth = nextW;
              lastMeasuredHeight = nextH;
              if (
                !userAdjustedCameraRef.current &&
                sourcesReadyRef.current &&
                mapDataRef.current.bounds
              ) {
                map.fitBounds(mapDataRef.current.bounds as LngLatBoundsLike, {
                  padding: getFitRoutePadding(variant, nextW),
                  duration: 0,
                  maxZoom: 11,
                });
              }
            }
          })
        : null;
    resizeObserver?.observe(container);

    return () => {
      isDisposed = true;
      sourcesReadyRef.current = false;
      initialBoundsAppliedRef.current = false;
      attribButton?.removeEventListener("click", handleAttribButtonClick);
      resizeObserver?.disconnect();
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      if (focusRestoreRafRef.current !== null) {
        cancelAnimationFrame(focusRestoreRafRef.current);
        focusRestoreRafRef.current = null;
      }
      trainMarkerRef.current?.remove();
      trainMarkerRef.current = null;
      trainMarkerDomRef.current = null;
      elevationMarkerRef.current?.remove();
      elevationMarkerRef.current = null;
      for (const wm of weatherMarkersRef.current) {
        wm.marker.remove();
      }
      weatherMarkersRef.current = [];
      for (const om of offlineEndpointMarkersRef.current) {
        om.remove();
      }
      offlineEndpointMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
    // Intentionally initialize once per styleUrl/WebGL/route/manual-retry identity without destroying map on data refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleUrl, webglSupported, journey.trainNumber, journey.departureDate, mapRetryNonce]);

  // Update GeoJSON sources smoothly when journey data refreshes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !sourcesReadyRef.current) {
      return;
    }

    (map.getSource(SRC_COMPLETED) as GeoJSONSource | undefined)?.setData(
      mapData.completedLines
    );
    (map.getSource(SRC_REMAINING) as GeoJSONSource | undefined)?.setData(
      mapData.remainingLines
    );
    (map.getSource(SRC_DIVERSION) as GeoJSONSource | undefined)?.setData(
      mapData.diversionLines
    );
    (map.getSource(SRC_SCHEMATIC_COMPLETED) as GeoJSONSource | undefined)?.setData(
      mapData.schematicCompletedLines
    );
    (map.getSource(SRC_SCHEMATIC_REMAINING) as GeoJSONSource | undefined)?.setData(
      mapData.schematicRemainingLines
    );
    (map.getSource(SRC_STATIONS) as GeoJSONSource | undefined)?.setData(
      stationsGeoJson
    );
  }, [mapData, stationsGeoJson]);

  // 1. Update Discovery GeoJSON data ONLY when dataset/filter changes (avoids worker re-serialization on pan/click)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !sourcesReadyRef.current) {
      return;
    }
    const src = map.getSource(SRC_DISCOVERY) as GeoJSONSource | undefined;
    if (src) {
      src.setData(discoveryGeoJson);
    }
  }, [discoveryGeoJson]);

  // 2. Toggle Discovery layer visibility without re-uploading GeoJSON source data
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !sourcesReadyRef.current) {
      return;
    }
    const vis = exploreLayerEnabled ? "visible" : "none";
    const layerIds = [
      "discovery-clusters",
      "discovery-cluster-count",
      "discovery-selected-ring",
      "discovery-points",
      "discovery-icons",
      "discovery-labels",
    ];
    for (const id of layerIds) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, "visibility", vis);
      }
    }
  }, [exploreLayerEnabled]);

  // 3. Highlight selected discovery feature without touching GeoJSON source data
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !sourcesReadyRef.current || !map.getLayer("discovery-selected-ring")) {
      return;
    }
    map.setFilter("discovery-selected-ring", [
      "all",
      ["!", ["has", "point_count"]],
      ["==", ["get", "id"], activeDiscoveryId ?? ""],
    ]);
  }, [activeDiscoveryId]);

  // Ease map smoothly when a specific discovery feature is inspected from Explore tab
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !exploreLayerEnabled || !selectedDiscoveryFeature) {
      lastDiscoveryPanKeyRef.current = null;
      return;
    }

    const key = `${selectedDiscoveryFeature.id}:${selectedDiscoveryFeature.coordinates.lng}`;
    if (lastDiscoveryPanKeyRef.current !== key) {
      lastDiscoveryPanKeyRef.current = key;
      userAdjustedCameraRef.current = true;
      setFollowTrain(false);
      followTrainRef.current = false;
      const rafId = requestAnimationFrame(() => {
        if (!mapRef.current) {
          return;
        }
        mapRef.current.resize();
        mapRef.current.easeTo({
          center: [
            selectedDiscoveryFeature.coordinates.lng,
            selectedDiscoveryFeature.coordinates.lat,
          ],
          zoom: Math.max(mapRef.current.getZoom(), 9.2),
          duration: prefersReducedMotion ? 0 : 480,
        });
      });
      return () => cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [exploreLayerEnabled, selectedDiscoveryFeature, prefersReducedMotion]);

  // Synchronize "Show all stations" map filter toggle cleanly without tearing down map layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !sourcesReadyRef.current || !map.getLayer("rail-stations-dot")) {
      return;
    }
    const { dotFilter, labelFilter } = buildStationFilterExpressions(showAllStations);
    map.setFilter("rail-stations-dot", dotFilter as FilterSpecification);
    map.setFilter("rail-stations-hit", dotFilter as FilterSpecification);
    if (map.getLayer("rail-stations-label")) {
      map.setFilter("rail-stations-label", labelFilter as FilterSpecification);
    }
  }, [showAllStations]);

  // Update selected station highlight filter and pan if triggered externally (e.g. from station timeline)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !sourcesReadyRef.current || !map.getLayer("rail-stations-selected")) {
      return;
    }
    map.setFilter("rail-stations-selected", [
      "==",
      ["get", "key"],
      activeStationKey ?? "",
    ]);

    if (
      activeStationKey &&
      activeStationKey !== lastMapClickedKeyRef.current &&
      selectedStation?.coordinates
    ) {
      userAdjustedCameraRef.current = true;
      setFollowTrain(false);
      followTrainRef.current = false;
      map.easeTo({
        center: [selectedStation.coordinates.lng, selectedStation.coordinates.lat],
        zoom: Math.max(map.getZoom(), 7.5),
        duration: prefersReducedMotion ? 0 : 450,
      });
    } else if (!activeStationKey) {
      lastMapClickedKeyRef.current = null;
    }
  }, [activeStationKey, selectedStation, prefersReducedMotion]);

  // Synchronize selected terrain elevation pin independently of live train telemetry
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }

    if (!selectedElevationSample) {
      elevationMarkerRef.current?.remove();
      elevationMarkerRef.current = null;
      lastElevationSampleKeyRef.current = null;
      return;
    }

    if (!elevationMarkerRef.current) {
      elevationMarkerRef.current = new Marker({
        element: createTerrainPinDom(),
        anchor: "center",
      })
        .setLngLat([selectedElevationSample.lng, selectedElevationSample.lat])
        .addTo(map);
    } else {
      elevationMarkerRef.current.setLngLat([
        selectedElevationSample.lng,
        selectedElevationSample.lat,
      ]);
    }

    const nextKey = `${selectedElevationSample.index}:${selectedElevationSample.lng}:${selectedElevationSample.lat}`;
    if (lastElevationSampleKeyRef.current !== nextKey) {
      lastElevationSampleKeyRef.current = nextKey;
      userAdjustedCameraRef.current = true;
      setFollowTrain(false);
      followTrainRef.current = false;

      const rafId = requestAnimationFrame(() => {
        if (!mapRef.current) {
          return;
        }
        mapRef.current.resize();
        mapRef.current.easeTo({
          center: [selectedElevationSample.lng, selectedElevationSample.lat],
          zoom: Math.max(mapRef.current.getZoom(), 7.5),
          duration: prefersReducedMotion ? 0 : 450,
        });
      });
      return () => cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [selectedElevationSample, prefersReducedMotion]);

  // Synchronize optional Weather DOM markers ONLY when marker dataset or visibility changes (reuses markers across clicks)
  useEffect(() => {
    const map = mapRef.current;
    for (const wm of weatherMarkersRef.current) {
      wm.marker.remove();
    }
    weatherMarkersRef.current = [];

    if (!map || !webglSupported || !styleUrl || !weatherLayerEnabled) {
      lastWeatherPanKeyRef.current = null;
      return;
    }

    const created: {
      readonly key: string;
      readonly marker: Marker;
      readonly el: HTMLButtonElement;
      readonly isSimulated: boolean;
    }[] = [];

    for (const item of availableWeatherMarkers) {
      if (!item.coordinates) {
        continue;
      }
      const isSimPin =
        Boolean(weatherData?.isSimulated) || item.weather?.source === "demo-fixture";
      const el = createWeatherPinDom(
        item,
        activeWeatherKey === item.locationKey,
        isSimPin,
        () => {
          setStationSelectionRef.current(null);
          onClearElevationSample?.();
          setDiscoverySelectionRef.current(null);
          setWeatherSelection(item.locationKey);
        }
      );
      const marker = new Marker({
        element: el,
        anchor: "bottom",
      })
        .setLngLat([item.coordinates.lng, item.coordinates.lat])
        .addTo(map);
      created.push({ key: item.locationKey, marker, el, isSimulated: isSimPin });
    }
    weatherMarkersRef.current = created;

    return () => {
      for (const wm of created) {
        wm.marker.remove();
      }
      if (weatherMarkersRef.current === created) {
        weatherMarkersRef.current = [];
      }
    };
    // Selection state (`activeWeatherKey`) is updated in-place below without rebuilding DOM markers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    weatherLayerEnabled,
    availableWeatherMarkers,
    weatherData?.isSimulated,
    webglSupported,
    styleUrl,
    onClearElevationSample,
    setWeatherSelection,
  ]);

  // Update Weather marker selection styling in-place & smoothly center selected weather location
  useEffect(() => {
    for (const wm of weatherMarkersRef.current) {
      updateWeatherPinSelectionDom(wm.el, wm.key === activeWeatherKey, wm.isSimulated);
    }

    if (!weatherLayerEnabled || !selectedWeatherItem?.coordinates) {
      lastWeatherPanKeyRef.current = null;
      return;
    }

    const key = `${selectedWeatherItem.locationKey}:${selectedWeatherItem.coordinates.lng}`;
    if (lastWeatherPanKeyRef.current !== key) {
      lastWeatherPanKeyRef.current = key;
      userAdjustedCameraRef.current = true;
      setFollowTrain(false);
      followTrainRef.current = false;
      const rafId = requestAnimationFrame(() => {
        if (!mapRef.current || !selectedWeatherItem.coordinates) {
          return;
        }
        mapRef.current.resize();
        mapRef.current.easeTo({
          center: [
            selectedWeatherItem.coordinates.lng,
            selectedWeatherItem.coordinates.lat,
          ],
          zoom: Math.max(mapRef.current.getZoom(), 6.8),
          duration: prefersReducedMotion ? 0 : 450,
        });
      });
      return () => cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [
    weatherLayerEnabled,
    activeWeatherKey,
    selectedWeatherItem,
    prefersReducedMotion,
  ]);

  // Synchronize directional train marker (smoothly interpolates ONLY between accepted updates when fresh)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !webglSupported || !styleUrl) {
      return;
    }

    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    const pos = mapData.trainPosition;
    if (!pos) {
      trainMarkerRef.current?.remove();
      trainMarkerRef.current = null;
      lastAcceptedPosRef.current = null;
      return;
    }

    if (!trainMarkerDomRef.current) {
      trainMarkerDomRef.current = createTrainMarkerDom();
    }
    const dom = trainMarkerDomRef.current;

    const kind = pos.positionKind;
    const isEligibleRecentPulse =
      kind === "provider-reported" &&
      journey.status === "running" &&
      journey.freshnessTier === "recent" &&
      !prefersReducedMotion;

    if (isEligibleRecentPulse) {
      dom.pulseHalo.style.display = "block";
      dom.pulseHalo.className = "railgaadi-train-pulse-active";
    } else {
      dom.pulseHalo.style.display = "none";
      dom.pulseHalo.className = "";
    }

    if (kind === "completed") {
      dom.ring.style.backgroundColor = "rgba(15, 118, 110, 0.24)";
      dom.ring.style.border = "1.5px solid rgba(45, 212, 191, 0.65)";
      dom.core.style.backgroundColor = "#0F766E";
      dom.root.setAttribute("aria-label", "Completed train marker");
    } else if (kind === "last-reported") {
      dom.ring.style.backgroundColor = "rgba(245, 158, 11, 0.22)";
      dom.ring.style.border = "1.5px solid rgba(251, 191, 36, 0.72)";
      dom.core.style.backgroundColor = "#B45309";
      dom.root.setAttribute("aria-label", "Last reported train position marker");
    } else if (kind === "estimated") {
      dom.ring.style.backgroundColor = "rgba(3, 105, 161, 0.22)";
      dom.ring.style.border = "1.5px dashed rgba(125, 211, 252, 0.85)";
      dom.core.style.backgroundColor = "#0369A1";
      dom.root.setAttribute("aria-label", "Estimated train position marker");
    } else {
      dom.ring.style.backgroundColor = "rgba(37, 99, 235, 0.24)";
      dom.ring.style.border = "1.5px solid rgba(147, 197, 253, 0.72)";
      dom.core.style.backgroundColor = "#2563EB";
      dom.root.setAttribute("aria-label", "Reported train position marker");
    }

    if (pos.bearingDegrees !== null) {
      dom.directionalTrain.style.display = "block";
      dom.stationaryTrain.style.display = "none";
      dom.core.style.transform = `rotate(${pos.bearingDegrees}deg)`;
    } else {
      dom.directionalTrain.style.display = "none";
      dom.stationaryTrain.style.display = "block";
      dom.core.style.transform = "rotate(0deg)";
    }

    if (journey.status === "running" && kind === "last-reported") {
      dom.tag.textContent = "Last reported position";
      const isNarrowContainer =
        (containerRef.current?.clientWidth ?? 0) > 0 &&
        (containerRef.current?.clientWidth ?? 0) < 640;
      dom.tag.style.whiteSpace = isNarrowContainer ? "normal" : "nowrap";
      dom.tag.style.maxWidth = isNarrowContainer ? "84px" : "none";
      dom.tag.style.textAlign = "center";
      dom.tag.style.display = "block";
    } else if (journey.status === "completed") {
      dom.tag.textContent = "Arrived";
      dom.tag.style.whiteSpace = "nowrap";
      dom.tag.style.maxWidth = "none";
      dom.tag.style.display = "block";
    } else {
      dom.tag.style.display = "none";
    }

    if (!trainMarkerRef.current) {
      trainMarkerRef.current = new Marker({
        element: dom.root,
        anchor: "center",
      })
        .setLngLat([pos.lng, pos.lat])
        .addTo(map);
      lastAcceptedPosRef.current = { lng: pos.lng, lat: pos.lat };
    } else {
      const prev = lastAcceptedPosRef.current;
      const movedEnough =
        prev !== null &&
        (Math.abs(prev.lng - pos.lng) > 0.0001 || Math.abs(prev.lat - pos.lat) > 0.0001);

      if (
        prev &&
        movedEnough &&
        journey.status === "running" &&
        !pos.isStaleFrozen &&
        !prefersReducedMotion
      ) {
        const startTime = performance.now();
        const durationMs = 850;
        const startLng = prev.lng;
        const startLat = prev.lat;

        const tick = (now: number) => {
          const t = Math.min(1, (now - startTime) / durationMs);
          const eased = 1 - Math.pow(1 - t, 3);
          const curLng = startLng + (pos.lng - startLng) * eased;
          const curLat = startLat + (pos.lat - startLat) * eased;
          trainMarkerRef.current?.setLngLat([curLng, curLat]);
          if (t < 1) {
            animFrameRef.current = requestAnimationFrame(tick);
          } else {
            lastAcceptedPosRef.current = { lng: pos.lng, lat: pos.lat };
            animFrameRef.current = null;
          }
        };
        animFrameRef.current = requestAnimationFrame(tick);
      } else {
        trainMarkerRef.current.setLngLat([pos.lng, pos.lat]);
        lastAcceptedPosRef.current = { lng: pos.lng, lat: pos.lat };
      }
    }

    if (followTrainRef.current) {
      map.easeTo({
        center: [pos.lng, pos.lat],
        duration: prefersReducedMotion ? 0 : 650,
      });
    }
  }, [mapData.trainPosition, journey.status, journey.freshnessTier, prefersReducedMotion, styleUrl, webglSupported]);

  // Camera action handlers
  const handleZoomIn = () => {
    const map = mapRef.current;
    if (!map) return;
    userAdjustedCameraRef.current = true;
    map.zoomIn({ duration: prefersReducedMotion ? 0 : 220 });
  };

  const handleZoomOut = () => {
    const map = mapRef.current;
    if (!map) return;
    userAdjustedCameraRef.current = true;
    map.zoomOut({ duration: prefersReducedMotion ? 0 : 220 });
  };

  const handleRotateStep = () => {
    const map = mapRef.current;
    if (!map) return;
    userAdjustedCameraRef.current = true;
    const nextBearing = (map.getBearing() + 30) % 360;
    map.easeTo({
      bearing: nextBearing,
      duration: prefersReducedMotion ? 0 : 260,
    });
  };

  const handleTogglePitch = () => {
    const map = mapRef.current;
    if (!map) return;
    userAdjustedCameraRef.current = true;
    const targetPitch = map.getPitch() > 12 ? 0 : 45;
    map.easeTo({
      pitch: targetPitch,
      duration: prefersReducedMotion ? 0 : 300,
    });
  };

  const handleResetOrientation = () => {
    const map = mapRef.current;
    if (!map) return;
    userAdjustedCameraRef.current = true;
    map.easeTo({
      bearing: 0,
      pitch: 0,
      duration: prefersReducedMotion ? 0 : 280,
    });
  };

  const handleFitRoute = () => {
    const map = mapRef.current;
    const containerWidth = containerRef.current?.clientWidth ?? 0;
    if (!map || !mapData.bounds) return;
    userAdjustedCameraRef.current = false;
    setFollowTrain(false);
    followTrainRef.current = false;
    map.fitBounds(mapData.bounds as LngLatBoundsLike, {
      padding: getFitRoutePadding(variant, containerWidth),
      duration: prefersReducedMotion ? 0 : 500,
      maxZoom: 11,
    });
  };

  const handleToggleFollowTrain = () => {
    const map = mapRef.current;
    const pos = mapData.trainPosition;
    if (!map || !pos) return;
    const next = !followTrain;
    setFollowTrain(next);
    followTrainRef.current = next;
    if (next) {
      userAdjustedCameraRef.current = true;
      map.easeTo({
        center: [pos.lng, pos.lat],
        zoom: Math.max(map.getZoom(), 9.2),
        duration: prefersReducedMotion ? 0 : 550,
      });
    } else {
      persistCurrentCamera(false);
    }
  };

  const handleSelectAdjacentStation = (delta: -1 | 1) => {
    if (selectableStations.length === 0) return;
    const nextIndex = Math.max(
      0,
      Math.min(selectableStations.length - 1, selectedStationIndex + delta)
    );
    const target = selectableStations[nextIndex]!;
    const key = getStationSelectionKey(target);
    setStationSelection(key);
    if (target.coordinates && mapRef.current) {
      userAdjustedCameraRef.current = true;
      setFollowTrain(false);
      followTrainRef.current = false;
      mapRef.current.easeTo({
        center: [target.coordinates.lng, target.coordinates.lat],
        duration: prefersReducedMotion ? 0 : 400,
      });
    }
  };

  const legendPositionKind: TrainPositionProvenanceKind | null = mapData.trainPosition
    ? mapData.trainPosition.positionKind
    : null;
  const legendTrainLabel = legendPositionKind
    ? formatMapLegendTrainLabel(legendPositionKind)
    : "Train";

  const expandMapHref = buildFullscreenMapHref(
    journey.trainNumber,
    journey.departureDate,
    {
      demoScenario,
      camera: cameraSnapshot,
    }
  );

  const containerDimensionsClass =
    variant === "fullscreen"
      ? "relative h-dvh w-full overflow-hidden bg-[#08111E] railgaadi-map-container"
      : "relative h-[440px] w-full overflow-hidden rounded-panel border border-line-subtle bg-[#08111E] shadow-control sm:h-[460px] lg:h-[620px] railgaadi-map-container";

  const isOfflineBasemapActive = isOfflineDevMapStyleUrl(styleUrl);
  const isPortfolioBasemapActive = isPortfolioRouteMapStyleUrl(styleUrl);

  // Explicit graceful fallback UI if MapTiler & portfolio route map are both disabled, WebGL unsupported, or basemap failed
  if ((!mapTilesEnabled && !portfolioMapMode) || !styleUrl || !webglSupported || styleFailure) {
    const fallbackTitle = !mapTilesEnabled && !portfolioMapMode
      ? "Interactive map tiles disabled"
      : !styleUrl
        ? "Map basemap key not configured"
        : !webglSupported
          ? "WebGL unavailable"
          : styleFailure!.title;

    const reasonText = !mapTilesEnabled
      ? mapTilesDisabledReason ??
        "Interactive MapTiler tiles are disabled by deployment policy. Route summary remains available below."
      : !styleUrl
        ? "MapTiler public API key (NEXT_PUBLIC_MAPTILER_KEY) is not configured."
        : !webglSupported
          ? "WebGL rendering is unavailable in this browser session."
          : styleFailure!.message;

    return (
      <section
        aria-label="Railway corridor map unavailable"
        className={`${containerDimensionsClass} flex flex-col justify-between p-5 text-slate-200`}
      >
        <div className="space-y-3">
          <div className="inline-flex items-center gap-2 rounded-pill border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{fallbackTitle}</span>
          </div>
          <p className="max-w-lg text-sm leading-relaxed text-slate-300">
            {reasonText}
          </p>
          {styleFailure?.retryable ? (
            <div>
              <button
                type="button"
                onClick={() => {
                  setStyleFailure(null);
                  setMapRetryNonce((n) => n + 1);
                }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry map load</span>
              </button>
            </div>
          ) : null}
          {mapData.trainPosition ? (
            <p className="text-xs text-slate-400 tabular-nums">
              {legendTrainLabel}:{" "}
              {mapData.trainPosition.anchorStationName ??
                journey.progress.currentStationName ??
                "Reported coordinates"}{" "}
              ({mapData.trainPosition.lat.toFixed(4)}°N,{" "}
              {mapData.trainPosition.lng.toFixed(4)}°E)
            </p>
          ) : null}
        </div>

        <div className="space-y-2.5">
          {selectableStations.length > 0 ? (
            <div className="rounded-control border border-white/10 bg-white/5 p-3">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                Mapped corridor halts ({selectableStations.length})
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {selectableStations.slice(0, 8).map((stop) => (
                  <span
                    key={getStationSelectionKey(stop)}
                    className="rounded border border-white/10 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-200"
                  >
                    {stop.stationCode}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          {styleFailure ? (
            <p className="text-[11px] text-slate-400">
              Basemap status is independent of live train timing and station data.
            </p>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label={`Interactive railway corridor map for train ${journey.trainNumber}`}
      className={containerDimensionsClass}
    >
      {/* MapLibre WebGL mount element */}
      <div
        ref={(node) => {
          containerRef.current = node;
          mapCanvasFocusRef.current = node;
        }}
        className="h-full w-full"
        tabIndex={0}
        aria-label="Pan, zoom, rotate, or tilt railway route map canvas"
      />

      {/* Screen-reader textual summary */}
      <p className="sr-only">
        {mapData.hasValidTrackGeometry
          ? `Route track loaded with ${mapData.stationPoints.length} station coordinates.`
          : mapData.hasSchematicFallback
            ? `Track geometry unavailable; showing schematic connectors across ${mapData.stationPoints.length} stations.`
            : "Geographic coordinates unavailable for this route."}{" "}
        {mapData.trainPosition
          ? `Current marker: ${legendTrainLabel}.`
          : "No live train position marker available."}
      </p>

      {/* Top-left route geometry, portfolio/offline & partial tile notices */}
      {(isPortfolioBasemapActive ||
        isOfflineBasemapActive ||
        tileWarning ||
        mapData.hasSchematicFallback ||
        mapData.hasGeometryGaps ||
        mapData.isDivertedRoute ||
        mapData.trainPosition?.offRouteWarning ||
        (journey.status === "running" && !mapData.trainPosition)) && (
        <div
          className={`pointer-events-none absolute left-3 z-10 flex max-w-[calc(100%-5.5rem)] flex-col gap-1.5 ${
            variant === "fullscreen" ? "top-24 sm:top-24" : "top-3"
          }`}
        >
          {isPortfolioBasemapActive ? (
            <div
              role="status"
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-control border border-blue-400/30 bg-slate-950/90 px-2.5 py-1 text-[11px] font-medium text-blue-200 backdrop-blur-sm"
            >
              <span>Portfolio route map — simplified corridor view (basemap tiles off)</span>
            </div>
          ) : isOfflineBasemapActive ? (
            <div
              role="status"
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-control border border-blue-400/30 bg-slate-950/90 px-2.5 py-1 text-[11px] font-medium text-blue-200 backdrop-blur-sm"
            >
              <span>Offline demo map — route geometry only</span>
            </div>
          ) : null}

          {tileWarning ? (
            <div
              role="alert"
              className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-control border border-amber-400/35 bg-slate-950/95 px-2.5 py-1.5 text-[11px] text-amber-200 shadow-lg backdrop-blur-sm"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">{tileWarning.title}</span>
              {tileWarning.retryable ? (
                <button
                  type="button"
                  onClick={() => {
                    setTileWarning(null);
                    setMapRetryNonce((n) => n + 1);
                  }}
                  className="inline-flex min-h-8 items-center rounded border border-amber-300/35 bg-amber-500/20 px-2 text-[11px] font-medium text-white hover:bg-amber-500/30 focus-visible:outline-2 focus-visible:outline-accent"
                >
                  Retry tiles
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setTileWarning(null)}
                aria-label="Dismiss map tile warning"
                className="inline-flex h-8 w-8 items-center justify-center rounded text-amber-200 hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {mapData.hasSchematicFallback ? (
            <div className="pointer-events-auto inline-flex items-center gap-1.5 rounded-control border border-amber-400/30 bg-slate-950/90 px-2.5 py-1.5 text-[11px] font-medium text-amber-200 backdrop-blur-sm">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Schematic connector — track geometry unavailable</span>
            </div>
          ) : null}

          {mapData.hasGeometryGaps && !mapData.hasSchematicFallback ? (
            <div className="pointer-events-auto inline-flex items-center gap-1.5 rounded-control border border-white/15 bg-slate-950/90 px-2.5 py-1.5 text-[11px] text-slate-200 backdrop-blur-sm">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
              <span>Route contains unmapped track gaps</span>
            </div>
          ) : null}

          {mapData.isDivertedRoute ? (
            <div className="pointer-events-auto inline-flex items-center gap-1.5 rounded-control border border-amber-400/35 bg-slate-950/90 px-2.5 py-1.5 text-[11px] font-medium text-amber-200 backdrop-blur-sm">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {mapData.trainPosition?.offRouteWarning
                  ? "Diverted train coordinates off scheduled corridor"
                  : "Date-specific diversion active"}
              </span>
            </div>
          ) : null}

          {journey.status === "running" && !mapData.trainPosition ? (
            <div className="pointer-events-auto inline-flex items-center gap-1.5 rounded-control border border-white/15 bg-slate-950/90 px-2.5 py-1.5 text-[11px] text-slate-300 backdrop-blur-sm">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <span>Live train coordinates unavailable — marker omitted</span>
            </div>
          ) : null}
        </div>
      )}

      {/* Map Controls Rail (44x44 mobile touch targets; bounded max-height keeps short mobile attribution unobstructed P3-8) */}
      <div
        className={`absolute right-2.5 z-20 flex max-h-[calc(100%-3.5rem)] flex-col gap-1.5 overflow-y-auto sm:right-3 sm:max-h-[calc(100%-3rem)] ${
          variant === "fullscreen" ? "top-24 sm:top-4" : "top-2.5 sm:top-2.5"
        }`}
      >
        {/* Expand / Fullscreen CTA when embedded in dashboard */}
        {variant === "dashboard" ? (
          <Link
            href={expandMapHref}
            prefetch={false}
            onClick={() => persistCurrentCamera()}
            aria-label="Expand immersive fullscreen map"
            className="inline-flex shrink-0 min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-control border border-white/15 bg-slate-950/90 px-2.5 text-xs font-medium text-slate-100 shadow-lg backdrop-blur-sm transition-colors duration-150 hover:border-white/30 hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-8 sm:min-w-8"
          >
            <Expand className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Expand</span>
          </Link>
        ) : null}

        {/* Zoom + Orientation cluster */}
        <div
          role="group"
          aria-label="Map zoom and orientation controls"
          className="flex shrink-0 flex-col overflow-hidden rounded-control border border-white/15 bg-slate-950/90 text-slate-100 shadow-lg backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={handleZoomIn}
            aria-label="Zoom in"
            title="Zoom in"
            className="flex h-11 w-11 items-center justify-center border-b border-white/10 transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8"
          >
            <Plus className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            aria-label="Zoom out"
            title="Zoom out"
            className={`flex h-11 w-11 items-center justify-center transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8 sm:border-b sm:border-white/10 ${
              variant === "fullscreen" ? "border-b border-white/10" : ""
            }`}
          >
            <Minus className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleRotateStep}
            aria-label="Rotate map 30 degrees"
            title="Rotate map 30°"
            className={`${
              variant === "dashboard" ? "hidden sm:flex" : "flex"
            } h-11 w-11 items-center justify-center border-b border-white/10 transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8`}
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleTogglePitch}
            aria-label={pitchDeg > 12 ? "Switch to 2D flat map" : "Tilt map to 3D view"}
            aria-pressed={pitchDeg > 12}
            title={pitchDeg > 12 ? "2D view" : "3D tilt view"}
            className={`${
              variant === "dashboard" ? "hidden sm:flex" : "flex"
            } h-11 w-11 items-center justify-center border-b border-white/10 text-[11px] font-semibold transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8 ${
              pitchDeg > 12 ? "bg-blue-600/30 text-blue-300" : ""
            }`}
          >
            {pitchDeg > 12 ? "3D" : "2D"}
          </button>
          <button
            type="button"
            onClick={handleResetOrientation}
            aria-label="Reset map orientation to North"
            title="Reset North & flat view"
            disabled={Math.abs(bearingDeg) < 1 && pitchDeg < 1}
            className={`${
              variant === "dashboard" ? "hidden sm:flex" : "flex"
            } h-11 w-11 items-center justify-center transition-colors hover:bg-white/10 disabled:opacity-40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8`}
          >
            <Compass
              className="h-4 w-4 sm:h-3.5 sm:w-3.5 transition-transform duration-150"
              style={{ transform: `rotate(${-bearingDeg}deg)` }}
              aria-hidden="true"
            />
          </button>
        </div>

        {/* Fit route, Follow train, and Show all stations */}
        <div
          role="group"
          aria-label="Route framing, train tracking, and station visibility controls"
          className="flex shrink-0 flex-col overflow-hidden rounded-control border border-white/15 bg-slate-950/90 text-slate-100 shadow-lg backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={handleFitRoute}
            aria-label="Fit entire route"
            title="Fit entire route"
            disabled={!mapData.bounds}
            className="flex h-11 w-11 items-center justify-center border-b border-white/10 transition-colors hover:bg-white/10 disabled:opacity-40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8"
          >
            <Route className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleToggleFollowTrain}
            aria-label={
              followTrain ? "Disable follow train camera" : "Follow train location"
            }
            aria-pressed={followTrain}
            title={
              mapData.trainPosition
                ? followTrain
                  ? "Following train (click or drag map to release)"
                  : "Follow train"
                : "Follow unavailable — train position not reported"
            }
            disabled={!mapData.trainPosition}
            className={`flex h-11 w-11 items-center justify-center border-b border-white/10 transition-colors hover:bg-white/10 disabled:opacity-40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8 ${
              followTrain ? "bg-blue-600/35 text-blue-300" : ""
            }`}
          >
            {followTrain ? (
              <Navigation className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
            ) : (
              <LocateFixed className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setShowAllStations((prev) => !prev)}
            aria-label="Show all stations"
            aria-pressed={showAllStations}
            title={
              showAllStations
                ? "Showing all stations (click for zoom-based density)"
                : "Show all stations"
            }
            disabled={selectableStations.length === 0}
            className={`flex h-11 w-11 items-center justify-center border-b border-white/10 transition-colors hover:bg-white/10 disabled:opacity-40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8 ${
              showAllStations ? "bg-blue-600/35 text-blue-300" : ""
            }`}
          >
            <Layers className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          </button>
          {weatherFeatureEnabled ? (
            <button
              type="button"
              onClick={toggleWeatherLayer}
              aria-label={weatherLayerEnabled ? "Hide weather layer" : "Show weather layer"}
              aria-pressed={weatherLayerEnabled}
              title={
                weatherLayerEnabled
                  ? "Weather layer active (click to hide)"
                  : "Toggle OpenWeather layer (uses loaded forecasts)"
              }
              className={`flex h-11 w-11 items-center justify-center border-b border-white/10 transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8 ${
                weatherLayerEnabled ? "bg-sky-500/35 text-sky-200" : ""
              }`}
            >
              <CloudSun className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
            </button>
          ) : null}
          {exploreFeatureEnabled ? (
            <button
              type="button"
              onClick={toggleExploreLayer}
              aria-label={
                exploreLayerEnabled
                  ? "Hide geographical explore layer"
                  : "Show geographical explore layer"
              }
              aria-pressed={exploreLayerEnabled}
              title={
                exploreLayerEnabled
                  ? "Explore layer active (click to hide)"
                  : "Toggle OpenStreetMap geographical features layer"
              }
              className={`flex h-11 w-11 items-center justify-center transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8 ${
                exploreLayerEnabled ? "bg-teal-500/35 text-teal-200" : ""
              }`}
            >
              <Landmark className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Selected Station Detail Card (non-modal region with Escape & 44px touch targets A11Y-3) */}
      {selectedStation ? (
        <div
          ref={activePopupRef}
          role="region"
          tabIndex={-1}
          aria-label={`Details for station ${selectedStation.stationName}`}
          className={`absolute left-3 z-20 rounded-panel border border-white/15 bg-slate-950/95 p-3.5 text-slate-100 shadow-xl backdrop-blur-md focus:outline-none ${
            variant === "fullscreen"
              ? "bottom-12 right-16 sm:bottom-12 sm:right-auto sm:w-[340px]"
              : "bottom-12 right-16 sm:bottom-12 sm:right-auto sm:w-[320px]"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                  {selectedStation.stationCode}
                </span>
                <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-medium capitalize text-blue-200">
                  {selectedStation.state === "skipped" && selectedStation.skipReason
                    ? selectedStation.skipReason
                    : selectedStation.state}
                </span>
                {selectedStation.platform ? (
                  <span className="text-[11px] text-slate-400">
                    PF {selectedStation.platform}
                  </span>
                ) : null}
              </div>
              <h3 className="mt-1 truncate text-sm font-semibold text-white">
                {selectedStation.stationName}
              </h3>
            </div>

            <button
              type="button"
              onClick={() => dismissActivePopup(true)}
              aria-label="Close station details"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-accent sm:h-8 sm:w-8"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <p className="mt-1.5 text-xs leading-relaxed text-slate-300 tabular-nums">
            {formatStopTimeSummary(selectedStation, journey.departureDate)}
          </p>

          <div className="mt-2.5 flex items-center justify-between border-t border-white/10 pt-2 text-[11px] text-slate-400 tabular-nums">
            <span>
              {selectedStation.distanceKm !== null
                ? `${selectedStation.distanceKm.toLocaleString("en-IN", { maximumFractionDigits: 1 })} km from origin`
                : `Stop #${selectedStation.sequence}`}
            </span>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleSelectAdjacentStation(-1)}
                disabled={selectedStationIndex <= 0}
                aria-label="Previous station on route"
                className="flex h-11 w-11 items-center justify-center rounded border border-white/10 hover:bg-white/10 disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-accent sm:h-8 sm:w-8"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleSelectAdjacentStation(1)}
                disabled={selectedStationIndex >= selectableStations.length - 1}
                aria-label="Next station on route"
                className="flex h-11 w-11 items-center justify-center rounded border border-white/10 hover:bg-white/10 disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-accent sm:h-8 sm:w-8"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Selected Terrain Elevation Sample Popup (non-modal region with Escape & clear provenance) */}
      {selectedElevationSample && !selectedStation ? (
        <div
          ref={activePopupRef}
          role="region"
          tabIndex={-1}
          aria-label="Selected terrain elevation sample"
          className="absolute bottom-12 left-3 right-16 z-20 rounded-panel border border-emerald-400/35 bg-slate-950/95 p-3.5 text-slate-100 shadow-xl backdrop-blur-md focus:outline-none sm:right-auto sm:w-[330px]"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                  Terrain sample
                </span>
                {selectedElevationSample.isSimulated ? (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                    Simulated
                  </span>
                ) : null}
              </div>
              <p className="mt-1.5 text-sm font-semibold text-white tabular-nums">
                {selectedElevationSample.elevationMeters !== null
                  ? `${selectedElevationSample.elevationMeters} m surface elevation`
                  : "Missing elevation data"}
              </p>
              <p className="mt-0.5 text-xs text-slate-300 tabular-nums">
                {selectedElevationSample.chainageKm.toFixed(1)} km route distance ·{" "}
                {selectedElevationSample.lat.toFixed(4)}°N,{" "}
                {selectedElevationSample.lng.toFixed(4)}°E
              </p>
            </div>

            {onClearElevationSample ? (
              <button
                type="button"
                onClick={() => dismissActivePopup(true)}
                aria-label="Clear selected elevation marker"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-accent sm:h-8 sm:w-8"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <p className="mt-2 border-t border-white/10 pt-2 text-[11px] text-slate-400">
            Terrain surface pin only — distinct from train marker and measured track
            altitude.
          </p>
        </div>
      ) : null}

      {/* Selected Weather Location Card (non-modal region with Escape & 44px touch targets) */}
      {weatherLayerEnabled &&
      selectedWeatherItem &&
      selectedWeatherItem.weather &&
      !selectedStation &&
      !selectedElevationSample &&
      !(exploreLayerEnabled && selectedDiscoveryFeature) ? (
        <div
          ref={activePopupRef}
          role="region"
          tabIndex={-1}
          aria-label={`Weather details for ${selectedWeatherItem.stationName}`}
          className="absolute bottom-12 left-3 right-16 z-20 rounded-panel border border-sky-400/35 bg-slate-950/95 p-3.5 text-slate-100 shadow-xl backdrop-blur-md focus:outline-none sm:right-auto sm:w-[335px]"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                  {selectedWeatherItem.weather.source === "openweather-current"
                    ? "Current weather"
                    : "Arrival forecast"}
                </span>
                {weatherData?.isSimulated ||
                selectedWeatherItem.weather.source === "demo-fixture" ? (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                    Simulated weather
                  </span>
                ) : weatherData?.isMixedVerification ? (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                    Real OpenWeather · Demo rail
                  </span>
                ) : null}
                <span className="font-mono text-[11px] text-slate-300">
                  {selectedWeatherItem.stationCode}
                </span>
              </div>
              <h3 className="mt-1 truncate text-sm font-semibold text-white">
                {selectedWeatherItem.stationName}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => dismissActivePopup(true)}
              aria-label="Close weather location details"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-accent sm:h-8 sm:w-8"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-2 flex items-center justify-between gap-3 border-y border-white/10 py-2">
            <div className="flex items-center gap-2">
              <WeatherConditionIcon
                category={selectedWeatherItem.weather.condition.category}
                dayOrNight={selectedWeatherItem.weather.condition.dayOrNight}
                className="h-6 w-6"
              />
              <div>
                <p className="text-base font-semibold text-white tabular-nums">
                  {selectedWeatherItem.weather.temperatureC !== null
                    ? `${Math.round(selectedWeatherItem.weather.temperatureC)}°C`
                    : "Unavailable"}
                </p>
                <p className="text-[11px] text-slate-300">
                  {formatWeatherConditionLabel(selectedWeatherItem.weather.condition)}
                </p>
              </div>
            </div>
            <div className="text-right text-[11px] text-slate-300 tabular-nums">
              <p>
                Precip. chance:{" "}
                {selectedWeatherItem.weather.precipitationProbabilityPercent !== null
                  ? `${selectedWeatherItem.weather.precipitationProbabilityPercent}%`
                  : "Unavail."}
              </p>
              <p>
                Wind:{" "}
                {selectedWeatherItem.weather.windSpeedKmh !== null
                  ? `${selectedWeatherItem.weather.windSpeedKmh} km/h`
                  : "N/A"}
              </p>
            </div>
          </div>

          <p className="mt-2 text-[11px] text-slate-300 tabular-nums">
            {selectedWeatherItem.weather.forecastForIso
              ? `Closest 3h forecast: ${formatIstTime(selectedWeatherItem.weather.forecastForIso)} IST`
              : `Observed: ${formatIstTime(selectedWeatherItem.weather.observedAtIso) ?? "Unavailable"} IST`}
            {selectedWeatherItem.weather.humidityPercent !== null
              ? ` · Humidity ${selectedWeatherItem.weather.humidityPercent}%`
              : ""}
          </p>
          <div className="mt-2 border-t border-white/10 pt-2">
            {selectedWeatherItem.weather.source === "demo-fixture" || weatherData?.isSimulated ? (
              <p className="text-[11px] text-slate-400">
                Simulated weather fixture — not supplied by OpenWeather
              </p>
            ) : (
              <OpenWeatherAttribution dark />
            )}
          </div>
        </div>
      ) : null}

      {/* Compact Unloaded/Loading Map Layer Chips (leaves central route & train marker completely unobstructed) */}
      {((weatherLayerEnabled && !weatherData && !dismissedHints.weather) ||
        (exploreLayerEnabled && !discoveryData && !dismissedHints.explore)) &&
      !selectedStation &&
      !selectedElevationSample &&
      !(weatherLayerEnabled && selectedWeatherItem?.weather) &&
      !(exploreLayerEnabled && selectedDiscoveryFeature) ? (
        <div
          aria-live="polite"
          className="pointer-events-none absolute bottom-10 left-2.5 right-[4.25rem] z-20 flex max-w-[calc(100%-5rem)] flex-col items-start gap-1.5 sm:bottom-11 sm:right-auto sm:max-w-[calc(100%-19rem)] sm:flex-row sm:flex-wrap sm:items-center"
        >
          {weatherLayerEnabled && !weatherData && !dismissedHints.weather ? (
            <div
              role="status"
              className="pointer-events-auto inline-flex max-w-full items-center gap-1.5 rounded-pill border border-sky-400/35 bg-slate-950/92 py-0.5 pl-2.5 pr-0.5 text-[11px] text-slate-100 shadow-lg backdrop-blur-sm sm:py-1 sm:pr-1"
            >
              <CloudSun className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
              <span className="min-w-0 truncate">
                {weatherLoading ? (
                  "Weather..."
                ) : (
                  <>
                    <span className="sm:hidden">Weather</span>
                    <span className="hidden sm:inline">Weather not loaded</span>
                  </>
                )}
              </span>
              {onOpenCompanion && !weatherLoading ? (
                <button
                  type="button"
                  onClick={() => onOpenCompanion("weather")}
                  aria-label="Open Companion Weather to load forecasts"
                  className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-pill bg-accent px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent sm:min-h-7"
                >
                  <span className="sm:hidden">Load</span>
                  <span className="hidden sm:inline">Open Weather</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setDismissedHints((prev) => ({ ...prev, weather: true }))}
                aria-label="Dismiss weather layer hint"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-pill text-slate-400 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-accent sm:h-7 sm:w-7"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {exploreLayerEnabled && !discoveryData && !dismissedHints.explore ? (
            <div
              role="status"
              className="pointer-events-auto inline-flex max-w-full items-center gap-1.5 rounded-pill border border-teal-400/35 bg-slate-950/92 py-0.5 pl-2.5 pr-0.5 text-[11px] text-slate-100 shadow-lg backdrop-blur-sm sm:py-1 sm:pr-1"
            >
              <Compass className="h-3.5 w-3.5 shrink-0 text-teal-300" aria-hidden="true" />
              <span className="min-w-0 truncate">
                {discoveryLoading ? (
                  "Explore..."
                ) : (
                  <>
                    <span className="sm:hidden">Explore</span>
                    <span className="hidden sm:inline">Explore not loaded</span>
                  </>
                )}
              </span>
              {onOpenCompanion && !discoveryLoading ? (
                <button
                  type="button"
                  onClick={() => onOpenCompanion("explore")}
                  aria-label="Open Companion Explore to discover geography"
                  className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-pill bg-accent px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent sm:min-h-7"
                >
                  <span className="sm:hidden">Load</span>
                  <span className="hidden sm:inline">Open Explore</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setDismissedHints((prev) => ({ ...prev, explore: true }))}
                aria-label="Dismiss explore layer hint"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-pill text-slate-400 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-accent sm:h-7 sm:w-7"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Selected OpenStreetMap Explore Feature Inspection Popup (non-modal region with Escape & 44px touch targets) */}
      {exploreLayerEnabled &&
      selectedDiscoveryFeature &&
      !selectedStation &&
      !selectedElevationSample ? (
        <div
          ref={activePopupRef}
          role="region"
          tabIndex={-1}
          aria-label={`Geographical details for ${selectedDiscoveryFeature.displayName}`}
          className="absolute bottom-12 left-3 right-16 z-20 rounded-panel border border-teal-400/35 bg-slate-950/95 p-3.5 text-slate-100 shadow-xl backdrop-blur-md focus:outline-none sm:right-auto sm:w-[345px]"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-teal-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-teal-300">
                  {selectedDiscoveryFeature.categoryLabel}
                </span>
                {discoveryData?.isSimulated || selectedDiscoveryFeature.isSimulated ? (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                    Simulated OSM fixture
                  </span>
                ) : discoveryData?.isMixedVerification ? (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                    Real OSM · Test rail geometry
                  </span>
                ) : null}
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-200">
                  {formatDiscoveryRelationBadge(selectedDiscoveryFeature)}
                </span>
              </div>
              <h3 className="mt-1 truncate text-sm font-semibold text-white">
                {selectedDiscoveryFeature.displayName}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => dismissActivePopup(true)}
              aria-label="Close geographical feature details"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-accent sm:h-8 sm:w-8"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-2 space-y-1 border-y border-white/10 py-2 text-xs text-slate-300 tabular-nums">
            <p>
              {selectedDiscoveryFeature.routeAssociation.distanceFromRouteKm < 0.08 &&
              (selectedDiscoveryFeature.routeAssociation.isAlignmentVerified ||
                selectedDiscoveryFeature.routeAssociation.relation === "crosses-route")
                ? selectedDiscoveryFeature.routeAssociation.relation === "crosses-route"
                  ? "Crosses the mapped railway line"
                  : "Along the railway route"
                : `${selectedDiscoveryFeature.routeAssociation.distanceFromRouteKm.toFixed(1)} km from route`}
              {" · "}
              Distance along route{" "}
              {selectedDiscoveryFeature.routeAssociation.nearestChainageKm.toFixed(1)} km
            </p>
            <p>
              {selectedDiscoveryFeature.routeAssociation.nearestStationCode
                ? `Nearest station: ${selectedDiscoveryFeature.routeAssociation.nearestStationCode} (${selectedDiscoveryFeature.routeAssociation.nearestStationName})`
                : "No adjacent stop matched"}
              {selectedDiscoveryFeature.elevationMeters !== null
                ? ` · ${selectedDiscoveryFeature.elevationMeters} m elev`
                : ""}
            </p>
            <p className="text-[11px] text-slate-400">
              {selectedDiscoveryFeature.routeAssociation.districtName
                ? `District: ${selectedDiscoveryFeature.routeAssociation.districtName} · `
                : ""}
              Journey position:{" "}
              <span className="font-medium text-slate-200">
                {selectedDiscoveryFeature.journeyStatus === "unknown"
                  ? "Unknown (live status uncertain)"
                  : selectedDiscoveryFeature.journeyStatus.replace("-", " ")}
              </span>
            </p>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {selectedDiscoveryFeature.isSimulated ? (
              <span className="text-[11px] text-slate-400">
                Simulated corridor fixture — not live OpenStreetMap data
              </span>
            ) : (
              <OpenStreetMapAttribution dark compact />
            )}
            {!selectedDiscoveryFeature.isSimulated && selectedDiscoveryFeature.osmUrl ? (
              <a
                href={selectedDiscoveryFeature.osmUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-8 items-center gap-1 rounded border border-teal-400/30 bg-teal-500/15 px-2.5 text-[11px] font-medium text-teal-200 hover:bg-teal-500/25"
              >
                <span>OpenStreetMap</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            ) : (
              <span className="text-[11px] text-slate-400">
                Simulated fixture ID
              </span>
            )}
          </div>
        </div>
      ) : null}

      {/* Legend, MapTiler watermark & attribution guard */}

      {/* Minimal Legend & required MapTiler Free-plan logo (positioned bottom-left; clears compact mobile attribution on bottom-right) */}
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 flex max-w-[calc(100%-3.5rem)] flex-col items-start gap-1.5 sm:max-w-[calc(100%-19rem)]">
        {mapTilesEnabled && !isPortfolioBasemapActive && !isOfflineBasemapActive && !styleFailure ? (
          <a
            href="https://www.maptiler.com"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="MapTiler"
            className="pointer-events-auto inline-flex items-center rounded border border-white/10 bg-slate-950/75 px-1.5 py-0.5 backdrop-blur-sm transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {/* Required MapTiler Free-plan logo alongside TileJSON attribution */}
            <img
              src="https://api.maptiler.com/resources/logo.svg"
              alt="MapTiler"
              width={78}
              height={20}
              className="h-4 w-auto object-contain"
            />
          </a>
        ) : null}

        {!selectedStation &&
        !selectedElevationSample &&
        !(weatherLayerEnabled && (selectedWeatherItem || (!weatherData && !dismissedHints.weather))) &&
        !(exploreLayerEnabled && (selectedDiscoveryFeature || (!discoveryData && !dismissedHints.explore))) ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control border border-white/12 bg-slate-950/85 px-2.5 py-1.5 text-[11px] text-slate-300 backdrop-blur-sm">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-0.5 w-3.5 rounded-full bg-blue-500"
              aria-hidden="true"
            />
            <span>{mapData.hasSchematicFallback ? "Passed (schematic)" : "Covered"}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3.5 border-t-2 border-dashed border-slate-400"
              aria-hidden="true"
            />
            <span>Remaining</span>
          </span>
          {legendPositionKind ? (
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  legendPositionKind === "last-reported"
                    ? "bg-amber-500"
                    : legendPositionKind === "estimated"
                      ? "border border-dashed border-sky-300 bg-sky-700"
                      : legendPositionKind === "completed"
                        ? "bg-teal-500"
                        : "bg-blue-500"
                }`}
                aria-hidden="true"
              />
              <span>{legendTrainLabel}</span>
            </span>
          ) : null}
          {weatherLayerEnabled ? (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full border border-sky-300 bg-slate-900"
                aria-hidden="true"
              />
              <span>Weather</span>
            </span>
          ) : null}
          {exploreLayerEnabled ? (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full border border-teal-300 bg-teal-500"
                aria-hidden="true"
              />
              <span>Explore (OSM)</span>
            </span>
          ) : null}
        </div>
      ) : null}
      </div>
    </section>
  );
}
