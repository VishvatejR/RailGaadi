"use client";

import { useMemo } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Route as RouteIcon,
} from "lucide-react";
import {
  computeJourneyAnalytics,
  describeDelayWithProvenance,
  formatDurationCompact,
  formatSignedDelay,
  type InsightHighlightTone,
} from "@/lib/analytics/journey-analytics";
import type { SelectedElevationMapSample } from "@/lib/elevation/types";
import type { TrainJourneyResponse } from "@/lib/railradar/types";
import { JourneyDelayChart } from "./journey-delay-chart";
import { JourneyElevationSection } from "./journey-elevation-section";

interface JourneyInsightsProps {
  readonly journey: TrainJourneyResponse;
  readonly demoScenario?: string | null;
  readonly elevationEnabled?: boolean;
  readonly elevationDisabledReason?: string;
  readonly selectedElevationSample?: SelectedElevationMapSample | null;
  readonly onInspectElevationOnMap?: (sample: SelectedElevationMapSample) => void;
}

function formatKm(km: number | null): string {
  if (km === null) {
    return "Unavailable";
  }
  return `${km.toLocaleString("en-IN", { maximumFractionDigits: 1 })} km`;
}

function getToneDotClass(tone: InsightHighlightTone): string {
  switch (tone) {
    case "success":
      return "bg-emerald-600";
    case "warning":
      return "bg-amber-600";
    case "info":
      return "bg-accent";
    case "neutral":
      return "bg-slate-400";
  }
}

function formatLifecycleLabel(status: TrainJourneyResponse["status"]): string {
  switch (status) {
    case "running":
      return "Running";
    case "completed":
      return "Completed";
    case "not-started":
      return "Scheduled (not departed)";
    case "cancelled":
      return "Cancelled";
  }
}

/**
 * Journey Insights module prioritizing 4 primary KPIs at top, followed immediately
 * by the responsive signed delay chart, compact secondary stats, highlights, and route summary.
 */
