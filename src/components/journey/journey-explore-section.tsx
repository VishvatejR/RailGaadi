"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Compass,
  ExternalLink,
  MapPin,
  RefreshCw,
} from "lucide-react";
import type {
  DiscoveredGeoFeature,
  DiscoveryFilterGroup,
  JourneyDiscoveryResponse,
} from "@/lib/discovery/types";
import type { TrainJourneyResponse } from "@/lib/railradar/types";
import { formatDiscoveryRelationBadge } from "@/lib/map/overlays";
import {
  DiscoveryCategoryIcon,
  getDiscoveryGroupLabel,
  OpenStreetMapAttribution,
} from "./discovery-attribution";

export { formatDiscoveryRelationBadge };

export interface JourneyExploreSectionProps {
  readonly journey: TrainJourneyResponse;
  readonly discovery: JourneyDiscoveryResponse | null;
  readonly featureEnabled?: boolean;
  readonly disabledReason?: string;
  readonly queuedSectionIndex: number | null;
  readonly isLoading: boolean;
  readonly errorMessage: string | null;
  readonly cooldownSeconds: number;
  readonly activeFilterGroup: DiscoveryFilterGroup;
  readonly onChangeFilterGroup: (group: DiscoveryFilterGroup) => void;
  readonly onSelectSectionIndex: (sectionIndex: number) => void;
  readonly onLoadDiscovery: (options?: {
    readonly forceRefresh?: boolean;
    readonly sectionIndex?: number;
  }) => void;
  readonly onInspectFeatureOnMap: (featureId: string) => void;
}

const FILTER_GROUPS: readonly DiscoveryFilterGroup[] = [
  "all",
  "nature",
  "landmarks",
  "railway",
  "cities",
];

const CARDS_PER_PAGE = 6;

function formatJourneyStatusPill(status: DiscoveredGeoFeature["journeyStatus"]): {
  readonly label: string;
  readonly classes: string;
} {
  switch (status) {
    case "near-train":
      return {
        label: "Near train",
        classes: "border-accent-border bg-accent-subtle text-accent",
      };
    case "ahead":
      return {
        label: "Ahead",
        classes: "border-emerald-200 bg-emerald-50 text-emerald-800",
      };
    case "passed":
      return {
        label: "Passed",
        classes: "border-line-subtle bg-subtle text-ink-muted",
      };
    case "unknown":
    default:
      return {
        label: "Position unknown",
        classes: "border-warning-border bg-warning-bg text-warning-text",
      };
  }
}

function formatDistanceLabel(feat: DiscoveredGeoFeature): string {
  const km = feat.routeAssociation.distanceFromRouteKm;
  if (
    km < 0.08 &&
    (feat.routeAssociation.isAlignmentVerified ||
      feat.routeAssociation.relation === "crosses-route")
  ) {
    return feat.routeAssociation.relation === "crosses-route"
      ? "Intersects mapped route"
      : "Along the railway route";
  }
  return `${km.toFixed(1)} km away`;
}

/**
 * Interactive Explore Geographical Discovery workspace inside Companion.
 * Explicitly user-triggered, never auto-queries Overpass on telemetry or section-selector
 * changes, enforces section-consistent results, and clearly labels simulated fixtures.
 */
