"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart2, ChevronLeft, ChevronRight, Table2 } from "lucide-react";
import { handleHorizontalTabKeyDown } from "@/lib/a11y/tabs";
import {
  formatSignedDelay,
  type DelayChartPoint,
  type DelayChartSegment,
} from "@/lib/analytics/journey-analytics";

interface JourneyDelayChartProps {
  readonly points: readonly DelayChartPoint[];
  readonly segments: readonly DelayChartSegment[];
  readonly hasAnyValues: boolean;
}

function computeYTicks(minRaw: number, maxRaw: number): {
  readonly domainMin: number;
  readonly domainMax: number;
  readonly ticks: readonly number[];
} {
  const low = Math.min(0, minRaw);
  const high = Math.max(0, maxRaw);
  const span = Math.max(4, high - low);

  const candidates = [2, 5, 10, 15, 20, 30, 45, 60, 120];
  const step =
    candidates.find((c) => span / c <= 5) ?? Math.ceil(span / 4 / 30) * 30;

  let domainMin = low < 0 ? Math.floor(low / step) * step : 0;
  let domainMax = high > 0 ? Math.ceil(high / step) * step : 0;

  if (domainMin === 0 && domainMax === 0) {
    domainMax = step;
    domainMin = -step;
  } else if (domainMin === 0 && domainMax <= step) {
    domainMax = step * 2;
  }

  const ticks: number[] = [];
  for (let v = domainMin; v <= domainMax; v += step) {
    ticks.push(v);
  }
  if (!ticks.includes(0)) {
    ticks.push(0);
    ticks.sort((a, b) => a - b);
  }
  return { domainMin, domainMax, ticks };
}

function buildVisibleLabelIndices(
  points: readonly DelayChartPoint[],
  peakIndex: number | null,
  maxLabels: number
): Set<number> {
  const total = points.length;
  const visible = new Set<number>();
  if (total === 0) {
    return visible;
  }
  if (total <= maxLabels) {
    for (let i = 0; i < total; i += 1) {
      visible.add(i);
    }
    return visible;
  }

  visible.add(0);
  visible.add(total - 1);

  if (maxLabels <= 3) {
    if (peakIndex !== null && peakIndex > 1 && peakIndex < total - 2) {
      visible.add(peakIndex);
    } else if (total > 2) {
      visible.add(Math.floor((total - 1) / 2));
    }
    return visible;
  }

  const slots = maxLabels - 2;
  for (let slot = 1; slot <= slots; slot += 1) {
    const idx = Math.round((slot / (slots + 1)) * (total - 1));
    if (idx > 0 && idx < total - 1) {
      visible.add(idx);
    }
  }
  return visible;
}

function formatProvenanceBadge(point: DelayChartPoint): {
  label: string;
  classes: string;
} {
  if (point.dataKind === "observed") {
    return {
      label: "Observed",
      classes: "border-success-border bg-success-bg text-success-text",
    };
  }
  if (point.dataKind === "estimated") {
    return {
      label: "Estimated",
      classes: "border-info-border bg-info-bg text-info-text",
    };
  }
  return {
    label: point.stopState === "skipped" ? "Skipped" : "No report",
    classes: "border-line-subtle bg-subtle text-ink-muted",
  };
}

/**
 * Lightweight, responsive signed delay SVG chart calibrated 1:1 to its container width
 * so axis text remains >= 11–12 CSS px across 320px/390px mobile, 768px tablet, and desktop.
 * Missing observations produce clear segment breaks with optional below-axis indicators and
 * never appear as zero-minute measured points on the 0m baseline.
 */
