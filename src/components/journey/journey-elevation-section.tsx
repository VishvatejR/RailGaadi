"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Mountain,
  RefreshCw,
} from "lucide-react";
import type {
  ElevationErrorCode,
  ElevationProfileResponse,
  SelectedElevationMapSample,
} from "@/lib/elevation/types";
import type { TrainJourneyResponse } from "@/lib/railradar/types";
import { JourneyElevationChart } from "./journey-elevation-chart";

interface JourneyElevationSectionProps {
  readonly journey: TrainJourneyResponse;
  readonly demoScenario?: string | null;
  readonly featureEnabled?: boolean;
  readonly disabledReason?: string;
  readonly selectedMapSample?: SelectedElevationMapSample | null;
  readonly onInspectOnMap?: (sample: SelectedElevationMapSample) => void;
}

interface ElevationErrorState {
  readonly code: ElevationErrorCode | "NETWORK_ERROR";
  readonly message: string;
}

function isNonRetryableError(code: ElevationErrorState["code"]): boolean {
  return (
    code === "MISSING_GEOMETRY" ||
    code === "COMMERCIAL_DISABLED" ||
    code === "MISSING_CREDENTIALS" ||
    code === "PROVIDER_AUTH_ERROR" ||
    code === "PROVIDER_QUOTA_EXCEEDED" ||
    code === "BUDGET_EXCEEDED" ||
    code === "MEMORY_BUDGET_EXCEEDED" ||
    code === "NODATA_ONLY"
  );
}

/**
 * Independent, user-initiated terrain elevation profile panel rendered inside Insights.
 * Never downloads DEM data automatically when a journey page loads, and failures never
 * impact core train status, timeline, or railway maps.
 */
