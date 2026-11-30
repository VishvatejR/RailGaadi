"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart2,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Table2,
} from "lucide-react";
import { handleHorizontalTabKeyDown } from "@/lib/a11y/tabs";
import {
  getElevationLegendItems,
  selectVisibleElevationStationAnchors,
} from "@/lib/elevation/profile";
import type {
  ElevationProfileResponse,
  ElevationSamplePoint,
  SelectedElevationMapSample,
} from "@/lib/elevation/types";

interface JourneyElevationChartProps {
  readonly profile: ElevationProfileResponse;
  readonly selectedMapSample?: SelectedElevationMapSample | null;
  readonly onInspectOnMap?: (sample: SelectedElevationMapSample) => void;
}

function computeElevationYTicks(minRaw: number, maxRaw: number): {
  readonly domainMin: number;
  readonly domainMax: number;
  readonly ticks: readonly number[];
} {
  const low = Math.min(0, minRaw);
  const high = Math.max(20, maxRaw);
  const span = Math.max(20, high - low);

  const candidates = [10, 25, 50, 100, 150, 200, 250, 500, 1000];
  const step =
    candidates.find((c) => span / c <= 5) ?? Math.ceil(span / 5 / 250) * 250;

  const domainMin = low < 0 ? Math.floor(low / step) * step : 0;
  let domainMax = Math.ceil(high / step) * step;
  if (domainMax <= domainMin + step) {
    domainMax = domainMin + step * 2;
  }

  const ticks: number[] = [];
  for (let v = domainMin; v <= domainMax; v += step) {
    ticks.push(v);
  }
  return { domainMin, domainMax, ticks };
}

function computeDistanceTicks(
  totalKm: number,
  maxCount: number
): readonly number[] {
  if (totalKm <= 0 || maxCount <= 1) {
    return [0];
  }
  const ticks: number[] = [];
  for (let i = 0; i < maxCount; i += 1) {
    ticks.push(Math.round((i / (maxCount - 1)) * totalKm));
  }
  return Array.from(new Set(ticks));
}

interface SampleRun {
  readonly isCovered: boolean;
  readonly points: readonly ElevationSamplePoint[];
}

/**
 * Splits samples cleanly across NoData gaps, disconnected MultiLineString segments,
 * and covered/remaining geometry transitions without interpolating across missing voids.
 */
function buildContinuousSampleRuns(
  samples: readonly ElevationSamplePoint[],
  coveredKm: number | null
): readonly SampleRun[] {
  const runs: SampleRun[] = [];
  let current: ElevationSamplePoint[] = [];
  let currentCovered: boolean | null = null;
  let prevSample: ElevationSamplePoint | null = null;

  for (const s of samples) {
    const valid = s.elevationMeters !== null && s.dataKind === "sampled";
    const isCovered = coveredKm !== null ? s.chainageKm <= coveredKm + 0.05 : false;

    if (!valid) {
      if (current.length > 0 && currentCovered !== null) {
        runs.push({ isCovered: currentCovered, points: current });
      }
      current = [];
      currentCovered = null;
      prevSample = null;
      continue;
    }

    const disconnectedSegment =
      prevSample !== null && s.segmentIndex !== prevSample.segmentIndex;

    if (disconnectedSegment && current.length > 0 && currentCovered !== null) {
      runs.push({ isCovered: currentCovered, points: current });
      current = [];
      currentCovered = null;
    } else if (
      currentCovered !== null &&
      currentCovered !== isCovered &&
      current.length > 0
    ) {
      // Split at the covered/remaining boundary seamlessly by sharing the boundary sample.
      current.push(s);
      runs.push({ isCovered: currentCovered, points: current });
      current = [s];
      currentCovered = isCovered;
      prevSample = s;
      continue;
    }

    if (currentCovered === null) {
      currentCovered = isCovered;
    }
    current.push(s);
    prevSample = s;
  }

  if (current.length > 0 && currentCovered !== null) {
    runs.push({ isCovered: currentCovered, points: current });
  }
  return runs;
}

/**
 * Lightweight, responsive SVG terrain elevation profile calibrated 1:1 with its container
 * width so mobile 320px/390px, tablet 768px, and desktop 1440px remain crisp and accessible.
 */
