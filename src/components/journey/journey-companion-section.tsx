"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CloudRain,
  CloudSun,
  Compass,
  Droplets,
  Eye,
  Gauge,
  MapPin,
  RefreshCw,
  Thermometer,
  Wind,
} from "lucide-react";
import { formatIstTime, formatIstTimestampFull } from "@/lib/railradar/dates";
import type { TrainJourneyResponse } from "@/lib/railradar/types";
import {
  formatWeatherConditionLabel,
  formatWindDirectionCompass,
} from "@/lib/weather/conditions";
import type {
  JourneyWeatherResponse,
  StationWeatherForecastItem,
} from "@/lib/weather/types";
import {
  OpenWeatherAttribution,
  WeatherConditionIcon,
} from "./weather-condition-icon";

export interface JourneyCompanionSectionProps {
  readonly journey: TrainJourneyResponse;
  readonly weather: JourneyWeatherResponse | null;
  readonly featureEnabled?: boolean;
  readonly disabledReason?: string;
  readonly isLoading: boolean;
  readonly errorMessage: string | null;
  readonly cooldownSeconds: number;
  readonly inspectingStationCode: string | null;
  readonly onLoadWeather: (forceRefresh?: boolean) => void;
  readonly onInspectExtraStation: (selection: {
    readonly stationCode: string;
    readonly sequence?: number;
  }) => void;
  readonly onInspectWeatherOnMap: (locationKey: string) => void;
}

function formatTemp(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "Unavailable";
  }
  return `${Math.round(value)}°C`;
}

function formatDeltaMinutes(deltaMinutes: number | null): string {
  if (deltaMinutes === null) {
    return "Nearest 3h slot";
  }
  if (deltaMinutes === 0) {
    return "Exact 3h slot match";
  }
  const absMin = Math.abs(deltaMinutes);
  return deltaMinutes > 0 ? `+${absMin}m after arrival` : `${absMin}m before arrival`;
}

function getLocationProvenanceLabel(item: StationWeatherForecastItem, posKind: JourneyWeatherResponse["positionContext"]["kind"]): string {
  if (item.isCurrentLocalIndependentOfJourney) {
    return "Current local weather (independent of completed journey)";
  }
  if (item.kind === "origin") {
    return "Scheduled origin departure weather";
  }
  if (posKind === "last-reported") {
    return "Weather near last reported location";
  }
  if (posKind === "estimated") {
    return "Near estimated train position";
  }
  if (item.kind === "train-position") {
    return "Near reported train position";
  }
  return "Current / last reported station";
}

function getMatchUnavailableLabel(status: StationWeatherForecastItem["matchStatus"], fallbackNote: string | null): string {
  switch (status) {
    case "outside-horizon":
      return "Forecast unavailable for arrival time (outside horizon)";
    case "past-arrival":
      return "Historical arrival time — present forecast omitted";
    case "eta-outdated":
      return "Forecast unavailable (ETA outdated)";
    case "arrival-unavailable":
      return "Forecast unavailable (station arrival time missing)";
    case "location-unavailable":
      return "Coordinates unavailable for this station";
    case "fetch-failed":
      return fallbackNote ?? "Weather lookup failed for this location";
    default:
      return fallbackNote ?? "Forecast unavailable";
  }
}

