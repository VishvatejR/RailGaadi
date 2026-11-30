"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BarChart2,
  Calendar,
  Check,
  Clock,
  CloudSun,
  Compass,
  Link2,
  ListOrdered,
  Map as MapIcon,
  Maximize2,
  RefreshCw,
} from "lucide-react";
import { RESTRICTED_DEFAULT_CAPABILITIES, type PublicFeatureCapabilities } from "@/lib/capabilities";
import { handleHorizontalTabKeyDown } from "@/lib/a11y/tabs";
import { buildFullscreenMapHref, buildShareableJourneyUrl } from "@/lib/map/camera";
import { formatIstDateLabel } from "@/lib/railradar/dates";
import type {
  DiscoveryFilterGroup,
  JourneyDiscoveryResponse,
} from "@/lib/discovery/types";
import type { SelectedElevationMapSample } from "@/lib/elevation/types";
import type { JourneyWeatherResponse } from "@/lib/weather/types";
import { getSavedTrainsStore } from "@/lib/storage/saved-trains";
import type {
  TrainJourneyResponse,
  TrainNotRunningDetails,
  TrainSearchErrorCode,
  TrainSearchErrorResponse,
} from "@/lib/railradar/types";
import { FavouriteTrainButton } from "@/components/saved/favourite-train-button";
import { JourneyDateSelector } from "./journey-date-selector";
import { JourneyMapLoader } from "./journey-map-loader";
import { JourneySummary } from "./journey-summary";

const LazyStationTimeline = dynamic(
  () => import("./station-timeline").then((mod) => mod.StationTimeline),
  {
    loading: () => (
      <div className="rounded-panel border border-line-subtle bg-surface p-6 text-xs text-ink-muted">
        Loading station timeline...
      </div>
    ),
  }
);

const LazyJourneyInsights = dynamic(
  () => import("./journey-insights").then((mod) => mod.JourneyInsights),
  {
    loading: () => (
      <div className="rounded-panel border border-line-subtle bg-surface p-6 text-xs text-ink-muted">
        Loading journey insights...
      </div>
    ),
  }
);

const LazyJourneyCompanionSection = dynamic(
  () =>
    import("./journey-companion-section").then(
      (mod) => mod.JourneyCompanionSection
    ),
  {
    loading: () => (
      <div className="rounded-panel border border-line-subtle bg-surface p-6 text-xs text-ink-muted">
        Loading Weather Companion...
      </div>
    ),
  }
);

const LazyJourneyExploreSection = dynamic(
  () =>
    import("./journey-explore-section").then((mod) => mod.JourneyExploreSection),
  {
    loading: () => (
      <div className="rounded-panel border border-line-subtle bg-surface p-6 text-xs text-ink-muted">
        Loading Explore Companion...
      </div>
    ),
  }
);

type JourneySectionId = "overview" | "timeline" | "insights" | "companion";
type CompanionSubTabId = "weather" | "explore";

const JOURNEY_SECTIONS: readonly {
  readonly id: JourneySectionId;
  readonly label: string;
}[] = [
  { id: "overview", label: "Overview" },
  { id: "timeline", label: "Timeline" },
  { id: "insights", label: "Insights" },
  { id: "companion", label: "Companion" },
];