export function JourneyElevationChart({
  profile,
  selectedMapSample,
  onInspectOnMap,
}: JourneyElevationChartProps) {
  const { samples, stationAnchors, stats } = profile;
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart");

  const defaultSelectedIdx = useMemo(() => {
    if (
      selectedMapSample &&
      selectedMapSample.index >= 0 &&
      selectedMapSample.index < samples.length
    ) {
      return selectedMapSample.index;
    }
    if (stats.highestSample) {
      return stats.highestSample.index;
    }
    const firstValid = samples.findIndex((s) => s.elevationMeters !== null);
    return firstValid >= 0 ? firstValid : 0;
  }, [selectedMapSample, stats.highestSample, samples]);

  const [localSelection, setLocalSelection] = useState<{
    readonly forMapSampleIndex: number | null;
    readonly index: number;
  } | null>(null);
  const [selectedStationKey, setSelectedStationKey] = useState<string | null>(null);
  const [tableScope, setTableScope] = useState<"samples" | "stations">("samples");
  const [containerWidth, setContainerWidth] = useState<number>(640);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const viewTabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const mapSampleIdx = selectedMapSample?.index ?? null;
  const activeIndex =
    localSelection !== null && localSelection.forMapSampleIndex === mapSampleIdx
      ? Math.max(0, Math.min(Math.max(0, samples.length - 1), localSelection.index))
      : defaultSelectedIdx;

  const setActiveIndex = (next: number | ((prev: number) => number)) => {
    setLocalSelection((prev) => {
      const base =
        prev !== null && prev.forMapSampleIndex === mapSampleIdx
          ? prev.index
          : defaultSelectedIdx;
      const resolved = typeof next === "function" ? next(base) : next;
      return {
        forMapSampleIndex: mapSampleIdx,
        index: Math.max(0, Math.min(Math.max(0, samples.length - 1), resolved)),
      };
    });
  };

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

  const validElevations = useMemo(
    () =>
      samples
        .map((s) => s.elevationMeters)
        .filter((e): e is number => e !== null && Number.isFinite(e)),
    [samples]
  );

  const { domainMin, domainMax, ticks: yTicks } = useMemo(() => {
    const minE = validElevations.length > 0 ? Math.min(...validElevations) : 0;
    const maxE = validElevations.length > 0 ? Math.max(...validElevations) : 200;
    return computeElevationYTicks(minE, maxE);
  }, [validElevations]);

  const runs = useMemo(
    () => buildContinuousSampleRuns(samples, stats.coveredGeometryKm),
    [samples, stats.coveredGeometryKm]
  );

  // Calibrate viewBox 1:1 with rendered width so text stays >= 11px CSS on narrow mobile screens.
  const svgWidth = Math.max(252, containerWidth);
  const isMobileWidth = svgWidth < 520;
  const isUltraNarrow = svgWidth < 350;
  const svgHeight = isMobileWidth ? 252 : 278;
  const padLeft = isMobileWidth ? 46 : 56;
  const padRight = isMobileWidth ? 14 : 24;
  const padTop = 34;
  const padBottom = 56;
  const plotWidth = Math.max(120, svgWidth - padLeft - padRight);
  const plotHeight = svgHeight - padTop - padBottom;
  const totalKm = Math.max(0.1, stats.totalGeometryKm);

  const legendItems = useMemo(() => getElevationLegendItems(profile), [profile]);
  const visibleStationAnchors = useMemo(
    () =>
      selectVisibleElevationStationAnchors(
        stationAnchors,
        totalKm,
        isUltraNarrow ? 3 : isMobileWidth ? 4 : 6
      ),
    [stationAnchors, totalKm, isUltraNarrow, isMobileWidth]
  );
  const visibleStationKeys = useMemo(
    () => new Set(visibleStationAnchors.map((a) => a.key)),
    [visibleStationAnchors]
  );
  const selectedStationAnchor = useMemo(
    () =>
      selectedStationKey
        ? stationAnchors.find((a) => a.key === selectedStationKey) ?? null
        : null,
    [stationAnchors, selectedStationKey]
  );

  const xTicks = useMemo(
    () => computeDistanceTicks(totalKm, isUltraNarrow ? 3 : isMobileWidth ? 4 : 6),
    [totalKm, isUltraNarrow, isMobileWidth]
  );

  // Decimate interactive focus stops cleanly so keyboard tabbing & DOM nodes stay snappy on 1,300+ km routes.
  const interactiveSamples = useMemo(() => {
    if (samples.length <= 70) {
      return samples;
    }
    const stride = Math.ceil(samples.length / 65);
    const chosen = new Set<number>([0, samples.length - 1]);
    if (stats.highestSample) chosen.add(stats.highestSample.index);
    if (stats.lowestSample) chosen.add(stats.lowestSample.index);
    for (let i = 0; i < samples.length; i += stride) {
      chosen.add(i);
    }
    // Include transition boundaries adjacent to NoData voids.
    for (let i = 1; i < samples.length - 1; i += 1) {
      if (
        (samples[i]!.elevationMeters !== null && samples[i - 1]!.elevationMeters === null) ||
        (samples[i]!.elevationMeters !== null && samples[i + 1]!.elevationMeters === null) ||
        samples[i]!.elevationMeters === null
      ) {
        if (i % Math.max(1, Math.floor(stride / 2)) === 0) {
          chosen.add(i);
        }
      }
    }
    return Array.from(chosen)
      .sort((a, b) => a - b)
      .map((idx) => samples[idx]!);
  }, [samples, stats.highestSample, stats.lowestSample]);

  function xForKm(km: number): number {
    return padLeft + Math.max(0, Math.min(1, km / totalKm)) * plotWidth;
  }

  function yForElevation(elevMeters: number): number {
    const ratio = (elevMeters - domainMin) / (domainMax - domainMin || 1);
    return padTop + plotHeight - ratio * plotHeight;
  }

  const clampedActiveIndex = Math.max(0, Math.min(samples.length - 1, activeIndex));
  const activeSample = samples[clampedActiveIndex] ?? null;
  const floorY = padTop + plotHeight;

  function stepSample(deltaIndices: number) {
    if (interactiveSamples.length === 0) {
      return;
    }
    let pos = interactiveSamples.findIndex((s) => s.index === clampedActiveIndex);
    if (pos === -1) {
      pos = interactiveSamples.findIndex((s) => s.index > clampedActiveIndex);
      if (pos === -1) pos = interactiveSamples.length - 1;
    }
    const nextPos = Math.max(
      0,
      Math.min(interactiveSamples.length - 1, pos + deltaIndices)
    );
    setSelectedStationKey(null);
    setActiveIndex(interactiveSamples[nextPos]!.index);
  }

  function handleInspectStationAnchor(anchor: (typeof stationAnchors)[number]) {
    setSelectedStationKey(anchor.key);
    if (samples.length === 0) {
      return;
    }
    let nearest = samples[0]!;
    let bestDist = Infinity;
    for (const s of samples) {
      const dist = Math.abs(s.chainageKm - anchor.chainageKm);
      if (dist < bestDist) {
        bestDist = dist;
        nearest = s;
      }
    }
    setActiveIndex(nearest.index);
  }

  function handlePointerOnSvg(clientX: number) {
    const svg = chartContainerRef.current?.querySelector("svg");
    if (!svg || samples.length === 0) {
      return;
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const relX = ((clientX - rect.left) / rect.width) * svgWidth;
    const kmRatio = Math.max(0, Math.min(1, (relX - padLeft) / plotWidth));
    const targetKm = kmRatio * totalKm;

    let nearest = samples[0]!;
    let bestDist = Infinity;
    for (const s of samples) {
      const dist = Math.abs(s.chainageKm - targetKm);
      if (dist < bestDist) {
        bestDist = dist;
        nearest = s;
      }
    }
    setSelectedStationKey(null);
    setActiveIndex(nearest.index);
  }

  const trainPosLabel =
    stats.trainPositionKind === "provider-reported"
      ? "Train (Reported)"
      : stats.trainPositionKind === "estimated"
        ? "Train (Estimated)"
        : stats.trainPositionKind === "last-reported"
          ? "Train (Last reported)"
          : stats.trainPositionKind === "completed"
            ? "Train (Arrived)"
            : null;

  return (
    <div className="space-y-3">
      {/* Chart Header, Complete Legend (DATA-2) & ARIA Mode Tabs (A11Y-2) */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
        <div
          aria-label="Elevation chart legend"
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-ink-secondary"
        >
          {legendItems.map((entry) => {
            if (entry.id === "covered") {
              return (
                <span key={entry.id} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-sm border border-accent bg-accent/25"
                    aria-hidden="true"
                  />
                  <span>{entry.label}</span>
                </span>
              );
            }
            if (entry.id === "remaining") {
              return (
                <span key={entry.id} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-sm border border-slate-500 bg-slate-500/15"
                    aria-hidden="true"
                  />
                  <span>{entry.label}</span>
                </span>
              );
            }
            if (entry.id === "missing") {
              return (
                <span key={entry.id} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-0.5 w-3 border-t-2 border-dashed border-amber-500"
                    aria-hidden="true"
                  />
                  <span>{entry.label}</span>
                </span>
              );
            }
            if (entry.id === "highest") {
              return (
                <span key={entry.id} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full border border-white bg-[#B45309]"
                    aria-hidden="true"
                  />
                  <span>{entry.label}</span>
                </span>
              );
            }
            if (entry.id === "lowest") {
              return (
                <span key={entry.id} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full border border-white bg-[#0F766E]"
                    aria-hidden="true"
                  />
                  <span>{entry.label}</span>
                </span>
              );
            }
            if (entry.id === "train") {
              return (
                <span key={entry.id} className="inline-flex items-center gap-1.5">
                  <span
                    className={`h-3 w-0 border-l-2 border-dashed ${
                      stats.trainPositionKind === "last-reported"
                        ? "border-[#B45309]"
                        : "border-[#1D4ED8]"
                    }`}
                    aria-hidden="true"
                  />
                  <span>{entry.label}</span>
                </span>
              );
            }
            return (
              <span key={entry.id} className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-0.5 bg-slate-400"
                  aria-hidden="true"
                />
                <span>{entry.label}</span>
              </span>
            );
          })}
        </div>

        <div
          role="tablist"
          aria-label="Elevation display mode"
          className="inline-flex shrink-0 self-start rounded-control border border-line-subtle bg-subtle p-0.5"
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
                id={`elevation-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls="elevation-profile-tabpanel"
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

      <div
        id="elevation-profile-tabpanel"
        role="tabpanel"
        aria-labelledby={`elevation-tab-${viewMode}`}
      >
      {viewMode === "table" ? (
        <div className="space-y-2.5">
          {stationAnchors.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setTableScope("samples")}
                aria-pressed={tableScope === "samples"}
                className={`inline-flex min-h-11 items-center rounded-control border px-2.5 py-1 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent sm:min-h-8 ${
                  tableScope === "samples"
                    ? "border-accent-border bg-accent-subtle text-accent"
                    : "border-line-subtle bg-surface text-ink-secondary hover:text-ink"
                }`}
              >
                Terrain samples ({interactiveSamples.length})
              </button>
              <button
                type="button"
                onClick={() => setTableScope("stations")}
                aria-pressed={tableScope === "stations"}
                className={`inline-flex min-h-11 items-center rounded-control border px-2.5 py-1 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent sm:min-h-8 ${
                  tableScope === "stations"
                    ? "border-accent-border bg-accent-subtle text-accent"
                    : "border-line-subtle bg-surface text-ink-secondary hover:text-ink"
                }`}
              >
                Station anchors ({stationAnchors.length})
              </button>
            </div>
          ) : null}

          <div className="max-h-72 overflow-auto rounded-control border border-line-subtle">
            {tableScope === "stations" && stationAnchors.length > 0 ? (
              <table className="w-full min-w-[480px] border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-subtle text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                  <tr className="border-b border-line-subtle">
                    <th className="px-3 py-2">Station</th>
                    <th className="px-3 py-2">Route distance</th>
                    <th className="px-3 py-2">Est. surface elev.</th>
                    <th className="px-3 py-2">Type</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle bg-surface tabular-nums">
                  {stationAnchors.map((anchor) => (
                    <tr key={anchor.key} className="hover:bg-subtle/60">
                      <td className="px-3 py-2 font-medium text-ink">
                        <span className="font-mono font-semibold">{anchor.stationCode}</span>{" "}
                        <span className="text-ink-secondary">{anchor.stationName}</span>
                      </td>
                      <td className="px-3 py-2 text-ink">
                        {anchor.chainageKm.toFixed(1)} km
                      </td>
                      <td className="px-3 py-2 font-semibold text-ink">
                        {anchor.elevationMeters !== null
                          ? `${anchor.elevationMeters} m`
                          : "Missing terrain data"}
                      </td>
                      <td className="px-3 py-2 text-ink-secondary">
                        {anchor.isHalt ? "Passenger halt" : "Pass-through"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full min-w-[520px] border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-subtle text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                  <tr className="border-b border-line-subtle">
                    <th className="px-3 py-2">Distance along route</th>
                    <th className="px-3 py-2">Terrain elev.</th>
                    <th className="px-3 py-2">Coordinates</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Map</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle bg-surface tabular-nums">
                  {interactiveSamples.map((sample) => (
                    <tr key={sample.index} className="hover:bg-subtle/60">
                      <td className="px-3 py-2 font-medium text-ink">
                        {sample.chainageKm.toFixed(1)} km
                      </td>
                      <td className="px-3 py-2 font-semibold text-ink">
                        {sample.elevationMeters !== null
                          ? `${sample.elevationMeters} m`
                          : "Missing elevation data"}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-ink-muted">
                        {sample.lat.toFixed(3)}, {sample.lng.toFixed(3)}
                      </td>
                      <td className="px-3 py-2 text-ink-secondary">
                        {sample.dataKind === "sampled" ? "Sampled" : "Missing"}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {onInspectOnMap ? (
                          <button
                            type="button"
                            onClick={() =>
                              onInspectOnMap({
                                index: sample.index,
                                lng: sample.lng,
                                lat: sample.lat,
                                chainageKm: sample.chainageKm,
                                elevationMeters: sample.elevationMeters,
                                isSimulated: profile.isSimulated,
                              })
                            }
                            className="inline-flex min-h-11 items-center gap-1 rounded-control border border-line-subtle bg-surface px-2.5 py-1 text-[11px] font-medium text-accent hover:border-accent-border hover:bg-accent-subtle sm:min-h-8 sm:px-2"
                          >
                            <MapPin className="h-3 w-3" aria-hidden="true" />
                            <span>Inspect</span>
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* 1:1 Responsive SVG Area Chart */}
          <div
            ref={chartContainerRef}
            className="relative w-full overflow-hidden rounded-control border border-line-subtle bg-subtle/40 py-1.5"
          >
            <svg
              width={svgWidth}
              height={svgHeight}
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              role="img"
              aria-label="Route terrain elevation profile chart"
              onClick={(e) => handlePointerOnSvg(e.clientX)}
              onMouseMove={(e) => {
                if (e.buttons === 0) {
                  handlePointerOnSvg(e.clientX);
                }
              }}
              className="block h-auto w-full cursor-crosshair select-none"
            >
              {/* Y Gridlines & Elevation Labels */}
              {yTicks.map((tick) => {
                const y = yForElevation(tick);
                const isSeaLevel = tick === 0;
                return (
                  <g key={`ey-${tick}`}>
                    <line
                      x1={padLeft}
                      x2={svgWidth - padRight}
                      y1={y}
                      y2={y}
                      stroke={isSeaLevel ? "#64748B" : "#E2E8F0"}
                      strokeWidth={isSeaLevel ? 1.2 : 1}
                      strokeDasharray={isSeaLevel ? undefined : "3 3"}
                    />
                    <text
                      x={padLeft - 6}
                      y={y + 4}
                      textAnchor="end"
                      fontSize={11}
                      className="fill-ink-muted font-mono"
                    >
                      {tick}m
                    </text>
                  </g>
                );
              })}

              {/* Interactive Station Anchor Ticks & Spaced Labels Along Plot Floor (DATA-3) */}
              {stationAnchors.map((anchor) => {
                const sx = xForKm(anchor.chainageKm);
                const isSelectedAnchor = selectedStationKey === anchor.key;
                const showCodeLabel = visibleStationKeys.has(anchor.key) || isSelectedAnchor;
                const anchorTip = `${anchor.stationName} (${anchor.stationCode}) · ${anchor.chainageKm.toFixed(1)} km · ${
                  anchor.elevationMeters !== null
                    ? `${anchor.elevationMeters} m est. surface`
                    : "Not sampled"
                }`;
                return (
                  <g
                    key={anchor.key}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      handleInspectStationAnchor(anchor);
                    }}
                    className="cursor-pointer"
                  >
                    <title>{anchorTip}</title>
                    <line
                      x1={sx}
                      x2={sx}
                      y1={isSelectedAnchor ? padTop : floorY - 7}
                      y2={floorY}
                      stroke={isSelectedAnchor ? "#1D4ED8" : anchor.isHalt ? "#64748B" : "#CBD5E1"}
                      strokeWidth={isSelectedAnchor ? 1.5 : anchor.isHalt ? 1.3 : 0.9}
                      strokeDasharray={isSelectedAnchor ? "2 2" : undefined}
                    />
                    {showCodeLabel ? (
                      <text
                        x={Math.max(padLeft + 14, Math.min(svgWidth - padRight - 14, sx))}
                        y={floorY + 21}
                        textAnchor="middle"
                        fontSize={9.5}
                        className={`font-mono ${
                          isSelectedAnchor ? "fill-accent font-semibold" : "fill-ink-secondary"
                        }`}
                      >
                        {anchor.stationCode}
                      </text>
                    ) : null}
                  </g>
                );
              })}

              {/* Continuous Area + Line Segments (broken across NoData & MultiLineString gaps) */}
              {runs.map((run, idx) => {
                if (run.points.length === 0) {
                  return null;
                }
                const linePts = run.points
                  .map((p) => `${xForKm(p.chainageKm).toFixed(1)},${yForElevation(p.elevationMeters!).toFixed(1)}`)
                  .join(" L ");
                const firstX = xForKm(run.points[0]!.chainageKm).toFixed(1);
                const lastX = xForKm(run.points[run.points.length - 1]!.chainageKm).toFixed(1);
                const areaPath = `M ${firstX},${floorY.toFixed(1)} L ${linePts} L ${lastX},${floorY.toFixed(1)} Z`;
                const strokePath = `M ${linePts}`;

                return (
                  <g key={`run-${idx}`}>
                    <path
                      d={areaPath}
                      fill={run.isCovered ? "rgba(29, 78, 216, 0.16)" : "rgba(100, 116, 139, 0.11)"}
                    />
                    <path
                      d={strokePath}
                      fill="none"
                      stroke={run.isCovered ? "#1D4ED8" : "#475569"}
                      strokeWidth={run.isCovered ? 2.2 : 1.75}
                      strokeDasharray={run.isCovered ? undefined : "4 3"}
                      strokeLinejoin="round"
                    />
                  </g>
                );
              })}

              {/* Missing elevation data: group consecutive null samples into dashed interval bars */}
              {(() => {
                const runs: { startKm: number; endKm: number; key: string }[] = [];
                let runStart: number | null = null;
                let runEnd: number | null = null;
                let runStartIdx: number | null = null;
                for (const s of interactiveSamples) {
                  if (s.elevationMeters === null) {
                    if (runStart === null) {
                      runStart = s.chainageKm;
                      runStartIdx = s.index;
                    }
                    runEnd = s.chainageKm;
                  } else if (runStart !== null && runEnd !== null) {
                    runs.push({ startKm: runStart, endKm: runEnd, key: `nd-${runStartIdx}` });
                    runStart = null;
                    runEnd = null;
                    runStartIdx = null;
                  }
                }
                if (runStart !== null && runEnd !== null) {
                  runs.push({ startKm: runStart, endKm: runEnd, key: `nd-${runStartIdx}` });
                }
                return runs.map((run) => {
                  const x1 = xForKm(run.startKm);
                  const x2 = xForKm(run.endKm);
                  const barWidth = Math.max(4, x2 - x1);
                  return (
                    <g key={run.key} pointerEvents="none">
                      <line
                        x1={x1}
                        x2={x1 + barWidth}
                        y1={floorY + 5}
                        y2={floorY + 5}
                        stroke="#D97706"
                        strokeWidth={2.5}
                        strokeDasharray="4 3"
                      />
                    </g>
                  );
                });
              })()}

              {/* Highest & Lowest Available Sampled Point Markers */}
              {stats.highestSample ? (
                <g pointerEvents="none">
                  <circle
                    cx={xForKm(stats.highestSample.chainageKm)}
                    cy={yForElevation(stats.highestSample.elevationMeters)}
                    r={4.5}
                    fill="#B45309"
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                  />
                </g>
              ) : null}

              {stats.lowestSample ? (
                <g pointerEvents="none">
                  <circle
                    cx={xForKm(stats.lowestSample.chainageKm)}
                    cy={yForElevation(stats.lowestSample.elevationMeters)}
                    r={4}
                    fill="#0F766E"
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                  />
                </g>
              ) : null}

              {/* Train Position Vertical Marker */}
              {stats.trainChainageKm !== null ? (
                <g pointerEvents="none">
                  <line
                    x1={xForKm(stats.trainChainageKm)}
                    x2={xForKm(stats.trainChainageKm)}
                    y1={padTop}
                    y2={floorY}
                    stroke={
                      stats.trainPositionKind === "last-reported"
                        ? "#B45309"
                        : "#1D4ED8"
                    }
                    strokeWidth={1.6}
                    strokeDasharray="3 2"
                  />
                  {stats.trainPositionElevationMeters !== null ? (
                    <circle
                      cx={xForKm(stats.trainChainageKm)}
                      cy={yForElevation(stats.trainPositionElevationMeters)}
                      r={5.5}
                      fill={
                        stats.trainPositionKind === "last-reported"
                          ? "#B45309"
                          : "#1D4ED8"
                      }
                      stroke="#FFFFFF"
                      strokeWidth={2}
                    />
                  ) : null}
                </g>
              ) : null}

              {/* Keyboard Focusable Inspection Points */}
              {interactiveSamples.map((s) => {
                const sx = xForKm(s.chainageKm);
                const sy =
                  s.elevationMeters !== null ? yForElevation(s.elevationMeters) : floorY + 9;
                const isSelected = activeSample?.index === s.index;
                return (
                  <g
                    key={`focus-${s.index}`}
                    role="button"
                    tabIndex={isSelected ? 0 : -1}
                    aria-label={`${s.chainageKm.toFixed(1)} km geometry distance, elevation ${
                      s.elevationMeters !== null ? `${s.elevationMeters} metres` : "missing elevation data"
                    }`}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowRight") {
                        e.preventDefault();
                        stepSample(1);
                      } else if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        stepSample(-1);
                      }
                    }}
                    className="focus:outline-none"
                  >
                    {isSelected ? (
                      <>
                        <line
                          x1={sx}
                          x2={sx}
                          y1={padTop}
                          y2={floorY}
                          stroke="#94A3B8"
                          strokeWidth={1}
                        />
                        <circle
                          cx={sx}
                          cy={sy}
                          r={6}
                          fill={s.elevationMeters !== null ? "#0F172A" : "#D97706"}
                          stroke="#FFFFFF"
                          strokeWidth={2}
                        />
                      </>
                    ) : null}
                  </g>
                );
              })}

              {/* Bottom X-axis Distance Labels (km along route) */}
              {xTicks.map((kmTick, idx) => (
                <text
                  key={`ex-${kmTick}`}
                  x={xForKm(kmTick)}
                  y={svgHeight - 10}
                  textAnchor={
                    idx === 0
                      ? "start"
                      : idx === xTicks.length - 1
                        ? "end"
                        : "middle"
                  }
                  fontSize={11}
                  className="fill-ink-muted font-mono"
                >
                  {kmTick} km
                </text>
              ))}

              {/* Clamped Active Pill */}
              {activeSample ? (
                (() => {
                  const ax = xForKm(activeSample.chainageKm);
                  const ay =
                    activeSample.elevationMeters !== null
                      ? yForElevation(activeSample.elevationMeters)
                      : floorY - 10;
                  const label =
                    activeSample.elevationMeters !== null
                      ? `${activeSample.chainageKm.toFixed(0)} km · ${activeSample.elevationMeters} m`
                      : `${activeSample.chainageKm.toFixed(0)} km · Missing`;
                  const pillW = Math.max(96, label.length * 7 + 16);
                  const pillX = Math.max(
                    padLeft,
                    Math.min(svgWidth - padRight - pillW, ax - pillW / 2)
                  );
                  const pillY = ay < padTop + 34 ? ay + 12 : ay - 30;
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

          {/* Interactive Sample Inspection Bar + Minimum 44x44px Mobile Controls */}
          {activeSample ? (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-col gap-2.5 rounded-control border border-line-subtle bg-subtle px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono font-semibold text-ink tabular-nums">
                    {activeSample.chainageKm.toFixed(1)} km
                  </span>
                  <span className="text-ink-muted">along route</span>
                  <span className="rounded-pill border border-line-subtle bg-surface px-2 py-0.5 font-semibold text-ink tabular-nums">
                    {activeSample.elevationMeters !== null
                      ? `${activeSample.elevationMeters} m terrain`
                      : "Missing elevation data"}
                  </span>
                  {trainPosLabel &&
                  stats.trainChainageKm !== null &&
                  Math.abs(stats.trainChainageKm - activeSample.chainageKm) <= 15 ? (
                    <span className="rounded-pill border border-accent-border bg-accent-subtle px-2 py-0.5 text-[10px] font-medium text-accent">
                      Near {trainPosLabel}
                    </span>
                  ) : null}
                </div>

                <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {selectedStationAnchor ? (
                    <span>
                      Station{" "}
                      <strong className="font-semibold text-ink">
                        {selectedStationAnchor.stationName} ({selectedStationAnchor.stationCode})
                      </strong>{" "}
                      · {selectedStationAnchor.chainageKm.toFixed(1)} km route distance ·{" "}
                      {selectedStationAnchor.elevationMeters !== null
                        ? `${selectedStationAnchor.elevationMeters} m surface est.`
                        : "Surface not sampled"}
                    </span>
                  ) : (
                    <>
                      Coord {activeSample.lat.toFixed(4)}°N, {activeSample.lng.toFixed(4)}°E
                      {stats.highestSample?.index === activeSample.index
                        ? " · Highest sampled terrain"
                        : stats.lowestSample?.index === activeSample.index
                          ? " · Lowest sampled terrain"
                          : ""}
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stepSample(-1)}
                  disabled={clampedActiveIndex <= 0}
                  aria-label="Previous elevation sample"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-control border border-line-subtle bg-surface text-ink-secondary transition-colors hover:bg-muted hover:text-ink disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:h-9 sm:w-9"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => stepSample(1)}
                  disabled={clampedActiveIndex >= samples.length - 1}
                  aria-label="Next elevation sample"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-control border border-line-subtle bg-surface text-ink-secondary transition-colors hover:bg-muted hover:text-ink disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:h-9 sm:w-9"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
                {onInspectOnMap ? (
                  <button
                    type="button"
                    onClick={() =>
                      onInspectOnMap({
                        index: activeSample.index,
                        lng: activeSample.lng,
                        lat: activeSample.lat,
                        chainageKm: activeSample.chainageKm,
                        elevationMeters: activeSample.elevationMeters,
                        isSimulated: profile.isSimulated,
                      })
                    }
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-accent-border bg-accent-subtle px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent-border/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9"
                  >
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Inspect on map</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Accessible Keyboard-Inspectable Station Terrain Anchors */}
          {visibleStationAnchors.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-medium text-ink-muted">Station terrain refs:</span>
              {visibleStationAnchors.map((anchor) => {
                const isActive = selectedStationKey === anchor.key;
                return (
                  <button
                    key={anchor.key}
                    type="button"
                    onClick={() => handleInspectStationAnchor(anchor)}
                    aria-pressed={isActive}
                    className={`inline-flex min-h-11 items-center gap-1 rounded-pill border px-2.5 py-1 font-mono transition-colors focus-visible:outline-2 focus-visible:outline-accent sm:min-h-7 ${
                      isActive
                        ? "border-accent-border bg-accent-subtle font-semibold text-accent"
                        : "border-line-subtle bg-surface text-ink-secondary hover:border-line hover:text-ink"
                    }`}
                  >
                    <span>{anchor.stationCode}</span>
                    <span className="text-ink-muted tabular-nums">
                      {anchor.elevationMeters !== null ? `${anchor.elevationMeters}m` : "N/A"}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      )}
      </div>
    </div>
  );
}
