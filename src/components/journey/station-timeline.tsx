"use client";

import { useMemo, useRef, useState } from "react";
import { handleHorizontalTabKeyDown } from "@/lib/a11y/tabs";
import {
  formatIstDateLabel,
  formatIstTime,
  getIstDateFromTimestamp,
} from "@/lib/railradar/dates";
import type { JourneyStop, TimeProvenance } from "@/lib/railradar/types";

type TimelineFilter = "all" | "upcoming" | "passed";

interface StationTimelineProps {
  readonly stops: readonly JourneyStop[];
  readonly departureDate: string;
  readonly isStale?: boolean;
  readonly selectedStationKey?: string | null;
  readonly onSelectStation?: (stationKey: string) => void;
}

function formatStopDelay(
  delayMinutes: number | null,
  eventType: "arrival" | "departure",
  provenance: TimeProvenance | null,
  isStale = false
): {
  label: string;
  classes: string;
} | null {
  if (delayMinutes === null) {
    return null;
  }
  const eventPrefix = eventType === "arrival" ? "Arr" : "Dep";
  const provSuffix =
    provenance === "observed"
      ? "reported"
      : provenance === "predicted"
        ? isStale
          ? "est., stale obs."
          : "est."
        : "";
  const formattedValue =
    delayMinutes === 0
      ? "on time"
      : delayMinutes < 0
        ? `${Math.abs(delayMinutes)}m early`
        : `+${delayMinutes}m late`;
  return {
    label: `${eventPrefix}: ${formattedValue}${provSuffix ? ` (${provSuffix})` : ""}`,
    classes: delayMinutes <= 0 ? "text-success-text" : "text-warning-text",
  };
}

function getStateBadge(stop: JourneyStop): { label: string; classes: string } {
  if (stop.state === "current") {
    return {
      label: "Current",
      classes: "border-accent-border bg-accent-subtle text-accent",
    };
  }
  if (stop.state === "skipped") {
    return {
      label: stop.skipReason === "diverted" ? "Diverted / Skipped" : "Skipped",
      classes: "border-danger-border bg-danger-bg text-danger-text",
    };
  }
  if (stop.state === "passed") {
    return {
      label: "Passed",
      classes: "border-line-subtle bg-subtle text-ink-secondary",
    };
  }
  return {
    label: "Upcoming",
    classes: "border-line-subtle bg-surface text-ink-muted",
  };
}

function getProvenanceLabel(
  provenance: TimeProvenance | null,
  isStale = false
): {
  label: string;
  classes: string;
} | null {
  if (provenance === "observed") {
    return { label: "Observed", classes: "bg-success-bg text-success-text" };
  }
  if (provenance === "predicted") {
    return isStale
      ? { label: "Est. (stale)", classes: "bg-warning-bg text-warning-text" }
      : { label: "Est.", classes: "bg-info-bg text-info-text" };
  }
  return null;
}

function formatDayBadge(stop: JourneyStop, departureDate: string): string | null {
  const dayNum = stop.arrivalDay ?? stop.departureDay;
  const isoTimestamp = stop.scheduledArrival ?? stop.scheduledDeparture;
  const istDate = getIstDateFromTimestamp(isoTimestamp);
  const dateLabel = istDate ? formatIstDateLabel(istDate, false) : null;

  if (dayNum !== null && dayNum > 1) {
    return dateLabel ? `Day ${dayNum} · ${dateLabel}` : `Day ${dayNum}`;
  }
  if (istDate && istDate !== departureDate && dateLabel) {
    return dateLabel;
  }
  return null;
}

/**
 * Reusable station timeline with All / Upcoming / Passed filters,
 * overnight day indicators, and strict distinction between scheduled, observed, and estimated times.
 */