function parseHashToSection(hash: string): {
  readonly section: JourneySectionId;
  readonly companionTab?: CompanionSubTabId;
} | null {
  const cleaned = hash.replace(/^#/, "").toLowerCase();
  if (cleaned === "explore") {
    return { section: "companion", companionTab: "explore" };
  }
  if (cleaned === "weather") {
    return { section: "companion", companionTab: "weather" };
  }
  if (
    cleaned === "overview" ||
    cleaned === "timeline" ||
    cleaned === "insights" ||
    cleaned === "companion"
  ) {
    return { section: cleaned };
  }
  return null;
}

export interface JourneyInitialError {
  readonly code: TrainSearchErrorCode;
  readonly message: string;
  readonly retryAfterSeconds?: number;
  readonly details?: TrainNotRunningDetails;
}

interface JourneyDashboardProps {
  readonly trainNumber: string;
  readonly departureDate: string;
  readonly istToday: string;
  readonly demoScenario?: string | null;
  readonly weatherScenario?: string | null;
  readonly discoverScenario?: string | null;
  readonly capabilities?: PublicFeatureCapabilities;
  readonly initialJourney: TrainJourneyResponse | null;
  readonly initialError: JourneyInitialError | null;
}

function isErrorPayload(payload: unknown): payload is TrainSearchErrorResponse {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  const obj = payload as Record<string, unknown>;
  if (typeof obj.error !== "object" || obj.error === null) {
    return false;
  }
  const err = obj.error as Record<string, unknown>;
  return typeof err.code === "string" && typeof err.message === "string";
}

function isQuotaOrCooldownError(code: TrainSearchErrorCode): boolean {
  return (
    code === "RATE_LIMITED" ||
    code === "BUDGET_EXCEEDED" ||
    code === "QUOTA_EXCEEDED"
  );
}

/**
 * Interactive journey dashboard orchestrating manual refresh, cooldown handling,
 * spacious dark railway map visualization, unambiguous date switching, and station timeline.
 */
export function JourneyDashboard({
  trainNumber,
  departureDate,
  istToday,
  demoScenario = null,
  weatherScenario = null,
  discoverScenario = null,
  capabilities = RESTRICTED_DEFAULT_CAPABILITIES,
  initialJourney,
  initialError,
}: JourneyDashboardProps) {
  const [journey, setJourney] = useState<TrainJourneyResponse | null>(initialJourney);
  const [fatalError, setFatalError] = useState<JourneyInitialError | null>(initialError);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshAnnouncement, setRefreshAnnouncement] = useState<string>("");
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);
  const [selectedStationKey, setSelectedStationKey] = useState<string | null>(null);
  const [selectedElevationSample, setSelectedElevationSample] =
    useState<SelectedElevationMapSample | null>(null);
  const [weatherData, setWeatherData] = useState<JourneyWeatherResponse | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [weatherCooldownSeconds, setWeatherCooldownSeconds] = useState(0);
  const [inspectingWeatherStation, setInspectingWeatherStation] = useState<string | null>(null);
  const [showWeatherLayer, setShowWeatherLayer] = useState(false);
  const [selectedWeatherLocationKey, setSelectedWeatherLocationKey] = useState<string | null>(null);
  const [discoveryData, setDiscoveryData] = useState<JourneyDiscoveryResponse | null>(null);
  const [discoveryLoading, setDiscoveryLoading] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discoveryCooldownSeconds, setDiscoveryCooldownSeconds] = useState(0);
  const [exploreFilterGroup, setExploreFilterGroup] = useState<DiscoveryFilterGroup>("all");
  const [showExploreLayer, setShowExploreLayer] = useState(false);
  const [selectedDiscoveryFeatureId, setSelectedDiscoveryFeatureId] = useState<string | null>(null);
  const [queuedSectionIndex, setQueuedSectionIndex] = useState<number | null>(null);
  const [companionSubTab, setCompanionSubTab] = useState<CompanionSubTabId>("weather");
  const [activeSection, setActiveSection] = useState<JourneySectionId>("overview");
  const [mountedSections, setMountedSections] = useState<ReadonlySet<JourneySectionId>>(
    () => new Set<JourneySectionId>(["overview"])
  );

  const abortRef = useRef<AbortController | null>(null);
  const discoveryAbortRef = useRef<AbortController | null>(null);
  const discoveryRequestSeqRef = useRef(0);
  const discoveryCacheBySectionRef = useRef<Map<string, JourneyDiscoveryResponse>>(new Map());
  const discoveryGeometryModRef = useRef<typeof import("@/lib/discovery/geometry") | null>(null);
  const [discoveryGeoMod, setDiscoveryGeoMod] = useState<
    typeof import("@/lib/discovery/geometry") | null
  >(null);
  const latestJourneyRef = useRef<TrainJourneyResponse | null>(journey);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const companionTabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    latestJourneyRef.current = journey;
  }, [journey]);

  async function ensureDiscoveryGeometryModule() {
    if (!discoveryGeometryModRef.current) {
      const mod = await import("@/lib/discovery/geometry");
      discoveryGeometryModRef.current = mod;
      setDiscoveryGeoMod(() => mod);
    }
    return discoveryGeometryModRef.current;
  }

  const effectiveDiscoveryData = useMemo(() => {
    if (!discoveryData || !journey) {
      return null;
    }
    return discoveryGeoMod
      ? discoveryGeoMod.reapplyDiscoveryTelemetryToResponse(discoveryData, journey)
      : discoveryData;
  }, [discoveryData, journey, discoveryGeoMod]);

  function getJourneyDiscoveryCacheKey(
    targetJourney: TrainJourneyResponse,
    sectionIdx: number,
    geoMod?: typeof import("@/lib/discovery/geometry") | null
  ): string {
    const resolvedMod = geoMod ?? discoveryGeometryModRef.current;
    const geom = resolvedMod
      ? resolvedMod.resolveValidatedTrackGeometryForDiscovery(targetJourney, {
          allowDemo: true,
        })
      : null;
    const fp = geom && resolvedMod ? resolvedMod.computeDiscoveryGeometryFingerprint(geom) : "none";
    const modeTag = targetJourney.isDemo ? "demo" : "live";
    return `${modeTag}::${targetJourney.trainNumber}::${targetJourney.departureDate}::${fp}::${sectionIdx}`;
  }

  useEffect(() => {
    const syncFromUrl = () => {
      const fromHash = parseHashToSection(window.location.hash);
      if (fromHash) {
        setActiveSection(fromHash.section);
        setMountedSections((prev) =>
          prev.has(fromHash.section) ? prev : new Set([...prev, fromHash.section])
        );
        if (fromHash.companionTab) {
          setCompanionSubTab(fromHash.companionTab);
        }
        return;
      }
      const sp = new URLSearchParams(window.location.search);
      const secParam = sp.get("section")?.toLowerCase();
      if (
        secParam === "overview" ||
        secParam === "timeline" ||
        secParam === "insights" ||
        secParam === "companion"
      ) {
        setActiveSection(secParam);
        setMountedSections((prev) =>
          prev.has(secParam) ? prev : new Set([...prev, secParam])
        );
      }
      const subParam = sp.get("companionTab")?.toLowerCase();
      if (subParam === "weather" || subParam === "explore") {
        setCompanionSubTab(subParam);
      }
    };
    syncFromUrl();
    window.addEventListener("hashchange", syncFromUrl);
    return () => window.removeEventListener("hashchange", syncFromUrl);
  }, []);

  function handleSelectSection(nextSection: JourneySectionId) {
    setActiveSection(nextSection);
    setMountedSections((prev) =>
      prev.has(nextSection) ? prev : new Set([...prev, nextSection])
    );
    if (typeof window !== "undefined") {
      try {
        const nextUrl = `${window.location.pathname}${window.location.search}#${nextSection}`;
        window.history.replaceState(null, "", nextUrl);
      } catch {
        // Ignore history restrictions in constrained environments.
      }
    }
  }

  function handleTabKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) {
    handleHorizontalTabKeyDown({
      event,
      index,
      items: JOURNEY_SECTIONS,
      tabRefs,
      onSelect: handleSelectSection,
    });
  }

  useEffect(() => {
    if (cooldownSeconds <= 0) {
      return;
    }
    const timer = setInterval(() => {
      setCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSeconds]);

  useEffect(() => {
    if (!copiedLink) {
      return;
    }
    const timer = setTimeout(() => setCopiedLink(false), 2000);
    return () => clearTimeout(timer);
  }, [copiedLink]);

  useEffect(() => {
    if (weatherCooldownSeconds <= 0) {
      return;
    }
    const timer = setInterval(() => {
      setWeatherCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [weatherCooldownSeconds]);

  useEffect(() => {
    if (discoveryCooldownSeconds <= 0) {
      return;
    }
    const timer = setInterval(() => {
      setDiscoveryCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [discoveryCooldownSeconds]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      discoveryAbortRef.current?.abort();
    };
  }, []);

  async function handleSelectExploreSectionIndex(nextIdx: number) {
    setSelectedDiscoveryFeatureId(null);
    if (journey) {
      const geoMod = await ensureDiscoveryGeometryModule();
      const cacheKey = getJourneyDiscoveryCacheKey(journey, nextIdx, geoMod);
      const cached = discoveryCacheBySectionRef.current.get(cacheKey);
      if (cached && !discoveryLoading) {
        const recomputed = geoMod.reapplyDiscoveryTelemetryToResponse(cached, journey);
        if (recomputed) {
          discoveryCacheBySectionRef.current.set(cacheKey, recomputed);
          setDiscoveryData(recomputed);
          setQueuedSectionIndex(null);
          setDiscoveryError(null);
          return;
        }
        discoveryCacheBySectionRef.current.delete(cacheKey);
      }
    }
    // Never auto-fetch when user changes section selector; require explicit action.
    setQueuedSectionIndex(nextIdx);
  }

  const isAuthorizedDemo = Boolean(journey?.isDemo && capabilities.demo.enabled);
  const canRefreshLive = Boolean(
    journey && !journey.isDemo && capabilities.liveTracking.enabled
  );
  const canUseElevation = isAuthorizedDemo || capabilities.elevation.enabled;
  const canUseWeather = isAuthorizedDemo || capabilities.weather.enabled;
  const canUseDiscovery = isAuthorizedDemo || capabilities.discovery.enabled;

  async function fetchDiscoveryInternal(options?: {
    readonly forceRefresh?: boolean;
    readonly sectionIndex?: number;
  }) {
    if (!journey || !canUseDiscovery) {
      return;
    }
    if (journey.isDemo && options?.forceRefresh && discoveryData) {
      // Static simulated fixtures must never impose real-provider refresh cooldowns (`BUG-11`).
      const geoMod = await ensureDiscoveryGeometryModule();
      const recomputed = geoMod.reapplyDiscoveryTelemetryToResponse(discoveryData, journey);
      if (recomputed) {
        setDiscoveryData(recomputed);
      }
      setDiscoveryCooldownSeconds(0);
      return;
    }
    if (options?.forceRefresh && discoveryCooldownSeconds > 0) {
      return;
    }

    const targetSectionIdx =
      options?.sectionIndex ??
      queuedSectionIndex ??
      discoveryData?.coverage.activeSectionIndex;

    const geoMod = await ensureDiscoveryGeometryModule();

    if (!options?.forceRefresh && targetSectionIdx !== undefined) {
      const cacheKey = getJourneyDiscoveryCacheKey(journey, targetSectionIdx, geoMod);
      const locallyCached = discoveryCacheBySectionRef.current.get(cacheKey);
      if (locallyCached) {
        const recomputed = geoMod.reapplyDiscoveryTelemetryToResponse(locallyCached, journey);
        if (recomputed) {
          discoveryCacheBySectionRef.current.set(cacheKey, recomputed);
          setDiscoveryData(recomputed);
          setQueuedSectionIndex(null);
          setSelectedDiscoveryFeatureId(null);
          setDiscoveryError(null);
          return;
        }
        discoveryCacheBySectionRef.current.delete(cacheKey);
      }
    }

    discoveryAbortRef.current?.abort();
    const controller = new AbortController();
    discoveryAbortRef.current = controller;
    const reqId = ++discoveryRequestSeqRef.current;
    const expectedIdentity = `${journey.trainNumber}::${journey.departureDate}::${Boolean(journey.isDemo)}`;

    setDiscoveryLoading(true);
    setDiscoveryError(null);
    setSelectedDiscoveryFeatureId(null);

    try {
      const sp = new URLSearchParams({ date: journey.departureDate });
      if (demoScenario) {
        sp.set("demo", demoScenario);
      }
      if (discoverScenario) {
        sp.set("discover", discoverScenario);
      }
      if (options?.forceRefresh && !journey.isDemo) {
        sp.set("refresh", "1");
      }
      if (targetSectionIdx !== undefined) {
        sp.set("section", String(targetSectionIdx));
      }

      const res = await fetch(
        `/api/trains/${encodeURIComponent(journey.trainNumber)}/discovery?${sp.toString()}`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        }
      );

      let payload: unknown = null;
      try {
        payload = await res.json();
      } catch {
        payload = null;
      }

      const activeJourney = latestJourneyRef.current;
      const activeIdentity = activeJourney
        ? `${activeJourney.trainNumber}::${activeJourney.departureDate}::${Boolean(activeJourney.isDemo)}`
        : "";
      if (reqId !== discoveryRequestSeqRef.current || activeIdentity !== expectedIdentity || !activeJourney) {
        return;
      }

      if (!res.ok) {
        if (isErrorPayload(payload)) {
          if (payload.error.retryAfterSeconds && !activeJourney.isDemo) {
            setDiscoveryCooldownSeconds(payload.error.retryAfterSeconds);
          }
          setDiscoveryError(payload.error.message);
        } else {
          setDiscoveryError("Unable to load OpenStreetMap discovery right now.");
        }
        return;
      }

      const resolvedRaw = payload as JourneyDiscoveryResponse;
      const resolved =
        geoMod.reapplyDiscoveryTelemetryToResponse(resolvedRaw, activeJourney) ?? resolvedRaw;
      const resolvedKey = getJourneyDiscoveryCacheKey(
        activeJourney,
        resolved.coverage.activeSectionIndex,
        geoMod
      );
      discoveryCacheBySectionRef.current.set(resolvedKey, resolved);
      setDiscoveryData(resolved);
      setQueuedSectionIndex(null);
      setDiscoveryError(null);
      if (options?.forceRefresh && !resolved.isSimulated && !activeJourney.isDemo) {
        setDiscoveryCooldownSeconds(60);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
      if (reqId === discoveryRequestSeqRef.current) {
        setDiscoveryError("Network request failed while loading OpenStreetMap discovery.");
      }
    } finally {
      if (reqId === discoveryRequestSeqRef.current) {
        setDiscoveryLoading(false);
      }
    }
  }

  async function fetchWeatherInternal(options?: {
    readonly forceRefresh?: boolean;
    readonly stationCode?: string;
    readonly sequence?: number;
  }) {
    if (!journey || weatherLoading || !canUseWeather) {
      return;
    }
    if (options?.forceRefresh && weatherCooldownSeconds > 0) {
      return;
    }

    if (options?.stationCode) {
      setInspectingWeatherStation(options.stationCode);
    } else {
      setWeatherLoading(true);
    }
    setWeatherError(null);

    try {
      const sp = new URLSearchParams({ date: journey.departureDate });
      if (demoScenario) {
        sp.set("demo", demoScenario);
      }
      if (weatherScenario) {
        sp.set("weather", weatherScenario);
      }
      if (options?.forceRefresh) {
        sp.set("refresh", "1");
      }
      if (options?.stationCode) {
        sp.set("station", options.stationCode);
      }
      if (options?.sequence !== undefined) {
        sp.set("sequence", String(options.sequence));
      }

      const res = await fetch(
        `/api/trains/${encodeURIComponent(journey.trainNumber)}/weather?${sp.toString()}`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
        }
      );

      let payload: unknown = null;
      try {
        payload = await res.json();
      } catch {
        payload = null;
      }

      if (!res.ok) {
        if (isErrorPayload(payload)) {
          if (payload.error.retryAfterSeconds) {
            setWeatherCooldownSeconds(payload.error.retryAfterSeconds);
          }
          setWeatherError(payload.error.message);
        } else {
          setWeatherError("Unable to load weather information right now.");
        }
        return;
      }

      const parsedWeather = payload as JourneyWeatherResponse;
      setWeatherData(parsedWeather);
      setWeatherError(null);
      if (options?.forceRefresh) {
        setWeatherCooldownSeconds(60);
      }
    } catch {
      setWeatherError("Network request failed while loading OpenWeather data.");
    } finally {
      setWeatherLoading(false);
      setInspectingWeatherStation(null);
    }
  }

  const storageScope =
    journey?.isDemo || Boolean(demoScenario) ? "demo" : "default";

  useEffect(() => {
    if (!journey) {
      return;
    }
    // Record train history only once journey data actually loads; demo scenarios
    // stay strictly isolated inside demo storage keys.
    getSavedTrainsStore(storageScope).recordRecent({
      number: journey.trainNumber,
      name: journey.trainName,
      originCode: journey.origin.code,
      originName: journey.origin.name,
      destinationCode: journey.destination.code,
      destinationName: journey.destination.name,
      runDays: journey.runDays,
      departureDate: journey.departureDate,
    });
  }, [journey, storageScope]);

  async function handleCopyShareUrl() {
    try {
      await navigator.clipboard.writeText(buildShareableJourneyUrl(window.location.href));
      setCopiedLink(true);
    } catch {
      setCopiedLink(false);
    }
  }

  async function handleManualRefresh() {
    if (isRefreshing || cooldownSeconds > 0 || !canRefreshLive) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRefreshing(true);
    setRefreshError(null);

    try {
      const searchParams = new URLSearchParams({
        date: departureDate,
        refresh: "1",
      });
      const response = await fetch(
        `/api/trains/${encodeURIComponent(trainNumber)}/live?${searchParams.toString()}`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        }
      );

      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!response.ok) {
        if (isErrorPayload(payload)) {
          if (payload.error.retryAfterSeconds) {
            setCooldownSeconds(payload.error.retryAfterSeconds);
          }

          if (journey) {
            setRefreshError(payload.error.message);
          } else {
            setFatalError({
              code: payload.error.code,
              message: payload.error.message,
              retryAfterSeconds: payload.error.retryAfterSeconds,
              details: payload.error.details,
            });
          }
          return;
        }

        if (journey) {
          setRefreshError("Unable to refresh live status right now.");
        } else {
          setFatalError({
            code: "UPSTREAM_ERROR",
            message: "Unable to load live journey status right now.",
          });
        }
        return;
      }

      const nextJourney = payload as TrainJourneyResponse;
      setJourney(nextJourney);
      setDiscoveryData((prev) => {
        if (!prev) {
          return null;
        }
        const geoMod = discoveryGeometryModRef.current;
        return geoMod
          ? geoMod.reapplyDiscoveryTelemetryToResponse(prev, nextJourney)
          : prev;
      });
      setFatalError(null);
      setRefreshError(null);
      setRefreshAnnouncement(`Live status updated for train ${nextJourney.trainNumber}.`);
      setCooldownSeconds(
        Math.ceil((nextJourney.polling?.manualRefreshCooldownMs ?? 30_000) / 1000)
      );
    } catch (caughtError) {
      if (caughtError instanceof Error && caughtError.name === "AbortError") {
        return;
      }
      if (journey) {
        setRefreshError("Network connection failed while refreshing.");
      } else {
        setFatalError({
          code: "UPSTREAM_ERROR",
          message: "Network connection failed while loading journey status.",
        });
      }
    } finally {
      setIsRefreshing(false);
    }
  }

  if (journey) {
    const haltCount = journey.stops.filter((stop) => stop.isHalt).length;
    const fullscreenHref = buildFullscreenMapHref(
      journey.trainNumber,
      journey.departureDate,
      { demoScenario }
    );
    const delayCompact =
      journey.status === "cancelled"
        ? "Cancelled"
        : journey.delayMinutes === null
          ? "Arrival delay unavailable"
          : journey.delayMinutes === 0
            ? journey.status === "completed" &&
              journey.destinationStop?.provenance === "observed"
              ? "Final: On time"
              : "On time"
            : journey.delayMinutes < 0
              ? `${Math.abs(journey.delayMinutes)}m early`
              : `+${journey.delayMinutes}m late`;

    return (
      <div className="space-y-4">
        {/* Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-line-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-line hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to search</span>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden text-xs text-ink-muted sm:inline">
              {journey.polling.enabled ? "Auto-refresh on" : "Manual refresh"}
            </span>

            <FavouriteTrainButton
              train={{
                number: journey.trainNumber,
                name: journey.trainName,
                originCode: journey.origin.code,
                originName: journey.origin.name,
                destinationCode: journey.destination.code,
                destinationName: journey.destination.name,
                runDays: journey.runDays,
              }}
              scope={storageScope}
              variant="pill"
              inlineFeedback
            />

            <button
              type="button"
              onClick={handleCopyShareUrl}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-line-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-line hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-success-text" aria-hidden="true" />
                  <span className="text-success-text">Copied</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                  <span>Share</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={
                Boolean(journey.isDemo) ||
                !capabilities.liveTracking.enabled ||
                isRefreshing ||
                cooldownSeconds > 0
              }
              title={
                journey.isDemo
                  ? "Manual upstream refresh disabled in demo fixture view"
                  : !capabilities.liveTracking.enabled
                    ? capabilities.liveTracking.message
                    : "Refresh live journey status"
              }
              className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors duration-150 hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-ink-muted ${
                  isRefreshing ? "animate-spin motion-reduce:animate-none" : ""
                }`}
                aria-hidden="true"
              />
              <span>
                {journey.isDemo
                  ? capabilities.mode === "portfolio"
                    ? "Portfolio fixture"
                    : "Demo fixture"
                  : !capabilities.liveTracking.enabled
                    ? "Live disabled"
                    : isRefreshing
                      ? "Refreshing..."
                      : cooldownSeconds > 0
                        ? `Wait ${cooldownSeconds}s`
                        : "Refresh"}
              </span>
            </button>
          </div>
        </div>

        {/* Accessible Journey Section Tabs (Overview | Timeline | Insights | Companion) */}
        <div className="flex flex-col gap-3 border-b border-line-subtle pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            role="tablist"
            aria-label="Journey dashboard sections"
            className="grid w-full grid-cols-2 gap-1 rounded-control border border-line-subtle bg-subtle p-1 sm:inline-flex sm:w-auto sm:gap-0"
          >
            {JOURNEY_SECTIONS.map((tab, index) => {
              const isSelected = activeSection === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(node) => {
                    tabRefs.current[index] = node;
                  }}
                  id={`journey-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  aria-controls={`journey-panel-${tab.id}`}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => handleSelectSection(tab.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                  className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9 sm:flex-initial sm:px-3.5 sm:text-[13px] ${
                    isSelected
                      ? "bg-surface text-ink shadow-control"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  {tab.id === "overview" ? (
                    <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : tab.id === "timeline" ? (
                    <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : tab.id === "insights" ? (
                    <BarChart2 className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <CloudSun className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{tab.label}</span>
                  {tab.id === "timeline" && haltCount > 0 ? (
                    <span className="rounded-pill bg-muted px-1.5 py-0.5 text-[10px] text-ink-muted tabular-nums">
                      {haltCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {activeSection !== "overview" ? (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => handleSelectSection("overview")}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-control border border-line-subtle bg-surface px-2.5 py-1 font-medium text-ink-secondary transition-colors hover:border-line hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <MapIcon className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>View map on Overview</span>
              </button>
              <Link
                href={fullscreenHref}
                prefetch={false}
                className="inline-flex min-h-8 items-center gap-1 rounded-control border border-line-subtle bg-surface px-2.5 py-1 font-medium text-ink-secondary transition-colors hover:border-line hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
                <span>Fullscreen</span>
              </Link>
            </div>
          ) : null}
        </div>

        {/* Persistent Compact Identity & Tracking Strip when exploring Timeline or Insights */}
        {activeSection !== "overview" ? (
          <div className="flex flex-col gap-2 rounded-panel border border-line-subtle bg-subtle px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="rounded-control border border-line-subtle bg-surface px-2 py-0.5 font-mono font-semibold text-ink tabular-nums">
                {journey.trainNumber}
              </span>
              <span className="truncate font-semibold text-ink">
                {journey.trainName}
              </span>
              <span className="text-ink-muted tabular-nums">
                {journey.origin.code} &rarr; {journey.destination.code}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-ink-secondary tabular-nums">
              <span className="font-medium text-ink">{delayCompact}</span>
              {journey.progress.completionPercent !== null ? (
                <span>&middot; {journey.progress.completionPercent}% covered</span>
              ) : null}
              {journey.nextHalt ? (
                <span className="text-ink-muted">
                  &middot; Next {journey.nextHalt.stationCode}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Screen-reader live refresh announcement */}
        <p className="sr-only" aria-live="polite">
          {refreshAnnouncement}
        </p>

        {/* Explicit Demo / Portfolio Notice */}
        {journey.isDemo ? (
          <div className="flex items-start gap-2.5 rounded-panel border border-warning-border bg-warning-bg px-4 py-2.5 text-xs text-warning-text">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>
              <span className="font-semibold">
                {capabilities.mode === "portfolio" ? "Portfolio sample:" : "Demo fixture:"}
              </span>{" "}
              {capabilities.mode === "portfolio"
                ? "Displaying a curated synthetic railway journey with local simplified corridor geometry. External provider APIs are offline and bookmarks use isolated local browser storage."
                : "Displaying a local simulated scenario with static corridor geometry for verification, not live RailRadar updates. Bookmarking and history remain isolated from your Saved trains."}
            </p>
          </div>
        ) : null}

        {refreshError ? (
          <div
            role="alert"
            className="rounded-panel border border-warning-border bg-warning-bg px-4 py-2.5 text-xs text-warning-text"
          >
            {refreshError}
          </div>
        ) : null}

        {/* Panel 1: Overview (stays mounted across section switches so MapLibre camera & state never reset) */}
        <div
          id="journey-panel-overview"
          role="tabpanel"
          aria-labelledby="journey-tab-overview"
          hidden={activeSection !== "overview"}
          className={activeSection === "overview" ? "space-y-4" : "hidden"}
        >
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(360px,420px)_minmax(0,1fr)] lg:items-start">
            <div className="lg:col-start-1 lg:row-start-1">
              <JourneySummary journey={journey} />
            </div>

            <div className="lg:col-start-2 lg:row-start-1 lg:row-span-2">
              <JourneyMapLoader
                journey={journey}
                demoScenario={demoScenario}
                variant="dashboard"
                mapTilesEnabled={capabilities.mapTiles.enabled}
                mapTilesDisabledReason={capabilities.mapTiles.message}
                portfolioMapMode={capabilities.mode === "portfolio"}
                weatherFeatureEnabled={canUseWeather}
                exploreFeatureEnabled={canUseDiscovery}
                selectedStationKey={selectedStationKey}
                onSelectStation={setSelectedStationKey}
                selectedElevationSample={selectedElevationSample}
                onClearElevationSample={() => setSelectedElevationSample(null)}
                weatherData={weatherData}
                weatherLoading={weatherLoading}
                showWeatherLayer={showWeatherLayer}
                onToggleWeatherLayer={() => setShowWeatherLayer((prev) => !prev)}
                selectedWeatherLocationKey={selectedWeatherLocationKey}
                onSelectWeatherLocation={setSelectedWeatherLocationKey}
                discoveryData={effectiveDiscoveryData}
                discoveryLoading={discoveryLoading}
                showExploreLayer={showExploreLayer}
                onToggleExploreLayer={() => setShowExploreLayer((prev) => !prev)}
                selectedDiscoveryFeatureId={selectedDiscoveryFeatureId}
                onSelectDiscoveryFeature={setSelectedDiscoveryFeatureId}
                exploreFilterGroup={exploreFilterGroup}
                onOpenCompanion={(subTab) => {
                  if (subTab) {
                    setCompanionSubTab(subTab);
                  }
                  handleSelectSection("companion");
                }}
              />
            </div>

            <div className="rounded-panel border border-line-subtle bg-surface p-4 shadow-control lg:col-start-1 lg:row-start-2">
              <JourneyDateSelector
                trainNumber={journey.trainNumber}
                selectedDate={journey.departureDate}
                istToday={istToday}
                runDays={journey.runDays}
                compact
              />
            </div>
          </div>
        </div>

        {/* Panel 2: Station Timeline (lazily code-split & stays mounted once opened) */}
        <div
          id="journey-panel-timeline"
          role="tabpanel"
          aria-labelledby="journey-tab-timeline"
          hidden={activeSection !== "timeline"}
          className={activeSection === "timeline" ? "block" : "hidden"}
        >
          {mountedSections.has("timeline") ? (
            <LazyStationTimeline
              stops={journey.stops}
              departureDate={journey.departureDate}
              isStale={journey.isStale}
              selectedStationKey={selectedStationKey}
              onSelectStation={setSelectedStationKey}
            />
          ) : null}
        </div>

        {/* Panel 3: Journey Insights & Analytics (lazily code-split & stays mounted once opened) */}
        <div
          id="journey-panel-insights"
          role="tabpanel"
          aria-labelledby="journey-tab-insights"
          hidden={activeSection !== "insights"}
          className={activeSection === "insights" ? "block" : "hidden"}
        >
          {mountedSections.has("insights") ? (
            <LazyJourneyInsights
              journey={journey}
              demoScenario={demoScenario}
              elevationEnabled={canUseElevation}
              elevationDisabledReason={capabilities.elevation.message}
              selectedElevationSample={selectedElevationSample}
              onInspectElevationOnMap={(sample) => {
                setSelectedElevationSample(sample);
                setSelectedStationKey(null);
                setSelectedWeatherLocationKey(null);
                handleSelectSection("overview");
              }}
            />
          ) : null}
        </div>

        {/* Panel 4: Companion Hub (Weather + Explore Geographical Discovery) */}
        <div
          id="journey-panel-companion"
          role="tabpanel"
          aria-labelledby="journey-tab-companion"
          hidden={activeSection !== "companion"}
          className={activeSection === "companion" ? "space-y-4" : "hidden"}
        >
          <div className="flex flex-col gap-3 rounded-panel border border-line-subtle bg-subtle px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-muted">
                Smart Travel Companion
              </h2>
              <p className="text-xs text-ink-secondary">
                {isAuthorizedDemo
                  ? "Simulated corridor weather & route waypoints (synthetic portfolio fixtures — not live external API data)."
                  : "Forecast intelligence via OpenWeather and corridor geography via OpenStreetMap."}
              </p>
            </div>
            <div
              role="tablist"
              aria-label="Companion modules"
              className="grid w-full grid-cols-2 gap-1 rounded-control border border-line-subtle bg-muted p-1 sm:inline-flex sm:w-auto"
            >
              {(
                [
                  { id: "weather" as const, label: "Weather" },
                  { id: "explore" as const, label: "Explore" },
                ] as const
              ).map((subTab, subIndex, subList) => {
                const isSubSelected = companionSubTab === subTab.id;
                return (
                  <button
                    key={subTab.id}
                    ref={(node) => {
                      companionTabRefs.current[subIndex] = node;
                    }}
                    id={`companion-tab-${subTab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isSubSelected}
                    aria-controls={`companion-panel-${subTab.id}`}
                    tabIndex={isSubSelected ? 0 : -1}
                    onClick={() => setCompanionSubTab(subTab.id)}
                    onKeyDown={(event) =>
                      handleHorizontalTabKeyDown({
                        event,
                        index: subIndex,
                        items: subList,
                        tabRefs: companionTabRefs,
                        onSelect: setCompanionSubTab,
                      })
                    }
                    className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-[6px] px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-8 ${
                      isSubSelected
                        ? "bg-surface text-ink shadow-control"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    {subTab.id === "weather" ? (
                      <CloudSun className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{subTab.label}</span>
                    {subTab.id === "explore" && effectiveDiscoveryData ? (
                      <span className="rounded-pill bg-subtle px-1.5 py-0.5 text-[10px] text-ink-muted tabular-nums">
                        {effectiveDiscoveryData.categoryCounts.all}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            id="companion-panel-weather"
            role="tabpanel"
            aria-labelledby="companion-tab-weather"
            hidden={companionSubTab !== "weather"}
            className={companionSubTab === "weather" ? "block" : "hidden"}
          >
            {mountedSections.has("companion") ? (
              <LazyJourneyCompanionSection
                journey={journey}
                weather={weatherData}
                featureEnabled={canUseWeather}
                disabledReason={capabilities.weather.message}
                isLoading={weatherLoading}
                errorMessage={weatherError}
                cooldownSeconds={weatherCooldownSeconds}
                inspectingStationCode={inspectingWeatherStation}
                onLoadWeather={(force) => fetchWeatherInternal({ forceRefresh: force })}
                onInspectExtraStation={({ stationCode, sequence }) =>
                  fetchWeatherInternal({ stationCode, sequence })
                }
                onInspectWeatherOnMap={(locationKey) => {
                  setShowWeatherLayer(true);
                  setSelectedWeatherLocationKey(locationKey);
                  setSelectedDiscoveryFeatureId(null);
                  setSelectedStationKey(null);
                  setSelectedElevationSample(null);
                  handleSelectSection("overview");
                }}
              />
            ) : null}
          </div>

          <div
            id="companion-panel-explore"
            role="tabpanel"
            aria-labelledby="companion-tab-explore"
            hidden={companionSubTab !== "explore"}
            className={companionSubTab === "explore" ? "block" : "hidden"}
          >
            {mountedSections.has("companion") &&
            (companionSubTab === "explore" || Boolean(effectiveDiscoveryData)) ? (
              <LazyJourneyExploreSection
                journey={journey}
                discovery={effectiveDiscoveryData}
                featureEnabled={canUseDiscovery}
                disabledReason={capabilities.discovery.message}
                queuedSectionIndex={queuedSectionIndex}
                isLoading={discoveryLoading}
                errorMessage={discoveryError}
                cooldownSeconds={discoveryCooldownSeconds}
                activeFilterGroup={exploreFilterGroup}
                onChangeFilterGroup={setExploreFilterGroup}
                onSelectSectionIndex={handleSelectExploreSectionIndex}
                onLoadDiscovery={fetchDiscoveryInternal}
                onInspectFeatureOnMap={(featureId) => {
                  setShowExploreLayer(true);
                  setSelectedDiscoveryFeatureId(featureId);
                  setSelectedWeatherLocationKey(null);
                  setSelectedStationKey(null);
                  setSelectedElevationSample(null);
                  handleSelectSection("overview");
                }}
              />
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  // Error / Unavailable / Train-Not-Running state
  const err = fatalError ?? {
    code: "UPSTREAM_ERROR" as const,
    message: "Unable to load journey information.",
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <Link
          href="/"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-line-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-line hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to search</span>
        </Link>
      </div>

      <section
        role="alert"
        className="rounded-panel border border-line-subtle bg-surface p-5 shadow-control sm:p-6"
      >
        <div className="flex items-start gap-3">
          <div
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control border ${
              isQuotaOrCooldownError(err.code)
                ? "border-info-border bg-info-bg text-info-text"
                : "border-line-subtle bg-subtle text-ink-secondary"
            }`}
          >
            {isQuotaOrCooldownError(err.code) ? (
              <Clock className="h-4 w-4" aria-hidden="true" />
            ) : err.code === "TRAIN_NOT_RUNNING" ? (
              <Calendar className="h-4 w-4" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-control border border-line-subtle bg-subtle px-2 py-0.5 font-mono text-xs font-semibold text-ink tabular-nums">
                {trainNumber}
              </span>
              <span className="text-xs text-ink-muted tabular-nums">
                Requested origin departure: {departureDate} (IST)
              </span>
            </div>

            <h1 className="mt-2 text-lg font-semibold text-ink">
              {err.code === "DEMO_DISABLED"
                ? "Demo verification disabled"
                : err.code === "FEATURE_DISABLED"
                  ? "Live journey tracking unavailable"
                  : err.code === "TRAIN_NOT_RUNNING"
                    ? "Train does not start on this date"
                    : err.code === "TRAIN_NOT_FOUND"
                      ? "Train not found"
                      : err.code === "INVALID_DATE" || err.code === "INVALID_TRAIN_NUMBER"
                        ? "Invalid journey link"
                        : isQuotaOrCooldownError(err.code)
                          ? "Live requests temporarily limited"
                          : "Journey data unavailable"}
            </h1>

            <p className="mt-1 text-sm leading-relaxed text-ink-secondary">
              {err.message}
            </p>

            {err.code === "TRAIN_NOT_RUNNING" &&
            err.details &&
            err.details.candidates.length > 0 ? (
              <div className="mt-4 rounded-control border border-line-subtle bg-subtle p-4">
                <p className="text-xs font-semibold text-ink">
                  Available origin departure runs (IST):
                </p>
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {err.details.candidates.map((candidate) => (
                    <Link
                      key={candidate.journeyDate}
                      href={`/journey/${encodeURIComponent(trainNumber)}/${candidate.journeyDate}`}
                      prefetch={false}
                      className="flex items-center justify-between gap-2 rounded-control border border-line bg-surface px-3 py-2.5 text-xs transition-colors duration-150 hover:border-accent hover:bg-accent-subtle/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-ink tabular-nums">
                          {formatIstDateLabel(candidate.journeyDate, true) ??
                            candidate.journeyDate}
                        </p>
                        <p className="text-[11px] text-ink-muted">
                          {candidate.phase ? `Phase: ${candidate.phase}` : "Scheduled run"}
                          {candidate.delayMinutes !== null && candidate.delayMinutes > 0
                            ? ` · +${candidate.delayMinutes}m`
                            : ""}
                        </p>
                      </div>
                      <span className="font-medium text-accent">Open &rarr;</span>
                    </Link>
                  ))}
                </div>
              </div>
            ) : null}

            {err.code !== "INVALID_TRAIN_NUMBER" &&
            err.code !== "TRAIN_NOT_FOUND" &&
            err.code !== "DEMO_DISABLED" &&
            err.code !== "FEATURE_DISABLED" ? (
              <div className="mt-4 border-t border-line-subtle pt-4">
                <JourneyDateSelector
                  trainNumber={trainNumber}
                  selectedDate={departureDate}
                  istToday={istToday}
                  runDays={err.details?.runDays}
                />
              </div>
            ) : null}

            {!isQuotaOrCooldownError(err.code) &&
            err.code !== "INVALID_DATE" &&
            err.code !== "INVALID_TRAIN_NUMBER" &&
            err.code !== "TRAIN_NOT_FOUND" &&
            err.code !== "TRAIN_NOT_RUNNING" &&
            err.code !== "DEMO_DISABLED" &&
            err.code !== "FEATURE_DISABLED" &&
            capabilities.liveTracking.enabled ? (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={handleManualRefresh}
                  disabled={isRefreshing || cooldownSeconds > 0}
                  className="inline-flex min-h-9 items-center rounded-control bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {isRefreshing ? "Retrying..." : "Try again"}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
