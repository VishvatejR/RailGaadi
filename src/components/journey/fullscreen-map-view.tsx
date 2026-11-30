"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  CloudSun,
  Compass,
  Link2,
  MapPin,
  RefreshCw,
} from "lucide-react";
import {
  RESTRICTED_DEFAULT_CAPABILITIES,
  type PublicFeatureCapabilities,
} from "@/lib/capabilities";
import { buildDashboardJourneyHref, buildShareableJourneyUrl } from "@/lib/map/camera";
import {
  formatFreshnessLabel,
  formatIstTime,
  formatIstTimestampFull,
  formatRelativeAge,
} from "@/lib/railradar/dates";
import {
  classifyTrainPositionProvenance,
  formatPositionProvenanceLabel,
  getTelemetrySourceLabel,
} from "@/lib/railradar/provenance";
import { getSavedTrainsStore } from "@/lib/storage/saved-trains";
import type {
  JourneyRunStatus,
  TrainJourneyResponse,
  TrainSearchErrorResponse,
} from "@/lib/railradar/types";
import { FavouriteTrainButton } from "@/components/saved/favourite-train-button";
import type { JourneyInitialError } from "./journey-dashboard";
import { JourneyMapLoader } from "./journey-map-loader";

interface FullscreenMapViewProps {
  readonly trainNumber: string;
  readonly departureDate: string;
  readonly demoScenario: string | null;
  readonly capabilities?: PublicFeatureCapabilities;
  readonly initialJourney: TrainJourneyResponse | null;
  readonly initialError: JourneyInitialError | null;
  readonly initialUrlCamera: {
    readonly lng?: string | null;
    readonly lat?: string | null;
    readonly zoom?: string | null;
    readonly bearing?: string | null;
    readonly pitch?: string | null;
    readonly follow?: string | null;
  };
}

function getStatusPill(status: JourneyRunStatus): { label: string; classes: string } {
  switch (status) {
    case "running":
      return {
        label: "Running",
        classes: "border-blue-400/35 bg-blue-500/20 text-blue-200",
      };
    case "completed":
      return {
        label: "Completed",
        classes: "border-emerald-400/35 bg-emerald-500/20 text-emerald-200",
      };
    case "cancelled":
      return {
        label: "Cancelled",
        classes: "border-rose-400/35 bg-rose-500/20 text-rose-200",
      };
    case "not-started":
      return {
        label: "Scheduled",
        classes: "border-white/20 bg-white/10 text-slate-200",
      };
  }
}