export function JourneyElevationSection({
  journey,
  demoScenario = null,
  featureEnabled = false,
  disabledReason,
  selectedMapSample,
  onInspectOnMap,
}: JourneyElevationSectionProps) {
  const [profile, setProfile] = useState<ElevationProfileResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<ElevationErrorState | null>(null);

  const hasValidTrackGeometry = Boolean(
    journey.routeGeometry?.hasValidTrackGeometry &&
      journey.routeGeometry?.scheduledRoute
  );

  async function handleGenerateProfile() {
    if (isLoading || !hasValidTrackGeometry || (!featureEnabled && !demoScenario)) {
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const sp = new URLSearchParams({ date: journey.departureDate });
      if (demoScenario) {
        sp.set("demo", demoScenario);
      }

      const res = await fetch(
        `/api/trains/${encodeURIComponent(journey.trainNumber)}/elevation?${sp.toString()}`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
        }
      );

      const payload: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        if (
          payload &&
          typeof payload === "object" &&
          "error" in payload &&
          typeof (payload as Record<string, unknown>).error === "object" &&
          (payload as Record<string, unknown>).error !== null
        ) {
          const errObj = (payload as { error: Record<string, unknown> }).error;
          setError({
            code:
              (typeof errObj.code === "string"
                ? errObj.code
                : "PROVIDER_ERROR") as ElevationErrorState["code"],
            message:
              typeof errObj.message === "string"
                ? errObj.message
                : "Unable to generate terrain elevation profile right now.",
          });
          return;
        }

        setError({
          code: "PROVIDER_ERROR",
          message: "Unable to generate terrain elevation profile right now.",
        });
        return;
      }

      setProfile(payload as ElevationProfileResponse);
    } catch {
      setError({
        code: "NETWORK_ERROR",
        message: "Network request failed while fetching elevation profile.",
      });
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <section
      aria-labelledby="terrain-elevation-heading"
      className="rounded-panel border border-line-subtle bg-surface p-3.5 shadow-control sm:p-5"
    >
      <div className="flex flex-col gap-3 border-b border-line-subtle pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <div className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-line-subtle bg-subtle text-ink-muted">
            <Mountain className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3
                id="terrain-elevation-heading"
                className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
              >
                Terrain elevation profile
              </h3>
              {profile?.isSimulated ? (
                <span className="rounded-pill border border-warning-border bg-warning-bg px-2 py-0.5 text-[10px] font-medium text-warning-text">
                  Simulated demo
                </span>
              ) : null}
              {profile?.cached ? (
                <span className="rounded-pill border border-line-subtle bg-subtle px-2 py-0.5 text-[10px] font-medium text-ink-muted">
                  Cached
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-ink-muted">
              Sampled terrain elevation along the railway route. Actual track elevation may
              differ, particularly at bridges and tunnels.
            </p>
          </div>
        </div>

        {!profile && !isLoading && (featureEnabled || Boolean(demoScenario)) ? (
          <button
            type="button"
            disabled={!hasValidTrackGeometry}
            onClick={handleGenerateProfile}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-control bg-accent px-3.5 py-2 text-xs font-medium text-white transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9"
          >
            <Mountain className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Generate elevation profile</span>
          </button>
        ) : null}
      </div>

      {/* State 0: Feature Disabled by Deployment Policy */}
      {!featureEnabled && !demoScenario && !profile ? (
        <div className="py-5 text-xs text-ink-secondary">
          <p className="font-medium text-ink">
            Terrain elevation profiling is unavailable in this deployment
          </p>
          <p className="mt-1 leading-relaxed">
            {disabledReason ??
              "Elevation profiling is disabled pending commercial licensing approval and durable quota enforcement."}
          </p>
        </div>
      ) : null}

      {/* State 1: Missing Railway Track Geometry */}
      {(featureEnabled || Boolean(demoScenario)) && !hasValidTrackGeometry ? (
        <div className="py-5 text-xs text-ink-secondary">
          <p className="font-medium text-ink">
            Elevation profile unavailable without railway geometry
          </p>
          <p className="mt-1">
            This journey currently has only station-to-station schematic connectors. Actual
            OpenTopography elevation sampling requires validated GeoJSON railway corridor
            geometry.
          </p>
        </div>
      ) : null}

      {/* State 2: Not Yet Generated (Explicit User Opt-In) */}
      {(featureEnabled || Boolean(demoScenario)) &&
      hasValidTrackGeometry &&
      !profile &&
      !isLoading &&
      !error ? (
        <div className="py-5 text-xs text-ink-secondary">
          <p className="font-medium text-ink">Ready to generate terrain profile on demand</p>
          <p className="mt-1 leading-relaxed">
            Elevation requests are triggered only when you choose{" "}
            <strong className="font-medium text-ink">Generate elevation profile</strong>,
            avoiding automatic terrain data downloads for every train lookup.
            {demoScenario
              ? " Demo mode uses deterministic simulated terrain locally with zero OpenTopography requests."
              : " Uses OpenTopography Copernicus GLO-90 (~90 m, EGM2008) over bounded route geometry cells."}
          </p>
        </div>
      ) : null}

      {/* State 3: Loading Skeleton */}
      {isLoading ? (
        <div role="status" aria-label="Generating elevation profile" className="space-y-3 py-5">
          <p className="text-xs font-medium text-ink-secondary">
            Sampling terrain elevation along corridor geometry...
          </p>
          <div className="h-44 w-full animate-pulse rounded-control bg-subtle motion-reduce:animate-none" />
        </div>
      ) : null}

      {/* State 4: Structured Error States */}
      {!isLoading && error ? (
        <div
          role="alert"
          className="mt-4 rounded-control border border-warning-border bg-warning-bg p-3.5 text-xs text-warning-text"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {error.code === "JOURNEY_GEOMETRY_EXPIRED"
                  ? "Reload journey to refresh route geometry"
                  : error.code === "COMMERCIAL_DISABLED"
                    ? "Commercial elevation access disabled"
                    : "Unable to generate elevation profile"}
              </p>
              <p className="mt-1 leading-relaxed">{error.message}</p>

              <div className="mt-3 flex flex-wrap gap-2">
                {error.code === "JOURNEY_GEOMETRY_EXPIRED" ? (
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-line bg-surface px-3 py-1.5 font-medium text-ink hover:bg-muted"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reload journey</span>
                  </button>
                ) : !isNonRetryableError(error.code) ? (
                  <button
                    type="button"
                    onClick={handleGenerateProfile}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-line bg-surface px-3 py-1.5 font-medium text-ink hover:bg-muted"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Try again</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* State 5: Loaded Profile (Full or Partial NoData Coverage) */}
      {!isLoading && profile ? (
        <div className="mt-4 space-y-4">
          {/* Partial Coverage & Simulation Notices */}
          {(profile.isPartial || profile.stats.isSubstantiallyIncomplete) ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-control border border-warning-border bg-warning-bg px-3.5 py-2.5 text-xs text-warning-text"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p>
                {profile.stats.isSubstantiallyIncomplete
                  ? `Substantially incomplete elevation coverage (${profile.stats.coveragePercent ?? 0}% of sampled points). Shown extremes reflect available samples only, not a definitive route-wide maximum.`
                  : `Partial elevation coverage (${profile.stats.coveragePercent ?? 0}% of sampled points): ${profile.stats.missingSampleCount} sampled locations have missing elevation data and are shown as chart gaps. Shown extremes reflect available samples only.`}
              </p>
            </div>
          ) : null}

          {/* Elevation Statistics Grid */}
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-control border border-line-subtle bg-line-subtle sm:grid-cols-3 lg:grid-cols-6">
            <div className="bg-surface px-3 py-2.5">
              <p className="text-[11px] text-ink-muted">Train position terrain</p>
              <p className="mt-0.5 text-sm font-semibold text-ink tabular-nums">
                {profile.stats.trainPositionElevationMeters !== null
                  ? `${profile.stats.trainPositionElevationMeters} m`
                  : "Unavailable"}
              </p>
              <p className="mt-0.5 truncate text-[10px] text-ink-secondary">
                {profile.stats.trainPositionKind === "provider-reported"
                  ? "Reported position"
                  : profile.stats.trainPositionKind === "estimated"
                    ? "Estimated position"
                    : profile.stats.trainPositionKind === "last-reported"
                      ? "Last reported (stale)"
                      : profile.stats.trainPositionKind === "completed"
                        ? "Destination arrived"
                        : "Position unavailable"}
              </p>
            </div>

            <div className="bg-surface px-3 py-2.5">
              <p className="text-[11px] text-ink-muted">
                {profile.isPartial || profile.stats.isSubstantiallyIncomplete
                  ? "Highest available sample"
                  : "Highest sampled"}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-ink tabular-nums">
                {profile.stats.highestSample
                  ? `${profile.stats.highestSample.elevationMeters} m`
                  : "Unavailable"}
              </p>
              <p className="mt-0.5 truncate text-[10px] text-ink-secondary tabular-nums">
                {profile.stats.highestSample
                  ? `At ${profile.stats.highestSample.chainageKm.toFixed(0)} km${
                      profile.isPartial || profile.stats.isSubstantiallyIncomplete
                        ? " · available sample only"
                        : " along route"
                    }`
                  : "No valid samples"}
              </p>
            </div>

            <div className="bg-surface px-3 py-2.5">
              <p className="text-[11px] text-ink-muted">
                {profile.isPartial || profile.stats.isSubstantiallyIncomplete
                  ? "Lowest available sample"
                  : "Lowest sampled"}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-ink tabular-nums">
                {profile.stats.lowestSample
                  ? `${profile.stats.lowestSample.elevationMeters} m`
                  : "Unavailable"}
              </p>
              <p className="mt-0.5 truncate text-[10px] text-ink-secondary tabular-nums">
                {profile.stats.lowestSample
                  ? `At ${profile.stats.lowestSample.chainageKm.toFixed(0)} km${
                      profile.isPartial || profile.stats.isSubstantiallyIncomplete
                        ? " · available sample only"
                        : " along route"
                    }`
                  : "No valid samples"}
              </p>
            </div>

            <div className="bg-surface px-3 py-2.5">
              <p className="text-[11px] text-ink-muted">Highest terrain passed / ahead</p>
              <p className="mt-0.5 text-sm font-semibold text-ink tabular-nums">
                {profile.stats.highestCoveredElevationMeters !== null
                  ? `${profile.stats.highestCoveredElevationMeters} m`
                  : "N/A"}{" "}
                /{" "}
                {profile.stats.highestRemainingElevationMeters !== null
                  ? `${profile.stats.highestRemainingElevationMeters} m`
                  : "N/A"}
              </p>
              <p className="mt-0.5 truncate text-[10px] text-ink-secondary">
                {profile.stats.isSubstantiallyIncomplete
                  ? "Withheld (<50% coverage)"
                  : "Highest sampled passed vs ahead"}
              </p>
            </div>

            <div className="bg-surface px-3 py-2.5">
              <p className="text-[11px] text-ink-muted">Origin → Dest delta</p>
              <p className="mt-0.5 text-sm font-semibold text-ink tabular-nums">
                {profile.stats.originDestinationDeltaMeters !== null
                  ? `${
                      profile.stats.originDestinationDeltaMeters > 0 ? "+" : ""
                    }${profile.stats.originDestinationDeltaMeters} m`
                  : "Unavailable"}
              </p>
              <p className="mt-0.5 truncate text-[10px] text-ink-secondary tabular-nums">
                {profile.stats.originElevationMeters !== null &&
                profile.stats.destinationElevationMeters !== null
                  ? `${profile.stats.originElevationMeters}m → ${profile.stats.destinationElevationMeters}m`
                  : "Endpoint terrain delta"}
              </p>
            </div>

            <div className="bg-surface px-3 py-2.5">
              <p className="text-[11px] text-ink-muted">Sample coverage</p>
              <p className="mt-0.5 text-sm font-semibold text-ink tabular-nums">
                {profile.stats.coveragePercent !== null
                  ? `${profile.stats.coveragePercent}%`
                  : "Unavailable"}
              </p>
              <p className="mt-0.5 truncate text-[10px] text-ink-secondary tabular-nums">
                {profile.stats.validSampleCount} / {profile.stats.sampleCount} samples ·{" "}
                {profile.stats.totalGeometryKm} km route
              </p>
            </div>
          </div>

          {/* Interactive SVG Area Chart */}
          <JourneyElevationChart
            profile={profile}
            selectedMapSample={selectedMapSample}
            onInspectOnMap={onInspectOnMap}
          />

          {/* Dataset Provenance & Attribution */}
          <div className="flex flex-col gap-1.5 border-t border-line-subtle pt-3 text-[11px] text-ink-muted">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <p className="tabular-nums">
                {profile.datasetLabel} · {profile.resolutionApproxLabel} ·{" "}
                {profile.samplingIntervalKm.toFixed(1)} km interval ({profile.samplingMethod})
                · {profile.verticalDatum}
              </p>
              {!profile.isSimulated ? (
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <a
                    href="https://portal.opentopography.org/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-ink underline underline-offset-2 hover:text-accent"
                  >
                    OpenTopography
                  </a>
                  <a
                    href="https://doi.org/10.5069/G9028PQB"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-ink underline underline-offset-2 hover:text-accent"
                  >
                    COP90 DOI
                  </a>
                </div>
              ) : null}
            </div>
            <p className="leading-relaxed">{profile.attribution}</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