export function JourneyCompanionSection({
  journey,
  weather,
  featureEnabled = false,
  disabledReason,
  isLoading,
  errorMessage,
  cooldownSeconds,
  inspectingStationCode,
  onLoadWeather,
  onInspectExtraStation,
  onInspectWeatherOnMap,
}: JourneyCompanionSectionProps) {
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [selectedExtraCode, setSelectedExtraCode] = useState<string>("");

  function toggleExpanded(key: string) {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  // Initial / Empty State (Opt-in only — zero upstream requests on dashboard load)
  if (!weather && !isLoading) {
    const isCancelled = journey.status === "cancelled";
    return (
      <section
        aria-labelledby="companion-heading"
        className="space-y-4"
      >
        <div className="rounded-panel border border-line-subtle bg-surface p-5 shadow-control sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="max-w-2xl space-y-1.5">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-control border border-line-subtle bg-subtle text-accent">
                  <CloudSun className="h-4 w-4" aria-hidden="true" />
                </div>
                <h2
                  id="companion-heading"
                  className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
                >
                  Arrival-Time Weather Companion
                </h2>
              </div>
              <p className="text-sm text-ink-secondary leading-relaxed">
                {isCancelled
                  ? "This train service is cancelled for the selected departure date. Future weather outlooks along upcoming stops are withheld."
                  : journey.status === "completed"
                    ? "View current local weather at the destination independent of your completed rail journey."
                    : journey.isDemo
                      ? "Match simulated 3-hour corridor weather profiles to estimated or scheduled station arrivals and current location (curated synthetic demonstration — not OpenWeather output)."
                      : "Match discrete 3-hour OpenWeather forecasts to your train's estimated or scheduled station arrivals, destination ETA, and current location."}
              </p>
              <p className="text-xs text-ink-muted">
                {journey.isDemo
                  ? "Portfolio / demo simulation using curated station coordinates with zero external weather requests."
                  : "Uses validated railway coordinates only (max 6 upcoming stations initially). Loaded on demand to respect OpenWeather rate and quota limits."}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onLoadWeather(false)}
              disabled={!featureEnabled || cooldownSeconds > 0}
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-control bg-accent px-4 py-2 text-xs font-semibold text-white transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <CloudSun className="h-4 w-4" aria-hidden="true" />
              <span>
                {!featureEnabled
                  ? "Weather disabled"
                  : cooldownSeconds > 0
                    ? `Wait ${cooldownSeconds}s`
                    : isCancelled
                      ? "Check companion notice"
                      : "Load journey weather"}
              </span>
            </button>
          </div>

          {!featureEnabled ? (
            <div
              role="status"
              className="mt-4 rounded-control border border-line-subtle bg-subtle px-3.5 py-2.5 text-xs text-ink-secondary"
            >
              {disabledReason ??
                "Journey weather is disabled in this deployment."}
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
                onClick={() => onLoadWeather(false)}
                disabled={cooldownSeconds > 0}
                className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-control border border-danger-border bg-surface px-3 py-1.5 font-medium text-danger-text hover:bg-subtle disabled:opacity-50 sm:min-h-9"
              >
                {cooldownSeconds > 0 ? `Retry in ${cooldownSeconds}s` : "Retry"}
              </button>
            </div>
          ) : null}

          <div className="mt-4 border-t border-line-subtle pt-3">
            {journey.isDemo ? (
              <p className="text-[11px] text-ink-muted">
                Simulated weather fixture — deterministic synthetic data (not supplied by OpenWeather).
              </p>
            ) : (
              <OpenWeatherAttribution />
            )}
          </div>
        </div>
      </section>
    );
  }

  // Loading Skeleton
  if (isLoading && !weather) {
    return (
      <section aria-labelledby="companion-heading" className="space-y-4">
        <div className="rounded-panel border border-line-subtle bg-surface p-5 shadow-control">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="h-5 w-52 animate-pulse rounded bg-muted" />
              <div className="h-3.5 w-80 max-w-full animate-pulse rounded bg-subtle" />
            </div>
            <div className="h-10 w-28 animate-pulse rounded-control bg-muted" />
          </div>
          <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="h-44 animate-pulse rounded-panel border border-line-subtle bg-subtle" />
            <div className="h-44 animate-pulse rounded-panel border border-line-subtle bg-subtle" />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="h-28 animate-pulse rounded-control border border-line-subtle bg-subtle" />
            <div className="h-28 animate-pulse rounded-control border border-line-subtle bg-subtle" />
            <div className="h-28 animate-pulse rounded-control border border-line-subtle bg-subtle" />
          </div>
        </div>
      </section>
    );
  }

  if (!weather) {
    return null;
  }

  const current = weather.currentWeather;
  const dest = weather.destinationForecast;
  const upcomingForList = weather.upcomingStations;

  return (
    <section aria-labelledby="companion-heading" className="space-y-4">
      {/* Header + Refresh Controls */}
      <div className="rounded-panel border border-line-subtle bg-surface p-4 shadow-control sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="companion-heading"
                className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
              >
                Weather Companion
              </h2>
              {weather.isSimulated ? (
                <span className="rounded-pill border border-warning-border bg-warning-bg px-2 py-0.5 text-[11px] font-medium text-warning-text">
                  Simulated weather fixture · Clock:{" "}
                  {formatIstTimestampFull(weather.evaluatedAtIso) ?? "fixture reference"}
                </span>
              ) : weather.isMixedVerification ? (
                <span className="rounded-pill border border-warning-border bg-warning-bg px-2 py-0.5 text-[11px] font-medium text-warning-text">
                  Real OpenWeather · Demo rail fixture
                </span>
              ) : (
                <span className="rounded-pill border border-accent-border bg-accent-subtle px-2 py-0.5 text-[11px] font-medium text-accent">
                  {weather.cachedAll ? "Cached OpenWeather" : "OpenWeather 3h matched"}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-ink-muted tabular-nums">
              {weather.journeyStatus === "cancelled"
                ? "Cancelled run — forecast outlook withheld"
                : weather.journeyStatus === "completed"
                  ? "Completed run — current local weather at destination only"
                  : `Forecast closest to your expected arrival · Sampled ${weather.coverageSummary.sampledStationsCount} of ${weather.coverageSummary.totalEligibleStops} eligible halts`}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onLoadWeather(true)}
            disabled={isLoading || cooldownSeconds > 0 || weather.isSimulated}
            title={
              weather.isSimulated
                ? "Refresh disabled in simulated weather fixture mode"
                : "Refresh OpenWeather observations and 3-hour forecasts"
            }
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-control border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-ink-muted ${
                isLoading ? "animate-spin motion-reduce:animate-none" : ""
              }`}
              aria-hidden="true"
            />
            <span>
              {weather.isSimulated
                ? "Fixture data"
                : isLoading
                  ? "Updating..."
                  : cooldownSeconds > 0
                    ? `Wait ${cooldownSeconds}s`
                    : "Refresh weather"}
            </span>
          </button>
        </div>

        {/* Non-fatal errors & contextual caveats preserved alongside existing cached weather */}
        {errorMessage ? (
          <div
            role="alert"
            className="mt-3 rounded-control border border-warning-border bg-warning-bg px-3.5 py-2.5 text-xs text-warning-text"
          >
            <span className="font-semibold">Refresh notice:</span> {errorMessage}{" "}
            Previously fetched weather remains shown below with its original freshness.
          </div>
        ) : null}

        {weather.warnings.length > 0 ? (
          <div className="mt-3 space-y-1.5">
            {weather.warnings.map((w, idx) => (
              <div
                key={`${idx}-${w.slice(0, 16)}`}
                className="flex items-start gap-2 rounded-control border border-line-subtle bg-subtle px-3 py-2 text-xs text-ink-secondary"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Hero Cards: Current Location Weather + Prominent Destination Arrival Forecast */}
      {(current || dest) ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Card 1: Current / Reported Position Weather */}
          {current ? (
            <div className="rounded-panel border border-line-subtle bg-surface p-4 shadow-control sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-pill border border-line-subtle bg-subtle px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                    <MapPin className="h-3 w-3 text-accent" aria-hidden="true" />
                    <span>{current.isCurrentLocalIndependentOfJourney ? "Current destination weather" : "Current position weather"}</span>
                  </span>
                  <h3 className="mt-1.5 text-sm font-semibold text-ink">
                    {current.stationName} ({current.stationCode})
                  </h3>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {getLocationProvenanceLabel(current, weather.positionContext.kind)}
                  </p>
                </div>

                {current.weather ? (
                  <div className="flex items-center gap-2 text-right">
                    <WeatherConditionIcon
                      category={current.weather.condition.category}
                      dayOrNight={current.weather.condition.dayOrNight}
                      className="h-8 w-8"
                    />
                    <span className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
                      {formatTemp(current.weather.temperatureC)}
                    </span>
                  </div>
                ) : null}
              </div>

              {current.weather ? (
                <>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-y border-line-subtle py-2 text-xs">
                    <span className="font-medium text-ink">
                      {formatWeatherConditionLabel(current.weather.condition)}
                    </span>
                    <span className="text-ink-muted tabular-nums">
                      {current.weather.isStale ? "Stale cached" : current.cached ? "Cached" : "Fresh"}{" "}
                      &middot; Observed {formatIstTime(current.weather.observedAtIso) ?? "Unavailable"} IST
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3 tabular-nums">
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                        <Thermometer className="h-3 w-3" aria-hidden="true" />
                        <span>Feels like</span>
                      </p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {formatTemp(current.weather.feelsLikeC)}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                        <Droplets className="h-3 w-3" aria-hidden="true" />
                        <span>Humidity</span>
                      </p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {current.weather.humidityPercent !== null
                          ? `${current.weather.humidityPercent}%`
                          : "Unavailable"}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                        <Wind className="h-3 w-3" aria-hidden="true" />
                        <span>Wind</span>
                      </p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {current.weather.windSpeedKmh !== null
                          ? `${current.weather.windSpeedKmh} km/h${
                              formatWindDirectionCompass(current.weather.windDirectionDeg)
                                ? ` ${formatWindDirectionCompass(current.weather.windDirectionDeg)}`
                                : ""
                            }`
                          : "Unavailable"}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                        <Eye className="h-3 w-3" aria-hidden="true" />
                        <span>Visibility</span>
                      </p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {current.weather.visibilityKm !== null
                          ? `${current.weather.visibilityKm} km`
                          : "Unavailable"}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                        <Gauge className="h-3 w-3" aria-hidden="true" />
                        <span>Pressure</span>
                      </p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {current.weather.pressureHpa !== null
                          ? `${current.weather.pressureHpa} hPa`
                          : "Unavailable"}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                        <CloudSun className="h-3 w-3" aria-hidden="true" />
                        <span>Cloud cover</span>
                      </p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {current.weather.cloudCoverPercent !== null
                          ? `${current.weather.cloudCoverPercent}%`
                          : "Unavailable"}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2 sm:col-span-3">
                      <p className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                        <CloudRain className="h-3 w-3" aria-hidden="true" />
                        <span>Rainfall accumulation</span>
                      </p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {current.weather.rainAccumulationMm !== null
                          ? `${current.weather.rainAccumulationMm} mm (${current.weather.rainAccumulationPeriodHours ?? 1}h)`
                          : "None reported"}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                    <span>
                      Station: {current.weather.providerLocationName ?? current.stationName}
                    </span>
                    {current.coordinates ? (
                      <button
                        type="button"
                        onClick={() => onInspectWeatherOnMap(current.locationKey)}
                        className="inline-flex min-h-11 items-center gap-1 rounded-control border border-line-subtle bg-subtle px-2.5 py-1 font-medium text-ink transition-colors hover:border-line hover:bg-muted sm:min-h-8"
                      >
                        <Compass className="h-3 w-3 text-accent" aria-hidden="true" />
                        <span>Show on map</span>
                      </button>
                    ) : null}
                  </div>
                </>
              ) : (
                <div className="mt-3 rounded-control border border-line-subtle bg-subtle px-3 py-3 text-xs text-ink-secondary">
                  {getMatchUnavailableLabel(current.matchStatus, current.errorNote)}
                </div>
              )}
            </div>
          ) : null}

          {/* Card 2: Prominent Destination Arrival Forecast */}
          {dest ? (
            <div className="rounded-panel border border-accent-border bg-surface p-4 shadow-control sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-pill border border-accent-border bg-accent-subtle px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
                    Destination arrival outlook
                  </span>
                  <h3 className="mt-1.5 text-sm font-semibold text-ink">
                    {dest.stationName} ({dest.stationCode})
                  </h3>
                  <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                    {dest.arrivalTimestampIso
                      ? `${dest.arrivalProvenance === "estimated" ? "Est." : "Sched."} arrival: ${formatIstTimestampFull(dest.arrivalTimestampIso)}`
                      : "Destination arrival timestamp unavailable"}
                  </p>
                </div>

                {dest.matchStatus === "matched" && dest.weather ? (
                  <div className="flex items-center gap-2 text-right">
                    <WeatherConditionIcon
                      category={dest.weather.condition.category}
                      dayOrNight={dest.weather.condition.dayOrNight}
                      className="h-8 w-8"
                    />
                    <span className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
                      {formatTemp(dest.weather.temperatureC)}
                    </span>
                  </div>
                ) : null}
              </div>

              {dest.matchStatus === "matched" && dest.weather ? (
                <>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-y border-line-subtle py-2 text-xs">
                    <span className="font-medium text-ink">
                      {formatWeatherConditionLabel(dest.weather.condition)}
                    </span>
                    <span className="text-ink-muted tabular-nums">
                      Forecast slot: {formatIstTimestampFull(dest.weather.forecastForIso)} (
                      {formatDeltaMinutes(dest.matchDeltaMinutes)})
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3 tabular-nums">
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="text-[11px] text-ink-muted">Feels like</p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {formatTemp(dest.weather.feelsLikeC)}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="text-[11px] text-ink-muted">Chance of precipitation</p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {dest.weather.precipitationProbabilityPercent !== null
                          ? `${dest.weather.precipitationProbabilityPercent}%`
                          : "Unavailable"}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="text-[11px] text-ink-muted">Humidity</p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {dest.weather.humidityPercent !== null
                          ? `${dest.weather.humidityPercent}%`
                          : "Unavailable"}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="text-[11px] text-ink-muted">Wind speed</p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {dest.weather.windSpeedKmh !== null
                          ? `${dest.weather.windSpeedKmh} km/h`
                          : "Unavailable"}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="text-[11px] text-ink-muted">Rainfall (3h slot)</p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {dest.weather.rainAccumulationMm !== null
                          ? `${dest.weather.rainAccumulationMm} mm / ${dest.weather.rainAccumulationPeriodHours ?? 3}h`
                          : dest.weather.snowAccumulationMm !== null
                            ? `${dest.weather.snowAccumulationMm} mm snow`
                            : "None reported"}
                      </p>
                    </div>
                    <div className="rounded-control bg-subtle px-2.5 py-2">
                      <p className="text-[11px] text-ink-muted">Cloud cover</p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {dest.weather.cloudCoverPercent !== null
                          ? `${dest.weather.cloudCoverPercent}%`
                          : "Unavailable"}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                    <span>
                      {dest.weather.providerLocationName
                        ? `Station: ${dest.weather.providerLocationName} · `
                        : ""}
                      Discrete 3-hour window (not exact-minute weather)
                    </span>
                    {dest.coordinates ? (
                      <button
                        type="button"
                        onClick={() => onInspectWeatherOnMap(dest.locationKey)}
                        className="inline-flex min-h-11 items-center gap-1 rounded-control border border-line-subtle bg-subtle px-2.5 py-1 font-medium text-ink transition-colors hover:border-line hover:bg-muted sm:min-h-8"
                      >
                        <Compass className="h-3 w-3 text-accent" aria-hidden="true" />
                        <span>Show on map</span>
                      </button>
                    ) : null}
                  </div>
                </>
              ) : (
                <div className="mt-3 rounded-control border border-line-subtle bg-subtle px-3 py-3 text-xs text-ink-secondary">
                  {getMatchUnavailableLabel(dest.matchStatus, dest.errorNote)}
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Compact Precipitation Outlook & Weather Highlights */}
      {upcomingForList.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          {/* Precipitation Probability Bars across Sampled Stops */}
          <div className="rounded-panel border border-line-subtle bg-surface p-4 shadow-control sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">
                Precipitation Outlook Along Sampled Stops
              </h3>
              <span className="text-[11px] text-ink-muted tabular-nums">
                {weather.coverageSummary.matchedForecastsCount} /{" "}
                {weather.coverageSummary.sampledStationsCount} matched stations
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              Chance of precipitation across sampled upcoming halts (unsampled intermediate
              stops are not interpolated).
            </p>

            <div className="mt-4 space-y-2.5">
              {upcomingForList.map((item) => {
                const pop = item.weather?.precipitationProbabilityPercent ?? null;
                const rainMm = item.weather?.rainAccumulationMm ?? null;
                const slotTime = item.weather?.forecastForIso
                  ? formatIstTime(item.weather.forecastForIso)
                  : null;
                return (
                  <div
                    key={item.locationKey}
                    className="grid grid-cols-[minmax(88px,120px)_minmax(0,1fr)_56px] items-center gap-2.5 text-xs tabular-nums"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink">
                        {item.stationCode}
                        {slotTime ? (
                          <span className="ml-1 font-normal text-ink-muted">
                            {slotTime}
                          </span>
                        ) : null}
                      </p>
                      <p className="truncate text-[10px] text-ink-muted">
                        {item.stationName}
                      </p>
                    </div>

                    <div className="h-3 overflow-hidden rounded-pill bg-subtle border border-line-subtle">
                      {item.matchStatus === "matched" && pop !== null ? (
                        <div
                          className={`h-full rounded-pill transition-all ${
                            pop >= 60 ? "bg-accent" : pop > 0 ? "bg-sky-500" : "bg-slate-300"
                          }`}
                          style={{ width: `${Math.max(pop > 0 ? 4 : 0, pop)}%` }}
                          aria-label={`${item.stationName} ${pop}% precipitation probability`}
                        />
                      ) : (
                        <div
                          className="h-full w-full opacity-50"
                          style={{
                            backgroundImage:
                              "repeating-linear-gradient(45deg, #cbd5e1 0, #cbd5e1 4px, transparent 4px, transparent 8px)",
                          }}
                          aria-label="Precipitation probability unavailable"
                        />
                      )}
                    </div>

                    <div className="text-right font-medium text-ink">
                      {item.matchStatus !== "matched"
                        ? "N/A"
                        : pop !== null
                          ? `${pop}%`
                          : "Unavail."}
                      {rainMm !== null && rainMm > 0 ? (
                        <span className="block text-[10px] font-normal text-accent">
                          {rainMm} mm
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Rule-Based Weather Highlights */}
          <div className="rounded-panel border border-line-subtle bg-surface p-4 shadow-control sm:p-5">
            <h3 className="text-sm font-semibold text-ink">Weather Highlights</h3>
            <p className="mt-1 text-xs text-ink-muted">
              {weather.isSimulated
                ? "Simulated corridor weather highlights derived from fixture slots (not official weather alerts or live OpenWeather output)."
                : "Weather along your journey from matched OpenWeather forecasts (not official severe-weather alerts)."}
            </p>

            {weather.highlights.length > 0 ? (
              <ul className="mt-3 space-y-2.5">
                {weather.highlights.map((hl) => (
                  <li
                    key={hl.id}
                    className={`rounded-control border px-3 py-2.5 text-xs ${
                      hl.severity === "advisory"
                        ? "border-info-border bg-info-bg text-ink"
                        : "border-line-subtle bg-subtle text-ink"
                    }`}
                  >
                    <p className="font-semibold text-ink">{hl.title}</p>
                    <p className="mt-0.5 text-ink-secondary">{hl.detail}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-3 rounded-control border border-line-subtle bg-subtle px-3 py-3 text-xs text-ink-secondary">
                No notable rain, storm, or strong temperature gradient highlights flagged across matched stations.
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Upcoming Station Arrival Forecasts (Max 6 Initial + On-Demand Single Station) */}
      {upcomingForList.length > 0 ? (
        <div className="rounded-panel border border-line-subtle bg-surface p-4 shadow-control sm:p-5">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-ink">
                Station Arrival Forecasts
              </h3>
              <p className="text-xs text-ink-muted">
                Forecast closest to your expected arrival (shown in IST).
              </p>
            </div>
            {weather.extraEligibleStations.length > 0 ? (
              <div className="mt-2 flex items-center gap-2 sm:mt-0">
                <label htmlFor="extra-weather-station" className="sr-only">
                  Inspect additional upcoming station
                </label>
                <select
                  id="extra-weather-station"
                  value={selectedExtraCode}
                  onChange={(e) => setSelectedExtraCode(e.target.value)}
                  className="min-h-11 rounded-control border border-line bg-surface px-2.5 text-xs text-ink sm:min-h-9"
                >
                  <option value="">
                    More stations (+{weather.extraEligibleStations.length})...
                  </option>
                  {weather.extraEligibleStations.map((st) => (
                    <option
                      key={`${st.sequence}-${st.stationCode}`}
                      value={`${st.sequence}::${st.stationCode}`}
                    >
                      {st.stationName} ({st.stationCode}) #{st.sequence}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedExtraCode || Boolean(inspectingStationCode)}
                  onClick={() => {
                    if (selectedExtraCode) {
                      const [seqPart, codePart] = selectedExtraCode.split("::");
                      const parsedSeq = seqPart ? Number.parseInt(seqPart, 10) : undefined;
                      if (codePart) {
                        onInspectExtraStation({
                          stationCode: codePart,
                          sequence: Number.isInteger(parsedSeq) ? parsedSeq : undefined,
                        });
                      }
                      setSelectedExtraCode("");
                    }
                  }}
                  className="inline-flex min-h-11 items-center rounded-control border border-line bg-subtle px-3 text-xs font-medium text-ink hover:bg-muted disabled:opacity-50 sm:min-h-9"
                >
                  {inspectingStationCode ? "Loading..." : "Check station"}
                </button>
              </div>
            ) : null}
          </div>

          <div className="mt-3 divide-y divide-line-subtle rounded-control border border-line-subtle">
            {upcomingForList.map((item) => {
              const isExpanded = Boolean(expandedKeys[item.locationKey]);
              const isMatched = item.matchStatus === "matched" && item.weather !== null;
              return (
                <div key={item.locationKey} className="p-3.5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
                          {item.stationCode}
                        </span>
                        <span className="truncate text-sm font-semibold text-ink">
                          {item.stationName}
                        </span>
                        {item.kind === "next-halt" ? (
                          <span className="rounded-pill border border-accent-border bg-accent-subtle px-2 py-0.5 text-[10px] font-semibold text-accent">
                            Next halt
                          </span>
                        ) : item.kind === "destination" ? (
                          <span className="rounded-pill border border-line bg-subtle px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
                            Destination
                          </span>
                        ) : null}
                      </div>

                      <p className="text-xs text-ink-muted tabular-nums">
                        {item.arrivalTimestampIso
                          ? `${item.arrivalProvenance === "estimated" ? "Est." : "Sched."} ${formatIstTimestampFull(item.arrivalTimestampIso)}`
                          : "Arrival time unavailable"}
                        {isMatched && item.weather?.forecastForIso
                          ? ` · Forecast ${formatIstTime(item.weather.forecastForIso)} IST (${formatDeltaMinutes(item.matchDeltaMinutes)})`
                          : ""}
                      </p>
                    </div>

                    {isMatched && item.weather ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                        <div className="flex items-center gap-2">
                          <WeatherConditionIcon
                            category={item.weather.condition.category}
                            dayOrNight={item.weather.condition.dayOrNight}
                            className="h-5 w-5"
                          />
                          <div className="text-left sm:text-right tabular-nums">
                            <p className="text-sm font-semibold text-ink">
                              {formatTemp(item.weather.temperatureC)}{" "}
                              <span className="font-normal text-xs text-ink-secondary">
                                {formatWeatherConditionLabel(item.weather.condition)}
                              </span>
                            </p>
                            <p className="text-[11px] text-ink-muted">
                              Chance of precip.:{" "}
                              {item.weather.precipitationProbabilityPercent !== null
                                ? `${item.weather.precipitationProbabilityPercent}%`
                                : "Unavailable"}
                              {item.weather.rainAccumulationMm !== null
                                ? ` · Rain ${item.weather.rainAccumulationMm} mm / ${item.weather.rainAccumulationPeriodHours ?? 3}h`
                                : ""}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => toggleExpanded(item.locationKey)}
                          aria-expanded={isExpanded}
                          aria-label={`${isExpanded ? "Hide" : "Show"} details for ${item.stationName}`}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-control border border-line-subtle bg-subtle px-2.5 text-xs font-medium text-ink-secondary hover:border-line hover:text-ink sm:min-h-9"
                        >
                          <span>Details</span>
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    ) : (
                      <div className="text-xs font-medium text-ink-secondary">
                        {getMatchUnavailableLabel(item.matchStatus, item.errorNote)}
                      </div>
                    )}
                  </div>

                  {isExpanded && isMatched && item.weather ? (
                    <div className="mt-3 grid grid-cols-2 gap-2 rounded-control border border-line-subtle bg-subtle p-3 text-xs sm:grid-cols-5 tabular-nums">
                      <div>
                        <span className="text-[11px] text-ink-muted">Feels like</span>
                        <p className="font-semibold text-ink">
                          {formatTemp(item.weather.feelsLikeC)}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-ink-muted">Humidity</span>
                        <p className="font-semibold text-ink">
                          {item.weather.humidityPercent !== null
                            ? `${item.weather.humidityPercent}%`
                            : "Unavailable"}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-ink-muted">Wind</span>
                        <p className="font-semibold text-ink">
                          {item.weather.windSpeedKmh !== null
                            ? `${item.weather.windSpeedKmh} km/h`
                            : "Unavailable"}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-ink-muted">Clouds / Vis.</span>
                        <p className="font-semibold text-ink">
                          {item.weather.cloudCoverPercent !== null
                            ? `${item.weather.cloudCoverPercent}%`
                            : "N/A"}{" "}
                          /{" "}
                          {item.weather.visibilityKm !== null
                            ? `${item.weather.visibilityKm} km`
                            : "N/A"}
                        </p>
                      </div>
                      <div className="flex items-center justify-end col-span-2 sm:col-span-1">
                        {item.coordinates ? (
                          <button
                            type="button"
                            onClick={() => onInspectWeatherOnMap(item.locationKey)}
                            className="inline-flex min-h-11 w-full items-center justify-center gap-1 rounded-control border border-line bg-surface px-2.5 font-medium text-ink hover:bg-muted sm:min-h-8 sm:w-auto"
                          >
                            <Compass className="h-3 w-3 text-accent" aria-hidden="true" />
                            <span>Map</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Attribution Footer: OpenWeather branding ONLY when real OpenWeather data is active */}
      <div className="flex flex-col gap-1.5 rounded-panel border border-line-subtle bg-subtle px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        {weather.isSimulated ? (
          <p className="text-[11px] text-ink-muted">
            Simulated weather fixture — deterministic synthetic data (not supplied by OpenWeather).
          </p>
        ) : (
          <OpenWeatherAttribution />
        )}
        <p className="text-[11px] text-ink-muted tabular-nums">
          All arrival and forecast times shown in IST &middot; 3-hour forecast windows
        </p>
      </div>
    </section>
  );
}