export function JourneyInsights({
  journey,
  demoScenario = null,
  elevationEnabled = false,
  elevationDisabledReason,
  selectedElevationSample,
  onInspectElevationOnMap,
}: JourneyInsightsProps) {
  const analytics = useMemo(() => computeJourneyAnalytics(journey), [journey]);
  const { distance, durations, halts, speed, routeSummary } = analytics;

  const currentDelayMeta = describeDelayWithProvenance({
    delayMinutes: analytics.currentReportedDelayMinutes,
    provenance:
      journey.status === "completed"
        ? analytics.destinationDelayProvenance
        : journey.freshnessTier === "unknown"
          ? null
          : "observed",
    lifecycleStatus: journey.status,
    isDestination: journey.status === "completed",
  });

  const destDelayMeta = describeDelayWithProvenance({
    delayMinutes: analytics.destinationDelayMinutes,
    provenance: analytics.destinationDelayProvenance,
    lifecycleStatus: journey.status,
    eventType: "arrival",
    isDestination: true,
  });

  const primaryCards = [
    {
      label: "Journey completion",
      value:
        distance.completionPercent !== null
          ? `${distance.completionPercent}%`
          : "Unavailable",
      caption:
        distance.railwayCoveredKm !== null && distance.railwayRemainingKm !== null
          ? `${formatKm(distance.railwayCoveredKm)} covered · ${formatKm(distance.railwayRemainingKm)} rem`
          : "Railway distance unavailable",
    },
    {
      label: currentDelayMeta.label,
      value:
        analytics.currentReportedDelayMinutes === null
          ? currentDelayMeta.shortValueText
          : formatSignedDelay(analytics.currentReportedDelayMinutes),
      caption:
        analytics.currentReportedDelayMinutes === null
          ? currentDelayMeta.valueText
          : journey.status === "running" && analytics.stalenessNote
            ? `Freshness: ${journey.freshnessTier}`
            : currentDelayMeta.provenanceText,
    },
    {
      label: journey.status === "completed" ? "Remaining route time" : "Remaining est. time",
      value:
        journey.status === "completed"
          ? "Completed"
          : formatDurationCompact(durations.remainingEstimatedMinutes),
      caption:
        journey.status === "completed"
          ? "Arrived at destination"
          : durations.remainingReferenceLabel ??
            (journey.status === "cancelled"
              ? "Run cancelled"
              : "Destination ETA unavailable"),
    },
    {
      label: "Passenger halts",
      value:
        halts.totalScheduledHalts > 0
          ? `${halts.completedHalts} / ${halts.totalScheduledHalts}`
          : "Unavailable",
      caption:
        halts.skippedHalts > 0
          ? `${halts.remainingHalts} rem · ${halts.skippedHalts} skipped`
          : `${halts.remainingHalts} remaining (excl. pass-throughs)`,
    },
  ];

  const peakDelayValue = analytics.highestObservedDelay
    ? formatSignedDelay(analytics.highestObservedDelay.delayMinutes)
    : "Unavailable";
  const peakDelayCaption = analytics.highestObservedDelay
    ? `${analytics.highestObservedDelay.stationName} (${analytics.highestObservedDelay.stationCode}) · ${analytics.highestObservedDelay.eventType}`
    : "No observed halt delays";

  const buildupValue =
    analytics.delayBuildupStatus === "detected" && analytics.largestObservedDelayIncrease
      ? `+${analytics.largestObservedDelayIncrease.deltaMinutes}m`
      : analytics.delayBuildupStatus === "none"
        ? "None"
        : "Insufficient observations";
  const buildupCaption =
    analytics.delayBuildupStatus === "detected" && analytics.largestObservedDelayIncrease
      ? `${analytics.largestObservedDelayIncrease.fromCode} → ${analytics.largestObservedDelayIncrease.toCode}`
      : analytics.delayBuildupStatus === "none"
        ? `Across ${analytics.comparableObservedArrivalPairsCount} comparable pair${analytics.comparableObservedArrivalPairsCount === 1 ? "" : "s"}`
        : "Not enough recorded station timings";

  const recoveryValue =
    analytics.delayRecoveryStatus === "detected" && analytics.largestObservedDelayRecovery
      ? `${Math.abs(analytics.largestObservedDelayRecovery.deltaMinutes)} min recovered`
      : analytics.delayRecoveryStatus === "none"
        ? "None"
        : "Insufficient observations";
  const recoveryCaption =
    analytics.delayRecoveryStatus === "detected" && analytics.largestObservedDelayRecovery
      ? `${analytics.largestObservedDelayRecovery.fromCode} → ${analytics.largestObservedDelayRecovery.toCode}`
      : analytics.delayRecoveryStatus === "none"
        ? `Across ${analytics.comparableObservedArrivalPairsCount} comparable pair${analytics.comparableObservedArrivalPairsCount === 1 ? "" : "s"}`
        : "Not enough recorded station timings";

  const secondaryStats = [
    {
      label: "Scheduled duration",
      value: formatDurationCompact(durations.scheduledDurationMinutes),
      caption:
        distance.railwayTotalKm !== null
          ? `${formatKm(distance.railwayTotalKm)} railway`
          : "Timetable span",
    },
    {
      label: "Elapsed duration",
      value: formatDurationCompact(durations.elapsedDurationMinutes),
      caption:
        durations.elapsedReferenceLabel ??
        (journey.status === "not-started"
          ? "Awaiting departure"
          : "Departure unavailable"),
    },
    {
      label: destDelayMeta.label,
      value:
        analytics.destinationDelayMinutes === null
          ? destDelayMeta.valueText
          : formatSignedDelay(analytics.destinationDelayMinutes),
      caption:
        analytics.destinationDelayMinutes === null
          ? `At ${journey.destination.code}`
          : destDelayMeta.isObserved
            ? `${destDelayMeta.provenanceText} at ${journey.destination.code}`
            : destDelayMeta.isEstimated
              ? `Projected at ${journey.destination.code}${journey.status === "completed" ? " (not observed)" : ""}`
              : `At ${journey.destination.code}`,
    },
    {
      label: "Peak observed delay",
      value: peakDelayValue,
      caption: peakDelayCaption,
    },
    {
      label: "Largest delay buildup",
      value: buildupValue,
      caption: buildupCaption,
    },
    {
      label: "Largest delay recovery",
      value: recoveryValue,
      caption: recoveryCaption,
    },
    {
      label: "Avg speed (incl. stops)",
      value:
        speed.averageJourneySpeedIncludingStopsKmh !== null
          ? `${speed.averageJourneySpeedIncludingStopsKmh} km/h`
          : "Unavailable",
      caption:
        speed.basisDistanceKm !== null && speed.basisDurationMinutes !== null
          ? `${speed.scopeLabel} · ${formatKm(speed.basisDistanceKm)} / ${formatDurationCompact(speed.basisDurationMinutes)}`
          : speed.reasonUnavailable ?? "Not enough recorded station timings",
    },
  ];

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Freshness / Staleness context notice */}
      {analytics.stalenessNote ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-panel border border-warning-border bg-warning-bg px-3.5 py-2.5 text-xs text-warning-text sm:px-4"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{analytics.stalenessNote}</p>
        </div>
      ) : null}

      {/* 4 Primary KPIs */}
      <section aria-labelledby="insights-kpis-heading">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h2
            id="insights-kpis-heading"
            className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
          >
            Key journey indicators
          </h2>
          <span className="hidden text-xs text-ink-muted sm:inline">
            Missing measurements display as Unavailable
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          {primaryCards.map((card) => (
            <div
              key={card.label}
              className="rounded-panel border border-line-subtle bg-surface p-3 shadow-control sm:p-4"
            >
              <p className="text-[11px] font-medium text-ink-muted">{card.label}</p>
              <p
                className={`mt-1 text-lg font-semibold tracking-[-0.02em] tabular-nums sm:text-xl ${
                  card.value === "Unavailable" ? "text-ink-muted" : "text-ink"
                }`}
              >
                {card.value}
              </p>
              <p className="mt-1 truncate text-[11px] text-ink-secondary tabular-nums">
                {card.caption}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Signed Halt Delay Chart */}
      <JourneyDelayChart
        points={analytics.chartPoints}
        segments={analytics.chartSegments}
        hasAnyValues={analytics.hasAnyChartValues}
      />

      {/* User-Initiated Terrain Elevation Profile */}
      <JourneyElevationSection
        journey={journey}
        demoScenario={demoScenario}
        featureEnabled={elevationEnabled}
        disabledReason={elevationDisabledReason}
        selectedMapSample={selectedElevationSample}
        onInspectOnMap={onInspectElevationOnMap}
      />

      {/* Compact Secondary Statistics Group */}
      <section
        aria-labelledby="secondary-stats-heading"
        className="rounded-panel border border-line-subtle bg-surface shadow-control"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line-subtle px-3.5 py-2.5 sm:px-5 sm:py-3">
          <h3
            id="secondary-stats-heading"
            className="text-xs font-semibold uppercase tracking-wide text-ink-muted"
          >
            Detailed timing &amp; delay breakdown
          </h3>
          <span className="text-[11px] text-ink-muted">
            Station arrival &amp; schedule baselines
          </span>
        </div>

        <div className="grid grid-cols-2 gap-px bg-line-subtle sm:grid-cols-3 lg:grid-cols-4">
          {secondaryStats.map((stat) => (
            <div key={stat.label} className="bg-surface px-3.5 py-2.5 sm:px-4 sm:py-3">
              <p className="text-[11px] text-ink-muted">{stat.label}</p>
              <p
                className={`mt-0.5 text-sm font-semibold tabular-nums ${
                  stat.value === "Unavailable" ||
                  stat.value === "Insufficient observations"
                    ? "text-ink-muted"
                    : "text-ink"
                }`}
              >
                {stat.value}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-ink-secondary tabular-nums">
                {stat.caption}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Deterministic Highlights & Compact Route Summary */}
      <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        {/* Rule-Based Highlights */}
        <section
          aria-labelledby="journey-highlights-heading"
          className="rounded-panel border border-line-subtle bg-surface p-3.5 shadow-control sm:p-5"
        >
          <div className="border-b border-line-subtle pb-2.5 sm:pb-3">
            <h3
              id="journey-highlights-heading"
              className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
            >
              Journey highlights
            </h3>
            <p className="mt-0.5 text-xs text-ink-muted">
              Derived strictly from available station events and schedule baselines.
            </p>
          </div>

          {analytics.highlights.length === 0 ? (
            <p className="py-4 text-xs text-ink-secondary">
              Insufficient station event evidence to summarize highlights for this run.
            </p>
          ) : (
            <ul className="divide-y divide-line-subtle">
              {analytics.highlights.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start gap-2.5 py-2.5 first:pt-3 last:pb-0.5"
                >
                  <span
                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${getToneDotClass(item.tone)}`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-semibold text-ink sm:text-[13px]">
                        {item.title}
                      </p>
                      <span className="rounded-pill border border-line-subtle bg-subtle px-1.5 py-0.5 text-[10px] font-medium capitalize text-ink-muted">
                        {item.basis === "limitation" ? "Data note" : item.basis}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                      {item.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Compact Route Summary */}
        <section
          aria-labelledby="route-summary-heading"
          className="rounded-panel border border-line-subtle bg-surface p-3.5 shadow-control sm:p-5"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line-subtle pb-2.5 sm:pb-3">
            <div>
              <h3
                id="route-summary-heading"
                className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
              >
                Route summary
              </h3>
              <p className="mt-0.5 text-xs text-ink-muted">
                Scheduled railway chainage vs map track geometry.
              </p>
            </div>
            <RouteIcon className="h-4 w-4 text-ink-muted" aria-hidden="true" />
          </div>

          <dl className="divide-y divide-line-subtle text-xs tabular-nums">
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-ink-muted">Corridor</dt>
              <dd className="flex items-center gap-1 text-right font-medium text-ink">
                <span>
                  {routeSummary.originName} ({routeSummary.originCode})
                </span>
                <ArrowRight className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden="true" />
                <span>
                  {routeSummary.destinationName} ({routeSummary.destinationCode})
                </span>
              </dd>
            </div>

            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-ink-muted">Total railway distance</dt>
              <dd className="font-semibold text-ink">
                {formatKm(routeSummary.railwayTotalKm)}
              </dd>
            </div>

            {routeSummary.geometryTrackKm !== null ? (
              <div className="flex items-center justify-between gap-3 py-2">
                <dt className="text-ink-muted">Map geometry length</dt>
                <dd className="text-ink-secondary">
                  {formatKm(routeSummary.geometryTrackKm)}
                </dd>
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-ink-muted">Passenger halts</dt>
              <dd className="font-medium text-ink">{routeSummary.scheduledHaltCount}</dd>
            </div>

            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-ink-muted">Pass-through stations</dt>
              <dd className="text-ink-secondary">
                {routeSummary.passThroughCount !== null
                  ? routeSummary.passThroughCount
                  : "Unavailable"}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-ink-muted">Observed halt coverage</dt>
              <dd className="font-medium text-ink">
                {routeSummary.observedCoveragePercent !== null
                  ? `${routeSummary.observedCoveragePercent}% (${halts.observedHaltDelaysCount} halts)`
                  : "Unavailable"}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="flex items-center gap-1 text-ink-muted">
                <Clock className="h-3 w-3" aria-hidden="true" />
                <span>Scheduled duration</span>
              </dt>
              <dd className="font-medium text-ink">
                {formatDurationCompact(routeSummary.scheduledDurationMinutes)}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <dt className="text-ink-muted">Journey status</dt>
              <dd className="font-medium text-ink">
                {formatLifecycleLabel(routeSummary.lifecycleStatus)}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