export function StationTimeline({
  stops,
  departureDate,
  isStale = false,
  selectedStationKey,
  onSelectStation,
}: StationTimelineProps) {
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const [includePassThrough, setIncludePassThrough] = useState(false);

  const passThroughCount = useMemo(
    () =>
      stops.filter(
        (stop) => !stop.isHalt && stop.state !== "current" && stop.state !== "skipped"
      ).length,
    [stops]
  );

  const baseStops = useMemo(() => {
    if (includePassThrough) {
      return stops;
    }
    return stops.filter(
      (stop) => stop.isHalt || stop.state === "current" || stop.state === "skipped"
    );
  }, [stops, includePassThrough]);

  const counts = useMemo(() => {
    const upcoming = baseStops.filter(
      (stop) => stop.state === "upcoming" || stop.state === "current"
    ).length;
    const passed = baseStops.filter((stop) => stop.state === "passed").length;
    return {
      all: baseStops.length,
      upcoming,
      passed,
    };
  }, [baseStops]);

  const visibleStops = useMemo(() => {
    if (filter === "upcoming") {
      return baseStops.filter(
        (stop) => stop.state === "upcoming" || stop.state === "current"
      );
    }
    if (filter === "passed") {
      return baseStops.filter((stop) => stop.state === "passed");
    }
    return baseStops;
  }, [baseStops, filter]);

  const filterTabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const filterTabs: { id: TimelineFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: counts.all },
    { id: "upcoming", label: "Upcoming", count: counts.upcoming },
    { id: "passed", label: "Passed", count: counts.passed },
  ];

  return (
    <section
      aria-labelledby="station-timeline-heading"
      className="rounded-panel border border-line-subtle bg-surface shadow-control"
    >
      <div className="flex flex-col gap-3 border-b border-line-subtle p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4">
        <div>
          <h2
            id="station-timeline-heading"
            className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
          >
            Station timeline
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Times shown in IST (24-hour). Observed and estimated times are labeled.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Filter timeline stations"
            className="inline-flex rounded-control border border-line-subtle bg-subtle p-0.5"
          >
            {filterTabs.map((tab, tabIndex) => {
              const isActive = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(node) => {
                    filterTabRefs.current[tabIndex] = node;
                  }}
                  id={`timeline-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls="station-timeline-panel"
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => setFilter(tab.id)}
                  onKeyDown={(event) =>
                    handleHorizontalTabKeyDown({
                      event,
                      index: tabIndex,
                      items: filterTabs,
                      tabRefs: filterTabRefs,
                      onSelect: setFilter,
                    })
                  }
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-8 ${
                    isActive
                      ? "bg-surface text-ink shadow-control"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="text-[11px] text-ink-muted tabular-nums">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {passThroughCount > 0 ? (
            <button
              type="button"
              aria-pressed={includePassThrough}
              onClick={() => setIncludePassThrough((prev) => !prev)}
              className={`inline-flex min-h-11 items-center rounded-control border px-2.5 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-8 ${
                includePassThrough
                  ? "border-accent-border bg-accent-subtle text-accent"
                  : "border-line-subtle bg-surface text-ink-secondary hover:bg-subtle hover:text-ink"
              }`}
            >
              {includePassThrough
                ? "Halts only"
                : `+${passThroughCount} pass-through`}
            </button>
          ) : null}
        </div>
      </div>

      <div
        id="station-timeline-panel"
        role="tabpanel"
        aria-labelledby={`timeline-tab-${filter}`}
      >
      {visibleStops.length === 0 ? (
        <div className="p-6 text-center">
          <p className="text-sm font-medium text-ink">
            {stops.length === 0
              ? "Station timetable unavailable for this run"
              : filter === "upcoming"
                ? "No upcoming stations remaining"
                : "No stations passed yet"}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            {stops.length === 0
              ? "RailRadar did not return stop-by-stop route entries for this query."
              : "Switch the filter above to inspect other stops along the route."}
          </p>
        </div>
      ) : (
        <ol className="divide-y divide-line-subtle">
          {visibleStops.map((stop, index) => {
            const isLast = index === visibleStops.length - 1;
            const stateBadge = getStateBadge(stop);
            const provenanceBadge = getProvenanceLabel(stop.provenance, isStale);
            const dayBadge = formatDayBadge(stop, departureDate);

            const schedArr = formatIstTime(stop.scheduledArrival);
            const schedDep = formatIstTime(stop.scheduledDeparture);
            const actArr = formatIstTime(stop.actualOrEstimatedArrival);
            const actDep = formatIstTime(stop.actualOrEstimatedDeparture);

            const arrivalDelayInfo = !stop.isOrigin
              ? formatStopDelay(stop.delayArrivalMinutes, "arrival", stop.provenance, isStale)
              : null;
            const departureDelayInfo = !stop.isDestination
              ? formatStopDelay(stop.delayDepartureMinutes, "departure", stop.provenance, isStale)
              : null;
            const stationKey = `${stop.sequence}::${stop.stationCode}`;
            const isSelectedOnMap = selectedStationKey === stationKey;

            return (
              <li
                key={stationKey}
                aria-current={stop.state === "current" ? "location" : undefined}
                className={`relative px-4 py-4 transition-colors duration-150 sm:px-6 ${
                  isSelectedOnMap
                    ? "bg-accent-subtle/85 ring-1 ring-inset ring-accent-border"
                    : stop.state === "current"
                      ? "bg-accent-subtle/60"
                      : stop.state === "skipped"
                        ? "bg-subtle/70"
                        : "bg-surface"
                }`}
              >
                <div className="flex items-start gap-3.5">
                  {/* Timeline rail marker */}
                  <div className="relative flex flex-col items-center pt-1">
                    <span
                      aria-hidden="true"
                      className={`h-3 w-3 shrink-0 rounded-pill border-2 ${
                        stop.state === "current"
                          ? "border-accent bg-accent ring-4 ring-accent/15"
                          : stop.state === "passed"
                            ? "border-ink bg-ink"
                            : stop.state === "skipped"
                              ? "border-danger-text bg-danger-bg"
                              : "border-line-strong bg-surface"
                      }`}
                    />
                    {!isLast ? (
                      <span
                        aria-hidden="true"
                        className={`mt-1.5 h-6 w-px ${
                          stop.state === "passed" ? "bg-ink/30" : "bg-line-subtle"
                        }`}
                      />
                    ) : null}
                  </div>

                  {/* Station details & timings */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`text-sm font-semibold ${
                              stop.state === "skipped"
                                ? "text-ink-muted line-through"
                                : "text-ink"
                            }`}
                          >
                            {stop.stationName}
                          </span>
                          <span className="rounded border border-line-subtle bg-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-secondary tabular-nums">
                            {stop.stationCode}
                          </span>

                          {stop.isOrigin ? (
                            <span className="rounded-pill border border-line-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                              Origin
                            </span>
                          ) : null}

                          {stop.isDestination ? (
                            <span className="rounded-pill border border-line-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                              Destination
                            </span>
                          ) : null}

                          {!stop.isHalt ? (
                            <span className="rounded-pill border border-line-subtle bg-surface px-2 py-0.5 text-[11px] text-ink-muted">
                              Pass-through
                            </span>
                          ) : null}

                          {dayBadge ? (
                            <span className="rounded-pill border border-line-subtle bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-secondary tabular-nums">
                              {dayBadge}
                            </span>
                          ) : null}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted tabular-nums">
                          {stop.distanceKm !== null ? (
                            <span>
                              {stop.distanceKm.toLocaleString("en-IN", {
                                maximumFractionDigits: 1,
                              })}{" "}
                              km
                            </span>
                          ) : null}
                          {stop.platform ? <span>PF {stop.platform}</span> : null}
                          {arrivalDelayInfo ? (
                            <span className={`font-medium ${arrivalDelayInfo.classes}`}>
                              {arrivalDelayInfo.label}
                            </span>
                          ) : null}
                          {departureDelayInfo ? (
                            <span className={`font-medium ${departureDelayInfo.classes}`}>
                              {departureDelayInfo.label}
                            </span>
                          ) : null}
                          {!arrivalDelayInfo && !departureDelayInfo && stop.state !== "skipped" && stop.state !== "upcoming" ? (
                            <span className="text-ink-muted">Delay unavailable</span>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                        {stop.coordinates && onSelectStation ? (
                          <button
                            type="button"
                            onClick={() => onSelectStation(stationKey)}
                            aria-pressed={isSelectedOnMap}
                            className={`inline-flex min-h-11 items-center rounded-control border px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-7 sm:px-2 sm:py-0.5 ${
                              isSelectedOnMap
                                ? "border-accent bg-accent text-white"
                                : "border-line-subtle bg-surface text-ink-secondary hover:border-line hover:bg-subtle hover:text-ink"
                            }`}
                          >
                            {isSelectedOnMap ? "Selected on map" : "Focus map"}
                          </button>
                        ) : null}
                        <span
                          className={`inline-flex items-center rounded-pill border px-2 py-0.5 text-[11px] font-medium ${stateBadge.classes}`}
                        >
                          {stateBadge.label}
                        </span>
                      </div>
                    </div>

                    {/* Arrival / Departure grid */}
                    <div className="mt-2.5 grid grid-cols-1 gap-2 rounded-control border border-line-subtle bg-subtle/60 px-3 py-2 text-xs tabular-nums sm:grid-cols-2">
                      <div>
                        <span className="text-ink-muted">Arrival: </span>
                        {stop.isOrigin ? (
                          <span className="text-ink-muted">—</span>
                        ) : (
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span className="text-ink-secondary">
                              Sched {schedArr ?? "—"}
                            </span>
                            {actArr ? (
                              <>
                                <span className="font-semibold text-ink">
                                  &rarr; {actArr}
                                </span>
                                {provenanceBadge ? (
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${provenanceBadge.classes}`}
                                  >
                                    {provenanceBadge.label}
                                  </span>
                                ) : null}
                              </>
                            ) : null}
                          </span>
                        )}
                      </div>

                      <div>
                        <span className="text-ink-muted">Departure: </span>
                        {stop.isDestination ? (
                          <span className="text-ink-muted">—</span>
                        ) : (
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span className="text-ink-secondary">
                              Sched {schedDep ?? "—"}
                            </span>
                            {actDep ? (
                              <>
                                <span className="font-semibold text-ink">
                                  &rarr; {actDep}
                                </span>
                                {provenanceBadge ? (
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${provenanceBadge.classes}`}
                                  >
                                    {provenanceBadge.label}
                                  </span>
                                ) : null}
                              </>
                            ) : null}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      </div>
    </section>
  );
}