export function JourneyDelayChart({
  points,
  segments,
  hasAnyValues,
}: JourneyDelayChartProps) {
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart");
  const firstPopulatedIndex = points.findIndex((p) => p.delayMinutes !== null);
  const [activeIndex, setActiveIndex] = useState<number | null>(
    firstPopulatedIndex >= 0 ? firstPopulatedIndex : points.length > 0 ? 0 : null
  );
  const [containerWidth, setContainerWidth] = useState<number>(640);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const viewTabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) {
      return;
    }

    const updateWidth = () => {
      const w = el.clientWidth;
      if (w >= 180) {
        setContainerWidth(Math.round(w));
      }
    };
    updateWidth();

    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => updateWidth());
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewMode]);

  const validDelays = useMemo(
    () =>
      points
        .map((p) => p.delayMinutes)
        .filter((d): d is number => d !== null && Number.isFinite(d)),
    [points]
  );

  const { domainMin, domainMax, ticks } = useMemo(() => {
    const minD = validDelays.length > 0 ? Math.min(...validDelays) : -5;
    const maxD = validDelays.length > 0 ? Math.max(...validDelays) : 10;
    return computeYTicks(minD, maxD);
  }, [validDelays]);

  const peakPointIndex = useMemo(() => {
    let bestIdx: number | null = null;
    let bestDelay = -Infinity;
    for (const p of points) {
      if (p.delayMinutes !== null && p.delayMinutes > bestDelay) {
        bestDelay = p.delayMinutes;
        bestIdx = p.index;
      }
    }
    return bestIdx;
  }, [points]);

  // Calibrate viewBox 1:1 with rendered width so text stays 11-12 CSS px at every breakpoint.
  const svgWidth = Math.max(252, containerWidth);
  const isUltraNarrow = svgWidth < 340;
  const isMobileWidth = svgWidth < 520;
  const svgHeight = isMobileWidth ? 236 : 256;
  const padLeft = isMobileWidth ? 44 : 52;
  const padRight = isMobileWidth ? 16 : 26;
  const padTop = 34;
  const padBottom = 42;
  const maxXLabels = isUltraNarrow ? 3 : isMobileWidth ? 4 : 8;

  const visibleLabelIndices = useMemo(
    () => buildVisibleLabelIndices(points, peakPointIndex, maxXLabels),
    [points, peakPointIndex, maxXLabels]
  );

  const plotWidth = Math.max(120, svgWidth - padLeft - padRight);
  const plotHeight = svgHeight - padTop - padBottom;
  const missingIndicatorY = padTop + plotHeight + 10;

  function xForIndex(index: number): number {
    if (points.length <= 1) {
      return padLeft + plotWidth / 2;
    }
    return padLeft + (index / (points.length - 1)) * plotWidth;
  }

  function yForValue(delayMinutes: number): number {
    const ratio = (delayMinutes - domainMin) / (domainMax - domainMin || 1);
    return padTop + plotHeight - ratio * plotHeight;
  }

  const zeroY = yForValue(0);
  const clampedActiveIndex =
    activeIndex !== null && activeIndex >= 0 && activeIndex < points.length
      ? activeIndex
      : null;
  const activePoint =
    clampedActiveIndex !== null ? points[clampedActiveIndex] ?? null : null;

  function moveActiveIndex(nextIndex: number) {
    if (points.length === 0) {
      return;
    }
    setActiveIndex(Math.max(0, Math.min(points.length - 1, nextIndex)));
  }

  function handlePointKeyDown(
    event: React.KeyboardEvent<SVGGElement>,
    index: number
  ) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveActiveIndex(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveActiveIndex(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveActiveIndex(points.length - 1);
    }
  }

  return (
    <section
      aria-labelledby="delay-profile-heading"
      className="rounded-panel border border-line-subtle bg-surface p-3.5 shadow-control sm:p-5"
    >
      <div className="flex flex-col gap-2.5 border-b border-line-subtle pb-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3
            id="delay-profile-heading"
            className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
          >
            Station delay profile
          </h3>
          <p className="mt-0.5 text-xs text-ink-muted">
            Signed delay (min) across passenger halts. Gaps indicate missing station
            reports.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start">
          <div
            role="tablist"
            aria-label="Delay profile view mode"
            className="inline-flex rounded-control border border-line-subtle bg-subtle p-0.5"
          >
            {(
              [
                { id: "chart" as const, label: "Chart" },
                { id: "table" as const, label: "Table" },
              ] as const
            ).map((tab, tabIndex, tabList) => {
              const isSelected = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(node) => {
                    viewTabRefs.current[tabIndex] = node;
                  }}
                  id={`delay-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  aria-controls="delay-profile-tabpanel"
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => setViewMode(tab.id)}
                  onKeyDown={(event) =>
                    handleHorizontalTabKeyDown({
                      event,
                      index: tabIndex,
                      items: tabList,
                      tabRefs: viewTabRefs,
                      onSelect: setViewMode,
                    })
                  }
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-8 ${
                    isSelected
                      ? "bg-surface text-ink shadow-control"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  {tab.id === "chart" ? (
                    <BarChart2 className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div
        id="delay-profile-tabpanel"
        role="tabpanel"
        aria-labelledby={`delay-tab-${viewMode}`}
      >
      {points.length === 0 ? (
        <div className="py-7 text-center">
          <p className="text-sm font-medium text-ink">
            No scheduled passenger halts available
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            Scheduled halt timings are not available for this train run.
          </p>
        </div>
      ) : viewMode === "table" ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[540px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line-subtle text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                <th className="py-2 pr-3">#</th>
                <th className="py-2 pr-3">Station</th>
                <th className="py-2 pr-3">Event</th>
                <th className="py-2 pr-3">Sched (IST)</th>
                <th className="py-2 pr-3">Act / Est (IST)</th>
                <th className="py-2 pr-3">Delay</th>
                <th className="py-2">Provenance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle tabular-nums">
              {points.map((point) => {
                const badge = formatProvenanceBadge(point);
                return (
                  <tr key={point.key} className="hover:bg-subtle/60">
                    <td className="py-2 pr-3 font-mono text-ink-muted">
                      {point.sequence}
                    </td>
                    <td className="py-2 pr-3">
                      <span className="font-medium text-ink">{point.stationName}</span>{" "}
                      <span className="font-mono text-ink-muted">
                        ({point.stationCode})
                      </span>
                    </td>
                    <td className="py-2 pr-3 capitalize text-ink-secondary">
                      {point.eventType}
                    </td>
                    <td className="py-2 pr-3 text-ink-secondary">
                      {point.formattedScheduledTime ?? "N/A"}
                    </td>
                    <td className="py-2 pr-3 font-medium text-ink">
                      {point.formattedActualOrEstimatedTime ?? "Unavailable"}
                    </td>
                    <td
                      className={`py-2 pr-3 font-semibold ${
                        point.delayMinutes === null
                          ? "text-ink-muted"
                          : point.delayMinutes <= 0
                            ? "text-success-text"
                            : "text-warning-text"
                      }`}
                    >
                      {formatSignedDelay(point.delayMinutes)}
                    </td>
                    <td className="py-2">
                      <span
                        className={`inline-flex rounded-pill border px-2 py-0.5 text-[10px] font-medium ${badge.classes}`}
                      >
                        {badge.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : !hasAnyValues ? (
        <div className="py-7 text-center">
          <p className="text-sm font-medium text-ink">
            Delay measurements unavailable for this journey
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            Neither observed nor estimated station delays were reported across{" "}
            {points.length} scheduled passenger halts. Switch to Table view to inspect
            scheduled timings.
          </p>
        </div>
      ) : (
        <div className="mt-3 space-y-2.5">
          {/* Compact Legend */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-secondary">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 rounded bg-accent" aria-hidden="true" />
              <span>Observed</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-0 w-3.5 border-t-2 border-dashed border-sky-600"
                aria-hidden="true"
              />
              <span>Estimated</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-0.5 rounded bg-line-strong"
                aria-hidden="true"
              />
              <span>No report (below axis)</span>
            </span>
            <span className="hidden text-ink-muted sm:inline">
              Square = Departure · Circle = Arrival
            </span>
          </div>

          {/* Responsive SVG Chart Container calibrated 1:1 with rendered CSS px */}
          <div
            ref={chartContainerRef}
            className="relative w-full overflow-hidden rounded-control border border-line-subtle bg-subtle/40 py-1.5"
          >
            <svg
              width={svgWidth}
              height={svgHeight}
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              role="img"
              aria-labelledby="delay-profile-heading"
              className="block h-auto w-full select-none"
            >
              {/* Y Gridlines & Signed Axis Ticks (11-12px true CSS px) */}
              {ticks.map((tick) => {
                const y = yForValue(tick);
                const isZero = tick === 0;
                return (
                  <g key={`y-${tick}`}>
                    <line
                      x1={padLeft}
                      x2={svgWidth - padRight}
                      y1={y}
                      y2={y}
                      stroke={isZero ? "#64748B" : "#E2E8F0"}
                      strokeWidth={isZero ? 1.5 : 1}
                      strokeDasharray={isZero ? undefined : "3 3"}
                    />
                    <text
                      x={padLeft - 6}
                      y={y + 4}
                      textAnchor="end"
                      fontSize={11.5}
                      className={`font-mono ${
                        isZero ? "fill-ink font-semibold" : "fill-ink-muted"
                      }`}
                    >
                      {tick > 0 ? `+${tick}m` : `${tick}m`}
                    </text>
                  </g>
                );
              })}

              {/* Subtle bottom axis floor line */}
              <line
                x1={padLeft}
                x2={svgWidth - padRight}
                y1={padTop + plotHeight}
                y2={padTop + plotHeight}
                stroke="#CBD5E1"
                strokeWidth={1}
              />

              {/* Vertical Crosshair Guide for Active Station */}
              {activePoint ? (
                <line
                  x1={xForIndex(activePoint.index)}
                  x2={xForIndex(activePoint.index)}
                  y1={padTop}
                  y2={padTop + plotHeight}
                  stroke="#94A3B8"
                  strokeWidth={1}
                  strokeDasharray="2 3"
                />
              ) : null}

              {/* Connecting Line Segments (missing values break segments completely) */}
              {segments.map((seg) => {
                const fromPt = points[seg.fromIndex]!;
                const toPt = points[seg.toIndex]!;
                if (fromPt.delayMinutes === null || toPt.delayMinutes === null) {
                  return null;
                }
                const x1 = xForIndex(fromPt.index);
                const y1 = yForValue(fromPt.delayMinutes);
                const x2 = xForIndex(toPt.index);
                const y2 = yForValue(toPt.delayMinutes);

                return (
                  <line
                    key={`${fromPt.key}__${toPt.key}`}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={seg.kind === "observed" ? "#1D4ED8" : "#0284C7"}
                    strokeWidth={seg.kind === "observed" ? 2.4 : 2}
                    strokeDasharray={seg.kind === "observed" ? undefined : "5 4"}
                    strokeLinecap="round"
                  />
                );
              })}

              {/* Interactive Halt Markers (Missing points placed below axis, NEVER on 0m) */}
              {points.map((point) => {
                const cx = xForIndex(point.index);
                const isMissing = point.dataKind === "missing" || point.delayMinutes === null;
                const cy = isMissing ? zeroY : yForValue(point.delayMinutes!);
                const isActive = activePoint?.key === point.key;
                const showLabel = visibleLabelIndices.has(point.index);

                const isEarlyOrOnTime =
                  !isMissing && point.delayMinutes !== null && point.delayMinutes <= 0;
                const observedFill = isEarlyOrOnTime ? "#15803D" : "#1D4ED8";
                const strokeColor =
                  point.dataKind === "observed" ? observedFill : "#0284C7";

                return (
                  <g
                    key={point.key}
                    role="button"
                    tabIndex={0}
                    aria-label={`${point.stationName} (${point.stationCode}), ${point.eventType} delay: ${formatSignedDelay(point.delayMinutes)}, ${formatProvenanceBadge(point).label}`}
                    onClick={() => setActiveIndex(point.index)}
                    onMouseEnter={() => setActiveIndex(point.index)}
                    onFocus={() => setActiveIndex(point.index)}
                    onKeyDown={(event) => handlePointKeyDown(event, point.index)}
                    className="cursor-pointer focus:outline-none"
                  >
                    {/* Generous touch hit strip covering full plot height + bottom tick */}
                    <rect
                      x={cx - 16}
                      y={padTop - 6}
                      width={32}
                      height={plotHeight + 24}
                      fill="transparent"
                    />

                    {isMissing ? (
                      /* Explicit below-axis indicator — zero line remains exclusively for real 0m delays */
                      <g>
                        {isActive ? (
                          <circle
                            cx={cx}
                            cy={missingIndicatorY}
                            r={7}
                            fill="rgba(100, 116, 139, 0.16)"
                          />
                        ) : null}
                        <line
                          x1={cx}
                          x2={cx}
                          y1={padTop + plotHeight + 2}
                          y2={missingIndicatorY + 2}
                          stroke={isActive ? "#1D4ED8" : "#94A3B8"}
                          strokeWidth={isActive ? 2 : 1.5}
                          strokeLinecap="round"
                        />
                        <circle
                          cx={cx}
                          cy={missingIndicatorY}
                          r={3}
                          fill="#FFFFFF"
                          stroke={isActive ? "#1D4ED8" : "#94A3B8"}
                          strokeWidth={1.5}
                        />
                      </g>
                    ) : (
                      <g>
                        {isActive ? (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={10}
                            fill={
                              point.dataKind === "estimated"
                                ? "rgba(2, 132, 199, 0.15)"
                                : "rgba(29, 78, 216, 0.15)"
                            }
                          />
                        ) : null}

                        {point.eventType === "departure" ? (
                          <rect
                            x={cx - 4.5}
                            y={cy - 4.5}
                            width={9}
                            height={9}
                            rx={2}
                            fill={
                              point.dataKind === "observed" ? observedFill : "#FFFFFF"
                            }
                            stroke={
                              point.dataKind === "observed" ? "#FFFFFF" : strokeColor
                            }
                            strokeWidth={isActive ? 2.5 : 2}
                            strokeDasharray={
                              point.dataKind === "estimated" ? "2 1.5" : undefined
                            }
                          />
                        ) : (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={isActive ? 5.8 : 4.5}
                            fill={
                              point.dataKind === "observed" ? observedFill : "#FFFFFF"
                            }
                            stroke={
                              point.dataKind === "observed" ? "#FFFFFF" : strokeColor
                            }
                            strokeWidth={isActive ? 2.5 : 2}
                            strokeDasharray={
                              point.dataKind === "estimated" ? "2 1.5" : undefined
                            }
                          />
                        )}
                      </g>
                    )}

                    {/* Thinned X-axis Station Code at readable >= 11px CSS size */}
                    {showLabel ? (
                      <text
                        x={cx}
                        y={svgHeight - 10}
                        textAnchor={
                          point.index === 0
                            ? "start"
                            : point.index === points.length - 1
                              ? "end"
                              : "middle"
                        }
                        fontSize={11}
                        className={`font-mono ${
                          isActive
                            ? "fill-accent font-semibold"
                            : "fill-ink-secondary"
                        }`}
                      >
                        {point.stationCode}
                      </text>
                    ) : null}
                  </g>
                );
              })}

              {/* Clamped Value Pill inside Plot Box */}
              {activePoint ? (
                (() => {
                  const ax = xForIndex(activePoint.index);
                  const isMissing =
                    activePoint.dataKind === "missing" ||
                    activePoint.delayMinutes === null;
                  const delayStr = isMissing
                    ? "No report"
                    : activePoint.delayMinutes! > 0
                      ? `+${activePoint.delayMinutes}m`
                      : activePoint.delayMinutes === 0
                        ? "0m"
                        : `${activePoint.delayMinutes}m`;
                  const label = `${activePoint.stationCode} · ${delayStr}`;
                  const pillW = Math.max(92, label.length * 7.2 + 16);
                  const pillX = Math.max(
                    padLeft,
                    Math.min(svgWidth - padRight - pillW, ax - pillW / 2)
                  );
                  const anchorY = isMissing
                    ? padTop + plotHeight - 8
                    : yForValue(activePoint.delayMinutes!);
                  const pillY = anchorY < padTop + 34 ? anchorY + 12 : anchorY - 30;
                  return (
                    <g pointerEvents="none">
                      <rect
                        x={pillX}
                        y={pillY}
                        width={pillW}
                        height={24}
                        rx={6}
                        fill="#0F172A"
                      />
                      <text
                        x={pillX + pillW / 2}
                        y={pillY + 15.5}
                        textAnchor="middle"
                        fontSize={11}
                        className="fill-white font-mono font-semibold"
                      >
                        {label}
                      </text>
                    </g>
                  );
                })()
              ) : null}
            </svg>
          </div>

          {/* Accessible Touch-Friendly Detailed Station Readout */}
          {activePoint ? (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-col gap-2 rounded-control border border-line-subtle bg-subtle px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono font-semibold text-ink">
                    {activePoint.stationCode}
                  </span>
                  <span className="font-medium text-ink">
                    {activePoint.stationName}
                  </span>
                  <span className="rounded-pill border border-line-subtle bg-surface px-1.5 py-0.5 text-[10px] font-medium capitalize text-ink-secondary">
                    {activePoint.eventType} event
                  </span>
                  <span
                    className={`rounded-pill border px-1.5 py-0.5 text-[10px] font-medium ${
                      formatProvenanceBadge(activePoint).classes
                    }`}
                  >
                    {formatProvenanceBadge(activePoint).label}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-ink-secondary tabular-nums">
                  <span>
                    Sched{" "}
                    <strong className="font-medium text-ink">
                      {activePoint.formattedScheduledTime ?? "N/A"} IST
                    </strong>
                  </span>
                  <span>
                    {activePoint.dataKind === "observed"
                      ? "Actual "
                      : activePoint.dataKind === "estimated"
                        ? "Est. "
                        : "Reported "}
                    <strong className="font-medium text-ink">
                      {activePoint.formattedActualOrEstimatedTime
                        ? `${activePoint.formattedActualOrEstimatedTime} IST`
                        : "Unavailable"}
                    </strong>
                  </span>
                  <span
                    className={`font-semibold ${
                      activePoint.delayMinutes === null
                        ? "text-ink-muted"
                        : activePoint.delayMinutes <= 0
                          ? "text-success-text"
                          : "text-warning-text"
                    }`}
                  >
                    {formatSignedDelay(activePoint.delayMinutes)}
                  </span>
                  {activePoint.dayLabel ? (
                    <span className="text-ink-muted">· {activePoint.dayLabel}</span>
                  ) : null}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => moveActiveIndex((clampedActiveIndex ?? 0) - 1)}
                  disabled={(clampedActiveIndex ?? 0) <= 0}
                  aria-label="Inspect previous halt"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-control border border-line-subtle bg-surface text-ink-secondary transition-colors hover:bg-muted hover:text-ink disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => moveActiveIndex((clampedActiveIndex ?? 0) + 1)}
                  disabled={(clampedActiveIndex ?? 0) >= points.length - 1}
                  aria-label="Inspect next halt"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-control border border-line-subtle bg-surface text-ink-secondary transition-colors hover:bg-muted hover:text-ink disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:h-8 sm:w-8"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}
      </div>
    </section>
  );
}
