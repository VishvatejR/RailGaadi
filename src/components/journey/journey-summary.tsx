"use client";

import {
  AlertTriangle,
  ArrowRight,
  Clock,
  MapPin,
} from "lucide-react";
import {
  describeDelayWithProvenance,
  formatSignedDelay,
} from "@/lib/analytics/journey-analytics";
import {
  formatFreshnessLabel,
  formatIstDateLabel,
  formatIstTime,
  formatIstTimestampFull,
  formatRelativeAge,
  getIstDateFromTimestamp,
} from "@/lib/railradar/dates";
import {
  classifyTrainPositionProvenance,
  formatPositionProvenanceLabel,
  getTelemetrySourceLabel,
} from "@/lib/railradar/provenance";
import type {
  JourneyHaltSummary,
  JourneyRunStatus,
  ObservationFreshnessTier,
  TimeProvenance,
  TrainJourneyResponse,
} from "@/lib/railradar/types";

interface JourneySummaryProps {
  readonly journey: TrainJourneyResponse;
}

function getStatusBadge(status: JourneyRunStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case "running":
      return {
        label: "Running",
        classes: "border-info-border bg-info-bg text-info-text",
      };
    case "completed":
      return {
        label: "Completed",
        classes: "border-success-border bg-success-bg text-success-text",
      };
    case "cancelled":
      return {
        label: "Cancelled",
        classes: "border-danger-border bg-danger-bg text-danger-text",
      };
    case "not-started":
      return {
        label: "Scheduled",
        classes: "border-line-subtle bg-subtle text-ink-secondary",
      };
  }
}

function getFreshnessBadge(
  tier: ObservationFreshnessTier,
  status: JourneyRunStatus
): { label: string; classes: string } | null {
  if (status !== "running") {
    return null;
  }

  switch (tier) {
    case "recent":
      return {
        label: formatFreshnessLabel(tier),
        classes: "border-success-border bg-success-bg text-success-text",
      };
    case "stale":
      return {
        label: formatFreshnessLabel(tier),
        classes: "border-warning-border bg-warning-bg text-warning-text",
      };
    case "outdated":
      return {
        label: formatFreshnessLabel(tier),
        classes: "border-danger-border bg-danger-bg text-danger-text",
      };
    case "unknown":
      return {
        label: formatFreshnessLabel(tier),
        classes: "border-line-subtle bg-subtle text-ink-muted",
      };
  }
}

function formatDelayLabel(
  delayMinutes: number | null,
  status: JourneyRunStatus,
  destinationProvenance?: TimeProvenance | null
): { heading: string; label: string; toneClass: string } {
  if (status === "cancelled") {
    return {
      heading: "Status:",
      label: "Run cancelled",
      toneClass: "text-danger-text",
    };
  }
  const heading =
    status === "completed"
      ? destinationProvenance === "observed"
        ? "Final arrival delay:"
        : destinationProvenance === "predicted"
          ? "Estimated arrival delay:"
          : "Destination arrival delay:"
      : "Reported delay:";

  if (delayMinutes === null) {
    return {
      heading,
      label: status === "not-started" ? "Not departed" : "Arrival delay unavailable",
      toneClass: "text-ink-muted",
    };
  }
  if (delayMinutes === 0) {
    return { heading, label: "On time", toneClass: "text-success-text" };
  }
  if (delayMinutes < 0) {
    return {
      heading,
      label: `${Math.abs(delayMinutes)} min early`,
      toneClass: "text-success-text",
    };
  }
  if (delayMinutes >= 60) {
    const hours = Math.floor(delayMinutes / 60);
    const mins = delayMinutes % 60;
    const formatted = mins > 0 ? `+${hours}h ${mins}m late` : `+${hours}h late`;
    return { heading, label: formatted, toneClass: "text-warning-text" };
  }
  return { heading, label: `+${delayMinutes} min late`, toneClass: "text-warning-text" };
}

function formatDistanceKm(km: number | null): string {
  if (km === null) {
    return "Unavailable";
  }
  return `${km.toLocaleString("en-IN", { maximumFractionDigits: 1 })} km`;
}

function formatProvenanceTag(provenance: TimeProvenance | null): string | null {
  switch (provenance) {
    case "observed":
      return "Observed";
    case "predicted":
      return "Estimated";
    case "scheduled":
      return "Scheduled";
    default:
      return null;
  }
}