export function JourneyExploreSection({
  journey,
  discovery,
  featureEnabled = false,
  disabledReason,
  queuedSectionIndex,
  isLoading,
  errorMessage,
  cooldownSeconds,
  activeFilterGroup,
  onChangeFilterGroup,
  onSelectSectionIndex,
  onLoadDiscovery,
  onInspectFeatureOnMap,
}: JourneyExploreSectionProps) {
  const [currentPage, setCurrentPage] = useState(1);

  const hasValidTrack = Boolean(
    journey.routeGeometry?.hasValidTrackGeometry &&
      !journey.routeGeometry.hasSchematicFallback
  );
  const isCancelled = journey.status === "cancelled";

  const filteredFeatures = useMemo(() => {
    if (!discovery) {
      return [];
    }
    if (activeFilterGroup === "all") {
      return discovery.features;
    }
    return discovery.features.filter((f) => f.filterGroup === activeFilterGroup);
  }, [discovery, activeFilterGroup]);

  const totalPages = Math.max(1, Math.ceil(filteredFeatures.length / CARDS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const pageFeatures = filteredFeatures.slice(
    (safePage - 1) * CARDS_PER_PAGE,
    safePage * CARDS_PER_PAGE
  );

  // Initial Empty / Explicit Trigger State (zero automatic Overpass fetches)
  if (!discovery && !isLoading) {
    return (
      <section aria-labelledby="explore-heading" className="space-y-4">
        <div className="rounded-panel border border-line-subtle bg-surface p-5 shadow-control">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="explore-heading"
                  className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
                >
                  Explore Along Your Route
                </h2>
                <span className="rounded-pill border border-line-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                  {journey.isDemo ? "Simulated corridor · On-demand" : "OpenStreetMap · On-demand"}
                </span>
              </div>
              <p className="max-w-2xl text-xs leading-relaxed text-ink-secondary">
                {!hasValidTrack
                  ? "Validated track geometry is unavailable for this journey. Synthetic station-only connectors are not queried against corridor datasets."
                  : journey.isDemo
                    ? "Inspect synthetic rivers, peaks, bridges, monuments, and towns aligned along the curated corridor section (no live OpenStreetMap / Overpass requests)."
                    : isCancelled
                      ? "Discover rivers, streams, peaks, ghats, bridges, tunnels, landmarks, and towns near the scheduled railway section."
                      : "Discover notable rivers, mountains, passes, railway bridges, tunnels, monuments, and towns near the active route section."}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onLoadDiscovery()}
              disabled={!featureEnabled || !hasValidTrack || cooldownSeconds > 0}
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-control bg-accent px-4 py-2 text-xs font-semibold text-white transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Compass className="h-4 w-4" aria-hidden="true" />
              <span>
                {!featureEnabled
                  ? "Explore disabled"
                  : !hasValidTrack
                    ? "Track geometry required"
                    : cooldownSeconds > 0
                      ? `Wait ${cooldownSeconds}s`
                      : "Discover along route"}
              </span>
            </button>
          </div>

          {!featureEnabled ? (
            <div
              role="status"
              className="mt-4 rounded-control border border-line-subtle bg-subtle px-3.5 py-2.5 text-xs text-ink-secondary"
            >
              {disabledReason ??
                "Geographical discovery is disabled in this deployment."}
            </div>
          ) : null}

          {errorMessage ? (
            <div
              role="alert"
              className="mt-4 flex flex-col gap-2 rounded-control border border-danger-border bg-danger-bg px-3.5 py-2.5 text-xs text-danger-text sm:flex-row sm:items-center sm:justify-between"
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => onLoadDiscovery()}
                disabled={!hasValidTrack || cooldownSeconds > 0}
                className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-control border border-danger-border bg-surface px-3 py-1.5 font-medium text-danger-text hover:bg-subtle disabled:opacity-50 sm:min-h-9"
              >
                {cooldownSeconds > 0 ? `Retry in ${cooldownSeconds}s` : "Retry"}
              </button>
            </div>
          ) : null}

          <div className="mt-4 border-t border-line-subtle pt-3">
            {journey.isDemo ? (
              <p className="text-[11px] text-ink-muted">
                Simulated corridor geography fixture — synthetic waypoints (not supplied by OpenStreetMap / Overpass).
              </p>
            ) : (
              <OpenStreetMapAttribution />
            )}
          </div>
        </div>
      </section>
    );
  }

  // Loading Skeleton
  if (isLoading && !discovery) {
    return (
      <section aria-labelledby="explore-heading" className="space-y-4">
        <div className="rounded-panel border border-line-subtle bg-surface p-5 shadow-control">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="h-5 w-56 animate-pulse rounded bg-muted" />
              <div className="h-3.5 w-80 max-w-full animate-pulse rounded bg-subtle" />
            </div>
            <div className="h-10 w-32 animate-pulse rounded-control bg-muted" />
          </div>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="h-36 animate-pulse rounded-panel border border-line-subtle bg-subtle" />
            <div className="h-36 animate-pulse rounded-panel border border-line-subtle bg-subtle" />
            <div className="h-36 animate-pulse rounded-panel border border-line-subtle bg-subtle" />
          </div>
        </div>
      </section>
    );
  }

  if (!discovery) {
    return null;
  }

  const cov = discovery.coverage;
  const selectorValue =
    queuedSectionIndex !== null ? queuedSectionIndex : cov.activeSectionIndex;
  const hasQueuedUncachedSection =
    queuedSectionIndex !== null && queuedSectionIndex !== cov.activeSectionIndex;
  const queuedSectionObj = hasQueuedUncachedSection
    ? cov.sections.find((s) => s.index === queuedSectionIndex) ?? null
    : null;

  return (
    <section aria-labelledby="explore-heading" className="space-y-4">
      {/* Header + Bounded Section Selector + Explicit Load Controls */}
      <div className="rounded-panel border border-line-subtle bg-surface p-4 shadow-control sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="explore-heading"
                className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
              >
                Explore along route section
              </h2>
              {discovery.isSimulated ? (
                <span className="rounded-pill border border-warning-border bg-warning-bg px-2 py-0.5 text-[11px] font-medium text-warning-text">
                  Synthetic fixture
                </span>
              ) : discovery.isMixedVerification ? (
                <span className="rounded-pill border border-warning-border bg-warning-bg px-2 py-0.5 text-[11px] font-medium text-warning-text">
                  Real OpenStreetMap · Test rail geometry
                </span>
              ) : (
                <span className="rounded-pill border border-accent-border bg-accent-subtle px-2 py-0.5 text-[11px] font-medium text-accent">
                  {discovery.cached ? "Cached OSM section" : "Overpass API"}
                </span>
              )}
            </div>
            <p className="text-xs text-ink-secondary tabular-nums">
              Explored section:{" "}
              <span className="font-semibold text-ink">
                {cov.coveredStartKm.toFixed(1)}–{cov.coveredEndKm.toFixed(1)} km
              </span>{" "}
              ({cov.queriedLengthKm.toFixed(1)} km of {cov.totalRouteLengthKm.toFixed(0)} km route)
              {" · "}
              {discovery.categoryCounts.all} features mapped
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cov.sections.length > 1 ? (
              <label className="flex items-center gap-1.5 text-xs text-ink-secondary">
                <span className="sr-only">Route section selector</span>
                <select
                  aria-label="Route section selector"
                  value={selectorValue}
                  disabled={isLoading}
                  onChange={(e) => {
                    setCurrentPage(1);
                    onSelectSectionIndex(Number.parseInt(e.target.value, 10));
                  }}
                  className="min-h-11 max-w-full rounded-control border border-line-subtle bg-surface px-2.5 text-xs font-medium text-ink focus-visible:outline-2 focus-visible:outline-accent sm:min-h-9"
                >
                  {cov.sections.map((sec) => (
                    <option key={sec.index} value={sec.index}>
                      {sec.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <button
              type="button"
              onClick={() => {
                if (discovery.isSimulated && !hasQueuedUncachedSection) {
                  return;
                }
                onLoadDiscovery({
                  forceRefresh: !hasQueuedUncachedSection,
                  sectionIndex: selectorValue,
                });
              }}
              disabled={
                isLoading ||
                (discovery.isSimulated && !hasQueuedUncachedSection) ||
                (!hasQueuedUncachedSection && !discovery.isSimulated && cooldownSeconds > 0)
              }
              title={
                discovery.isSimulated && !hasQueuedUncachedSection
                  ? "Simulated demo fixture data is static; switch sections above to inspect another corridor slice."
                  : undefined
              }
              className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-control px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9 ${
                hasQueuedUncachedSection
                  ? "bg-accent text-white hover:bg-accent-hover"
                  : "border border-line-subtle bg-surface text-ink hover:border-line hover:bg-subtle"
              }`}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>
                {hasQueuedUncachedSection
                  ? "Load selected section"
                  : discovery.isSimulated
                    ? "Static fixture"
                    : cooldownSeconds > 0
                      ? `Cooldown ${cooldownSeconds}s`
                      : "Refresh section"}
              </span>
            </button>
          </div>
        </div>

        {/* Explicit notice when user picks another uncached section (never auto-fetches) */}
        {queuedSectionObj ? (
          <div
            role="status"
            className="mt-3 flex flex-col gap-2 rounded-control border border-accent-border bg-accent-subtle px-3.5 py-2.5 text-xs text-ink sm:flex-row sm:items-center sm:justify-between"
          >
            <span>
              Selected <span className="font-semibold">{queuedSectionObj.label}</span> is not loaded yet. Click{" "}
              <span className="font-semibold">Load selected section</span> to inspect it; currently showing{" "}
              {cov.coveredStartKm.toFixed(1)}–{cov.coveredEndKm.toFixed(1)} km.
            </span>
            <button
              type="button"
              onClick={() => onLoadDiscovery({ sectionIndex: queuedSectionObj.index })}
              disabled={isLoading}
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-control bg-accent px-3 py-1.5 font-semibold text-white hover:bg-accent-hover disabled:opacity-60 sm:min-h-8"
            >
              Load section
            </button>
          </div>
        ) : null}

        {/* Independent test geometry disclosure for real-OSM verification */}
        {discovery.testGeometryNote ? (
          <div
            role="status"
            className="mt-3 flex items-start gap-2.5 rounded-control border border-accent-border bg-accent-subtle px-3.5 py-2.5 text-xs text-ink"
          >
            <Compass className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <p>{discovery.testGeometryNote}</p>
          </div>
        ) : null}

        {/* Partial / Truncation / Uncertain Telemetry Disclosure Banner */}
        {cov.isPartialOrTruncated ||
        cov.remarks.length > 0 ||
        cov.telemetryBasis !== "reliable" ? (
          <div
            role="status"
            className="mt-3 flex items-start gap-2.5 rounded-control border border-warning-border bg-warning-bg px-3.5 py-2.5 text-xs text-warning-text"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              {cov.remarks.map((rem, idx) => (
                <p key={idx}>{rem}</p>
              ))}
              {cov.telemetryBasis !== "reliable" ? (
                <p>
                  Live train updates are{" "}
                  {cov.telemetryBasis === "stale-or-uncertain"
                    ? "stale or uncertain"
                    : "unavailable"}{" "}
                  — relative ahead/passed tags are marked{" "}
                  <span className="font-semibold">Position unknown</span>.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {errorMessage ? (
          <div
            role="alert"
            className="mt-3 rounded-control border border-danger-border bg-danger-bg px-3.5 py-2.5 text-xs text-danger-text"
          >
            {errorMessage}
          </div>
        ) : null}

        {/* Category Filters */}
        <div
          role="group"
          aria-label="Filter discovered features by category"
          className="mt-4 flex flex-wrap gap-2"
        >
          {FILTER_GROUPS.map((group) => {
            const count = discovery.categoryCounts[group];
            const isSelected = activeFilterGroup === group;
            return (
              <button
                key={group}
                type="button"
                aria-pressed={isSelected}
                onClick={() => {
                  setCurrentPage(1);
                  onChangeFilterGroup(group);
                }}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-pill border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9 ${
                  isSelected
                    ? "border-accent bg-accent text-white"
                    : "border-line-subtle bg-subtle text-ink-secondary hover:border-line hover:text-ink"
                }`}
              >
                <span>{getDiscoveryGroupLabel(group)}</span>
                <span
                  className={`rounded-pill px-1.5 py-0.5 text-[10px] tabular-nums ${
                    isSelected ? "bg-white/20 text-white" : "bg-surface text-ink-muted"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty Result State */}
      {filteredFeatures.length === 0 ? (
        <div className="rounded-panel border border-line-subtle bg-surface p-6 text-center shadow-control">
          <p className="text-sm font-medium text-ink">
            No {discovery.isSimulated ? "simulated corridor" : "mapped OpenStreetMap"} features in this category for {cov.coveredStartKm.toFixed(1)}–{cov.coveredEndKm.toFixed(1)} km
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            {discovery.categoryCounts.all === 0
              ? "The bounded section query completed cleanly with zero mapped features matching the active tags."
              : "Switch back to All categories or load another section along the route."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Feature Grid */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {pageFeatures.map((feat) => {
              const statusPill = formatJourneyStatusPill(feat.journeyStatus);
              return (
                <article
                  key={feat.id}
                  className="flex flex-col justify-between rounded-panel border border-line-subtle bg-surface p-4 shadow-control"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-line-subtle bg-subtle">
                          <DiscoveryCategoryIcon category={feat.category} />
                        </span>
                        <div className="min-w-0">
                          <p className="text-[11px] font-medium text-ink-muted">
                            {feat.categoryLabel}
                          </p>
                          <h3 className="truncate text-sm font-semibold text-ink">
                            {feat.displayName}
                          </h3>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-pill border px-2 py-0.5 text-[10px] font-medium ${statusPill.classes}`}
                      >
                        {statusPill.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {feat.isSimulated ? (
                        <span className="rounded border border-warning-border bg-warning-bg px-1.5 py-0.5 font-medium text-warning-text">
                          Synthetic fixture
                        </span>
                      ) : null}
                      <span className="rounded border border-line-subtle bg-subtle px-1.5 py-0.5 font-medium text-ink-secondary">
                        {formatDiscoveryRelationBadge(feat)}
                      </span>
                      <span className="text-ink-secondary tabular-nums">
                        {formatDistanceLabel(feat)}
                      </span>
                      {feat.elevationMeters !== null ? (
                        <span className="text-ink-muted tabular-nums">
                          · {feat.elevationMeters} m elev
                        </span>
                      ) : null}
                    </div>

                    <div className="space-y-1 rounded-control border border-line-subtle bg-subtle px-3 py-2 text-[11px] text-ink-secondary tabular-nums">
                      <p>
                        Distance along route:{" "}
                        <span className="font-semibold text-ink">
                          {feat.routeAssociation.nearestChainageKm.toFixed(1)} km
                        </span>
                        {feat.routeAssociation.nearestStationCode ? (
                          <span>
                            {" "}
                            · Near {feat.routeAssociation.nearestStationCode} (
                            {feat.routeAssociation.nearestStationName})
                          </span>
                        ) : null}
                      </p>
                      {feat.routeAssociation.districtName ||
                      feat.facts.population !== null ||
                      feat.facts.lengthMeters !== null ? (
                        <p className="text-ink-muted">
                          {[
                            feat.routeAssociation.districtName
                              ? `District: ${feat.routeAssociation.districtName}`
                              : null,
                            feat.facts.population !== null
                              ? `Pop. ${feat.facts.population.toLocaleString("en-IN")}`
                              : null,
                            feat.facts.lengthMeters !== null
                              ? `Length ~${feat.facts.lengthMeters} m`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3">
                    <button
                      type="button"
                      onClick={() => onInspectFeatureOnMap(feat.id)}
                      className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-control border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-subtle focus-visible:outline-2 focus-visible:outline-accent sm:min-h-9"
                    >
                      <MapPin className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                      <span>Show on map</span>
                    </button>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {feat.facts.wikipediaUrl ? (
                        <a
                          href={feat.facts.wikipediaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-9 items-center gap-1 font-medium text-ink-secondary hover:text-ink underline underline-offset-2"
                        >
                          <span>Wikipedia</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      ) : null}
                      {!feat.isSimulated && feat.osmUrl ? (
                        <a
                          href={feat.osmUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-9 items-center gap-1 font-medium text-accent hover:text-accent-hover underline underline-offset-2"
                        >
                          <span>OSM</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="text-[11px] text-ink-muted">
                          Simulated fixture ID
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Pagination */}
          {totalPages > 1 ? (
            <div className="flex items-center justify-between rounded-panel border border-line-subtle bg-surface px-4 py-2.5 text-xs text-ink-secondary">
              <span className="tabular-nums">
                Page {safePage} of {totalPages} · {filteredFeatures.length} features
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={safePage <= 1}
                  aria-label="Previous explore page"
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control border border-line-subtle bg-subtle hover:border-line disabled:opacity-40 sm:min-h-8 sm:min-w-8"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safePage >= totalPages}
                  aria-label="Next explore page"
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control border border-line-subtle bg-subtle hover:border-line disabled:opacity-40 sm:min-h-8 sm:min-w-8"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Attribution Footer: OpenStreetMap ODbL credit ONLY for genuine OSM data */}
      <div className="flex flex-col gap-1.5 rounded-panel border border-line-subtle bg-subtle px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        {discovery.isSimulated ? (
          <p className="text-[11px] text-ink-muted">
            Simulated corridor geography fixture — synthetic waypoints (not supplied by OpenStreetMap / Overpass).
          </p>
        ) : (
          <OpenStreetMapAttribution />
        )}
      </div>
    </section>
  );
}