function getCompactDelayLabel(
  delayMinutes: number | null,
  status: JourneyRunStatus,
  destinationProvenance?: "observed" | "predicted" | "scheduled" | null
): { label: string; classes: string } {
  if (status === "cancelled") {
    return { label: "Cancelled", classes: "text-rose-300" };
  }
  const prefix =
    status === "completed"
      ? destinationProvenance === "observed"
        ? "Final: "
        : destinationProvenance === "predicted"
          ? "Est.: "
          : ""
      : "";
  if (delayMinutes === null) {
    return {
      label: status === "not-started" ? "Not departed" : "Arrival delay unavailable",
      classes: "text-slate-400",
    };
  }
  if (delayMinutes === 0) {
    return { label: `${prefix}On time`, classes: "text-emerald-300" };
  }
  if (delayMinutes < 0) {
    return {
      label: `${prefix}${Math.abs(delayMinutes)}m early`,
      classes: "text-emerald-300",
    };
  }
  if (delayMinutes >= 60) {
    const h = Math.floor(delayMinutes / 60);
    const m = delayMinutes % 60;
    return {
      label: m > 0 ? `${prefix}+${h}h ${m}m late` : `${prefix}+${h}h late`,
      classes: "text-amber-300",
    };
  }
  return { label: `${prefix}+${delayMinutes}m late`, classes: "text-amber-300" };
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

/**
 * Full-viewport immersive dark railway map experience with floating compact HUD overlays,
 * collapsible journey summary drawer, station selection, follow mode, and camera sync back to dashboard.
 */
export function FullscreenMapView({
  trainNumber,
  departureDate,
  demoScenario,
  capabilities = RESTRICTED_DEFAULT_CAPABILITIES,
  initialJourney,
  initialError,
  initialUrlCamera,
}: FullscreenMapViewProps) {
  const router = useRouter();
  const [journey, setJourney] = useState<TrainJourneyResponse | null>(initialJourney);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setInterval(() => {
      setCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSeconds]);

  useEffect(() => {
    if (!copiedLink) return;
    const timer = setTimeout(() => setCopiedLink(false), 2000);
    return () => clearTimeout(timer);
  }, [copiedLink]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const storageScope =
    journey?.isDemo || Boolean(demoScenario) ? "demo" : "default";

  useEffect(() => {
    if (!journey) {
      return;
    }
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

  const backToDashboardHref = buildDashboardJourneyHref(
    trainNumber,
    departureDate,
    { demoScenario }
  );
  const openWeatherCompanionHref = buildDashboardJourneyHref(
    trainNumber,
    departureDate,
    { demoScenario, section: "companion", companionTab: "weather" }
  );
  const openExploreCompanionHref = buildDashboardJourneyHref(
    trainNumber,
    departureDate,
    { demoScenario, section: "companion", companionTab: "explore" }
  );

  async function handleCopyShareUrl() {
    try {
      await navigator.clipboard.writeText(buildShareableJourneyUrl(window.location.href));
      setCopiedLink(true);
    } catch {
      setCopiedLink(false);
    }
  }

  async function handleManualRefresh() {
    if (
      !journey ||
      journey.isDemo ||
      !capabilities.liveTracking.enabled ||
      isRefreshing ||
      cooldownSeconds > 0
    ) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRefreshing(true);
    setRefreshError(null);

    try {
      const sp = new URLSearchParams({ date: departureDate, refresh: "1" });
      const res = await fetch(
        `/api/trains/${encodeURIComponent(trainNumber)}/live?${sp.toString()}`,
        { method: "GET", headers: { Accept: "application/json" }, signal: controller.signal }
      );
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        setRefreshError(
          isErrorPayload(payload)
            ? payload.error.message
            : "Unable to refresh live status right now."
        );
        if (isErrorPayload(payload) && payload.error.retryAfterSeconds) {
          setCooldownSeconds(payload.error.retryAfterSeconds);
        }
        return;
      }
      const next = payload as TrainJourneyResponse;
      setJourney(next);
      setCooldownSeconds(
        Math.ceil((next.polling?.manualRefreshCooldownMs ?? 30_000) / 1000)
      );
    } catch (caughtError) {
      if (caughtError instanceof Error && caughtError.name === "AbortError") {
        return;
      }
      setRefreshError("Network connection failed while refreshing.");
    } finally {
      setIsRefreshing(false);
    }
  }

  if (!journey) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-[#0B0F17] p-4 text-slate-100">
        <div
          role="alert"
          className="w-full max-w-md rounded-panel border border-white/15 bg-slate-950/90 p-6 shadow-xl"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
            <div>
              <h1 className="text-base font-semibold text-white">
                Map unavailable for train {trainNumber}
              </h1>
              <p className="mt-1.5 text-sm text-slate-300">
                {initialError?.message ?? "Journey information could not be loaded."}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link
                  href={backToDashboardHref}
                  prefetch={false}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Return to dashboard</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const statusPill = getStatusPill(journey.status);
  const delayInfo = getCompactDelayLabel(
    journey.delayMinutes,
    journey.status,
    journey.destinationStop?.provenance ?? null
  );
  const telemetrySource = getTelemetrySourceLabel({
    isDemo: journey.isDemo,
    isLive: journey.isLive,
    trackingMode: journey.trackingMode,
  });
  const positionKind = classifyTrainPositionProvenance(journey);
  const positionCaption =
    positionKind === "provider-reported"
      ? journey.progress.speedKmh !== null && journey.progress.speedKmh > 0
        ? `Reported position · ${Math.round(journey.progress.speedKmh)} km/h`
        : "Reported train position"
      : formatPositionProvenanceLabel(positionKind, journey.progress.speedKmh);
  const ageLabel = formatRelativeAge(journey.observationAgeSeconds);
  const freshnessLabel =
    journey.status === "running"
      ? `${formatFreshnessLabel(journey.freshnessTier)}${ageLabel ? ` · ${ageLabel}` : ""}${
          journey.isDemo ? " (simulated clock)" : ""
        }`
      : `${formatIstTimestampFull(journey.lastUpdatedAt) ?? "Schedule baseline"}${
          journey.isDemo ? " (simulated clock)" : ""
        }`;
  const nextHaltEta = journey.nextHalt
    ? formatIstTime(
        journey.nextHalt.estimatedOrActualTime ?? journey.nextHalt.scheduledTime
      )
    : null;

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-[#0B0F17] text-slate-100">
      {/* Underlying full-viewport MapLibre component */}
      <JourneyMapLoader
        journey={journey}
        demoScenario={demoScenario}
        variant="fullscreen"
        mapTilesEnabled={capabilities.mapTiles.enabled}
        mapTilesDisabledReason={capabilities.mapTiles.message}
        portfolioMapMode={capabilities.mode === "portfolio"}
        weatherFeatureEnabled={
          Boolean(journey.isDemo && capabilities.demo.enabled) ||
          capabilities.weather.enabled
        }
        exploreFeatureEnabled={
          Boolean(journey.isDemo && capabilities.demo.enabled) ||
          capabilities.discovery.enabled
        }
        onOpenCompanion={(subTab) =>
          router.push(
            subTab === "explore" ? openExploreCompanionHref : openWeatherCompanionHref
          )
        }
        initialUrlCamera={initialUrlCamera}
      />

      {/* Compact Floating Top HUD Overlay (44x44 accessible controls, secondary metadata tucked into drawer on mobile) */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 p-2 sm:p-4">
        <div className="pointer-events-auto w-full sm:max-w-[33rem] rounded-panel border border-white/15 bg-slate-950/90 px-2.5 py-2 shadow-xl backdrop-blur-md sm:px-3.5 sm:py-2.5">
          {/* Primary single-row bar: Back (44px) · Train # & concise name · Summary toggle (44px) */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Link
                href={backToDashboardHref}
                prefetch={false}
                aria-label="Return to journey dashboard"
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-control border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-slate-100 transition-colors hover:border-white/30 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Back</span>
              </Link>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 rounded bg-white/12 px-1.5 py-0.5 font-mono text-xs font-semibold text-white tabular-nums">
                    {journey.trainNumber}
                  </span>
                  <h1 className="truncate text-xs font-semibold text-white sm:text-[13px]">
                    {journey.trainName}
                  </h1>
                  {journey.isDemo ? (
                    <span className="shrink-0 rounded-pill border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                      {capabilities.mode === "portfolio" ? "Portfolio" : "Demo"}
                    </span>
                  ) : null}
                </div>

                <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] tabular-nums">
                  <span className="hidden font-medium text-slate-300 sm:inline">
                    {statusPill.label} ·
                  </span>
                  <span className={`font-semibold ${delayInfo.classes}`}>
                    {delayInfo.label}
                  </span>
                  <span className="truncate text-slate-400">· {freshnessLabel}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSummaryOpen((prev) => !prev)}
              aria-expanded={summaryOpen}
              aria-controls="fullscreen-summary-drawer"
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-control border border-white/15 bg-white/5 px-3 text-xs font-medium text-slate-100 transition-colors hover:border-white/30 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span>Summary</span>
              {summaryOpen ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Collapsible Summary Drawer (contains status/provenance pills, O/D, halts, progress, and share/refresh actions) */}
          {summaryOpen ? (
            <div
              id="fullscreen-summary-drawer"
              className="mt-2.5 space-y-3 border-t border-white/10 pt-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded-pill border px-2 py-0.5 text-[11px] font-medium ${statusPill.classes}`}
                >
                  {statusPill.label}
                </span>
                <span
                  className={`rounded-pill border px-2 py-0.5 text-[11px] font-medium ${
                    telemetrySource.tone === "warning"
                      ? "border-amber-400/35 bg-amber-500/15 text-amber-200"
                      : "border-white/15 bg-white/5 text-slate-300"
                  }`}
                >
                  {telemetrySource.label}
                </span>
                {journey.cached ? (
                  <span className="rounded-pill border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                    Cached
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-slate-300">
                <span className="font-medium text-white">
                  {journey.origin.name} ({journey.origin.code})
                </span>
                <ArrowRight className="h-3 w-3 text-slate-400" aria-hidden="true" />
                <span className="font-medium text-white">
                  {journey.destination.name} ({journey.destination.code})
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 rounded-control border border-white/10 bg-white/5 p-2.5 sm:grid-cols-2">
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-slate-400">
                    {positionCaption}
                  </p>
                  <p className="mt-0.5 font-medium text-white">
                    {journey.progress.currentPositionLabel ??
                      journey.previousHalt?.stationName ??
                      "Position unavailable"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-slate-400">
                    Next halt
                  </p>
                  <p className="mt-0.5 font-medium text-white tabular-nums">
                    {journey.nextHalt
                      ? `${journey.nextHalt.stationName} (${journey.nextHalt.stationCode})${
                          nextHaltEta ? ` · ${nextHaltEta} IST` : ""
                        }`
                      : journey.status === "completed"
                        ? "Completed"
                        : "Unavailable"}
                  </p>
                </div>
              </div>

              {/* Compact progress bar */}
              <div className="space-y-1.5 tabular-nums">
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <span>
                    {journey.progress.distanceCoveredKm !== null
                      ? `${journey.progress.distanceCoveredKm.toLocaleString("en-IN", { maximumFractionDigits: 1 })} km covered`
                      : "Distance unavailable"}
                  </span>
                  <span className="font-semibold text-white">
                    {journey.progress.completionPercent !== null
                      ? `${journey.progress.completionPercent}%`
                      : "N/A"}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                  {journey.progress.completionPercent !== null ? (
                    <div
                      className="h-full rounded-full bg-blue-500"
                      style={{ width: `${journey.progress.completionPercent}%` }}
                    />
                  ) : null}
                </div>
              </div>

              {journey.exceptions.length > 0 ? (
                <div className="flex items-start gap-2 rounded border border-amber-400/30 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{journey.exceptions[0]!.message}</span>
                </div>
              ) : null}

              {refreshError ? (
                <p role="alert" className="text-[11px] text-amber-300">
                  {refreshError}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={openWeatherCompanionHref}
                    prefetch={false}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded border border-sky-400/30 bg-sky-500/15 px-3 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-8 sm:px-2.5 sm:text-[11px]"
                  >
                    <CloudSun className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Companion Weather</span>
                  </Link>
                  <Link
                    href={openExploreCompanionHref}
                    prefetch={false}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded border border-teal-400/30 bg-teal-500/15 px-3 text-xs font-medium text-teal-200 transition-colors hover:bg-teal-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-8 sm:px-2.5 sm:text-[11px]"
                  >
                    <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Companion Explore</span>
                  </Link>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <MapPin className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {formatIstTimestampFull(journey.lastUpdatedAt) ??
                      "Observation time unavailable"}
                    {journey.isDemo ? " · Simulated observation clock" : ""}
                  </span>
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 pt-2">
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
                    variant="dark-pill"
                    inlineFeedback
                  />

                  <button
                    type="button"
                    onClick={handleCopyShareUrl}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded border border-white/15 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10 sm:min-h-8 sm:px-2.5 sm:text-[11px]"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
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
                    className="inline-flex min-h-11 items-center gap-1.5 rounded border border-white/15 bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/15 disabled:opacity-50 sm:min-h-8 sm:px-2.5 sm:text-[11px]"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${
                        isRefreshing ? "animate-spin motion-reduce:animate-none" : ""
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      {journey.isDemo
                        ? capabilities.mode === "portfolio"
                          ? "Portfolio"
                          : "Demo"
                        : !capabilities.liveTracking.enabled
                          ? "Disabled"
                          : isRefreshing
                            ? "Updating..."
                            : cooldownSeconds > 0
                              ? `${cooldownSeconds}s`
                              : "Refresh"}
                    </span>
                  </button>
                </div>
            </div>
          ) : null}
        </div>
      </header>
    </div>
  );
}