function renderHaltTiming(
  halt: JourneyHaltSummary,
  departureDate: string,
  lifecycleStatus: JourneyRunStatus,
  isDestination = false,
  isStale = false
) {
  const scheduled = formatIstTime(halt.scheduledTime);
  const actualOrEst = formatIstTime(halt.estimatedOrActualTime);
  const tag =
    halt.provenance === "predicted" && isStale
      ? "Est. (stale obs.)"
      : formatProvenanceTag(halt.provenance);
  const haltIstDate = getIstDateFromTimestamp(
    halt.estimatedOrActualTime ?? halt.scheduledTime
  );
  const overnightDateLabel =
    haltIstDate && haltIstDate !== departureDate
      ? formatIstDateLabel(haltIstDate, false)
      : null;
  const delayMeta = describeDelayWithProvenance({
    delayMinutes: halt.delayMinutes,
    provenance: halt.provenance,
    lifecycleStatus,
    eventType: "arrival",
    isDestination,
  });

  return (
    <div className="mt-1 space-y-0.5 text-xs text-ink-secondary tabular-nums">
      {actualOrEst && halt.provenance !== "scheduled" ? (
        <p className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-ink">{actualOrEst} IST</span>
          {tag ? (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                halt.provenance === "observed"
                  ? "bg-success-bg text-success-text"
                  : isStale
                    ? "bg-warning-bg text-warning-text"
                    : "bg-info-bg text-info-text"
              }`}
            >
              {tag}
            </span>
          ) : null}
          {overnightDateLabel ? (
            <span className="text-ink-muted">({overnightDateLabel})</span>
          ) : null}
        </p>
      ) : null}

      {scheduled ? (
        <p className="text-ink-muted">
          Sched {scheduled}
          {!actualOrEst && overnightDateLabel ? ` (${overnightDateLabel})` : ""}
          {halt.platform ? ` · PF ${halt.platform}` : ""}
        </p>
      ) : halt.distanceKm !== null ? (
        <p className="text-ink-muted">At {formatDistanceKm(halt.distanceKm)}</p>
      ) : null}

      {lifecycleStatus !== "cancelled" &&
      (halt.delayMinutes !== null || isDestination || lifecycleStatus === "completed") ? (
        <p
          className={`text-[11px] font-medium ${
            delayMeta.isMissing
              ? "text-ink-muted"
              : (halt.delayMinutes ?? 0) <= 0
                ? "text-success-text"
                : "text-warning-text"
          }`}
        >
          {halt.delayMinutes === null
            ? delayMeta.valueText
            : `${delayMeta.label}: ${formatSignedDelay(halt.delayMinutes)}`}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Compact, high-signal journey summary card engineered for both left-column
 * desktop layout alongside the dark railway map and top-priority mobile framing.
 */
export function JourneySummary({ journey }: JourneySummaryProps) {
  const statusBadge = getStatusBadge(journey.status);
  const freshnessBadge = getFreshnessBadge(journey.freshnessTier, journey.status);
  const delayInfo = formatDelayLabel(
    journey.delayMinutes,
    journey.status,
    journey.destinationStop?.provenance ?? null
  );
  const departureDateLabel =
    formatIstDateLabel(journey.departureDate, true) ?? journey.departureDate;
  const observationFormatted = formatIstTimestampFull(journey.lastUpdatedAt);
  const ageLabel = formatRelativeAge(journey.observationAgeSeconds);
  const { progress } = journey;

  const progressText =
    progress.completionPercent !== null
      ? `${progress.completionPercent}% of route completed`
      : "Distance progress unavailable";

  // Separate telemetry provenance cleanly from lifecycle status and never treat tracking mode as sub-meter GPS accuracy.
  const telemetrySource = getTelemetrySourceLabel({
    isDemo: journey.isDemo,
    isLive: journey.isLive,
    trackingMode: journey.trackingMode,
  });
  const sourceBadge = {
    label: telemetrySource.label,
    classes:
      telemetrySource.tone === "warning"
        ? "border-warning-border bg-warning-bg text-warning-text"
        : "border-line-subtle bg-subtle text-ink-muted",
  };

  const positionKind = classifyTrainPositionProvenance(journey);

  const currentOrReportedTitle =
    progress.currentPositionLabel ??
    (journey.previousHalt
      ? `${journey.previousHalt.stationName} (${journey.previousHalt.stationCode})`
      : journey.status === "not-started"
        ? "Not yet departed"
        : journey.status === "completed"
          ? `${journey.destination.name} (${journey.destination.code})`
          : "Location unavailable");

  const currentOrReportedCaption =
    !progress.currentPositionLabel && journey.previousHalt
      ? "Last reported halt"
      : journey.status === "not-started"
        ? "Awaiting origin departure"
        : !progress.currentPositionLabel && journey.status === "running"
          ? "No live position reported"
          : positionKind === "provider-reported"
            ? progress.speedKmh !== null && progress.speedKmh > 0
              ? `Reported position · ${Math.round(progress.speedKmh)} km/h`
              : "Reported train position"
            : formatPositionProvenanceLabel(positionKind, progress.speedKmh);

  // Merge Next Halt and Destination metrics cleanly when both point to the same final station.
  const nextAndDestAreSame =
    Boolean(journey.nextHalt && journey.destinationStop) &&
    journey.nextHalt!.stationCode.toUpperCase() ===
      journey.destinationStop!.stationCode.toUpperCase();

  return (
    <section
      aria-labelledby="journey-title"
      className="rounded-panel border border-line-subtle bg-surface p-4 shadow-control sm:p-5"
    >
      {/* Identity, Status, Freshness & Delay */}
      <div className="border-b border-line-subtle pb-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center rounded-control border border-line-subtle bg-subtle px-2 py-0.5 font-mono text-xs font-semibold text-ink tabular-nums">
            {journey.trainNumber}
          </span>
          <span
            className={`inline-flex items-center rounded-pill border px-2 py-0.5 text-[11px] font-medium ${statusBadge.classes}`}
          >
            {statusBadge.label}
          </span>
          {freshnessBadge ? (
            <span
              className={`inline-flex items-center rounded-pill border px-2 py-0.5 text-[11px] font-medium ${freshnessBadge.classes}`}
            >
              {freshnessBadge.label}
              {ageLabel ? ` · ${ageLabel}` : ""}
            </span>
          ) : null}
          <span
            className={`inline-flex items-center rounded-pill border px-2 py-0.5 text-[11px] font-medium ${sourceBadge.classes}`}
          >
            {sourceBadge.label}
          </span>
          {journey.cached ? (
            <span className="inline-flex items-center rounded-pill border border-line-subtle bg-surface px-2 py-0.5 text-[11px] text-ink-muted">
              Cached
            </span>
          ) : null}
        </div>

        <h1
          id="journey-title"
          className="mt-2.5 text-lg font-semibold leading-snug tracking-[-0.02em] text-ink sm:text-xl"
        >
          {journey.trainName}
        </h1>

        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-secondary sm:text-[13px]">
          <span className="font-medium text-ink">
            {journey.origin.name} ({journey.origin.code})
          </span>
          <ArrowRight className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden="true" />
          <span className="font-medium text-ink">
            {journey.destination.name} ({journey.destination.code})
          </span>
          {journey.trainType ? (
            <span className="text-ink-muted">&middot; {journey.trainType}</span>
          ) : null}
        </p>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-control bg-subtle px-3 py-2">
          <div className="text-xs">
            <span className="text-ink-muted">{delayInfo.heading} </span>
            <strong className={`font-semibold tabular-nums ${delayInfo.toneClass}`}>
              {delayInfo.label}
            </strong>
          </div>
          <div className="text-xs text-ink-secondary tabular-nums">
            <span className="text-ink-muted">Departs </span>
            <span className="font-medium text-ink">{departureDateLabel}</span>
            <span className="text-ink-muted"> IST</span>
          </div>
        </div>
      </div>

      {/* Active Exceptions */}
      {journey.exceptions.length > 0 ? (
        <div className="mt-3.5 space-y-2">
          {journey.exceptions.map((exc, index) => (
            <div
              key={`${exc.type}-${index}`}
              className={`flex items-start gap-2 rounded-control border px-3 py-2 text-xs leading-relaxed ${
                exc.type === "CANCELLED"
                  ? "border-danger-border bg-danger-bg text-danger-text"
                  : "border-warning-border bg-warning-bg text-warning-text"
              }`}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold">{exc.type.replace(/_/g, " ")}</p>
                <p className="mt-0.5">{exc.message}</p>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* High-priority Operational Metrics (hairline bordered list without heavy nested card bloat) */}
      <div className="mt-3.5 divide-y divide-line-subtle rounded-control border border-line-subtle bg-canvas">
        {/* 1. Next Scheduled Halt (merged cleanly when it equals final destination) */}
        <div className="p-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            {nextAndDestAreSame ? "Next halt & destination arrival" : "Next scheduled halt"}
          </p>
          {journey.nextHalt ? (
            <>
              <p className="mt-0.5 text-sm font-semibold text-ink">
                {journey.nextHalt.stationName} ({journey.nextHalt.stationCode})
              </p>
              {renderHaltTiming(
                journey.nextHalt,
                journey.departureDate,
                journey.status,
                nextAndDestAreSame,
                journey.isStale
              )}
            </>
          ) : (
            <p className="mt-0.5 text-sm font-medium text-ink-secondary">
              {journey.status === "completed"
                ? "Journey completed"
                : journey.status === "cancelled"
                  ? "Run cancelled"
                  : "Unavailable"}
            </p>
          )}
        </div>

        {/* 2. Separate Destination Arrival ONLY when distinct from Next Halt */}
        {!nextAndDestAreSame ? (
          <div className="p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
              Destination arrival
            </p>
            {journey.destinationStop ? (
              <>
                <p className="mt-0.5 text-sm font-semibold text-ink">
                  {journey.destinationStop.stationName} (
                  {journey.destinationStop.stationCode})
                </p>
                {renderHaltTiming(
                  journey.destinationStop,
                  journey.departureDate,
                  journey.status,
                  true,
                  journey.isStale
                )}
              </>
            ) : (
              <p className="mt-0.5 text-sm font-medium text-ink-secondary">
                {journey.destination.name} ({journey.destination.code})
              </p>
            )}
          </div>
        ) : null}

        {/* 3. Current / Last Reported Position */}
        <div className="p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            <MapPin className="h-3 w-3" aria-hidden="true" />
            <span>
              {positionKind === "last-reported"
                ? "Last reported position"
                : positionKind === "estimated"
                  ? "Estimated position"
                  : positionKind === "completed"
                    ? "Final destination"
                    : "Reported train position"}
            </span>
          </p>
          <p className="mt-0.5 text-sm font-semibold text-ink">
            {currentOrReportedTitle}
          </p>
          <p className="mt-0.5 text-xs text-ink-secondary tabular-nums">
            {currentOrReportedCaption}
          </p>
        </div>

        {/* 4. Last Provider Update & Observation Freshness */}
        <div className="p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            <Clock className="h-3 w-3" aria-hidden="true" />
            <span>
              {journey.status === "running" ? "Observation freshness" : "Last recorded update"}
            </span>
          </p>
          {observationFormatted ? (
            <>
              <p className="mt-0.5 text-xs font-semibold text-ink tabular-nums">
                {observationFormatted}
              </p>
              <p className="mt-0.5 text-xs text-ink-secondary">
                {journey.status === "running"
                  ? `${formatFreshnessLabel(journey.freshnessTier)}${ageLabel ? ` · ${ageLabel}` : ""}${
                      journey.isStale ? " · Live marker motion paused" : ""
                    }`
                  : ageLabel
                    ? `Snapshot ${ageLabel}`
                    : "Final recorded snapshot"}
                {journey.isDemo ? " · Simulated observation clock" : ""}
              </p>
            </>
          ) : (
            <p className="mt-0.5 text-xs text-ink-muted">
              Observation time unavailable
            </p>
          )}
        </div>
      </div>

      {/* Compact Distance & Completion Progress */}
      <div className="mt-4 border-t border-line-subtle pt-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="text-ink-secondary">
              Covered{" "}
              <strong className="font-semibold text-ink">
                {formatDistanceKm(progress.distanceCoveredKm)}
              </strong>
            </span>
            <span className="text-ink-secondary">
              Rem{" "}
              <strong className="font-semibold text-ink">
                {formatDistanceKm(progress.distanceRemainingKm)}
              </strong>
            </span>
            {progress.totalDistanceKm !== null ? (
              <span className="text-ink-muted">
                of {formatDistanceKm(progress.totalDistanceKm)}
              </span>
            ) : null}
          </div>

          <span className="font-semibold text-ink">
            {progress.completionPercent !== null ? `${progress.completionPercent}%` : "N/A"}
          </span>
        </div>

        <div
          role="progressbar"
          aria-label="Journey distance progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.completionPercent ?? undefined}
          aria-valuetext={progressText}
          className="mt-2 h-1.5 w-full overflow-hidden rounded-pill bg-muted"
        >
          {progress.completionPercent !== null ? (
            <div
              className="h-full rounded-pill bg-accent transition-[width] duration-300"
              style={{ width: `${progress.completionPercent}%` }}
            />
          ) : null}
        </div>
      </div>
    </section>
  );
}
