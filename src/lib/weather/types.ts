import type { GeoCoordinate, JourneyRunStatus } from "../railradar/types";

export type WeatherErrorCode =
  | "INVALID_QUERY"
  | "DEMO_DISABLED"
  | "FEATURE_DISABLED"
  | "MISSING_CREDENTIALS"
  | "PROVIDER_AUTH_ERROR"
  | "PROVIDER_QUOTA_EXCEEDED"
  | "MISSING_COORDINATES"
  | "JOURNEY_EXPIRED"
  | "CANCELLED_JOURNEY"
  | "PROVIDER_TIMEOUT"
  | "INVALID_RESPONSE"
  | "PROVIDER_ERROR"
  | "BUDGET_EXCEEDED"
  | "RESPONSE_TOO_LARGE";

export type WeatherIconCategory =
  | "clear"
  | "partly-cloudy"
  | "cloudy"
  | "mist-fog"
  | "drizzle"
  | "rain"
  | "heavy-rain"
  | "thunderstorm"
  | "snow"
  | "unknown";

export type WeatherFreshnessTier = "recent" | "stale" | "unavailable";

export type WeatherLocationTargetKind =
  | "train-position"
  | "current-station"
  | "next-halt"
  | "upcoming-halt"
  | "destination"
  | "origin";

export type WeatherForecastMatchStatus =
  | "matched"
  | "outside-horizon"
  | "past-arrival"
  | "eta-outdated"
  | "arrival-unavailable"
  | "location-unavailable"
  | "fetch-failed";

export interface WeatherConditionInfo {
  readonly code: number | null;
  readonly main: string | null;
  readonly description: string | null;
  readonly iconCode: string | null;
  readonly dayOrNight: "day" | "night" | "unknown";
  readonly category: WeatherIconCategory;
}

export interface NormalizedWeatherMeasurement {
  readonly requestedCoords: GeoCoordinate;
  readonly providerCoords: GeoCoordinate | null;
  readonly providerLocationName: string | null;
  readonly observedAtIso: string | null;
  readonly fetchedAtIso: string;
  readonly forecastForIso: string | null;
  readonly temperatureC: number | null;
  readonly feelsLikeC: number | null;
  readonly humidityPercent: number | null;
  readonly windSpeedKmh: number | null;
  readonly windDirectionDeg: number | null;
  readonly pressureHpa: number | null;
  readonly visibilityKm: number | null;
  readonly cloudCoverPercent: number | null;
  readonly condition: WeatherConditionInfo;
  /** Strictly preserves valid 0% vs null missing probability (never fabricates 0%). */
  readonly precipitationProbabilityPercent: number | null;
  readonly rainAccumulationMm: number | null;
  readonly rainAccumulationPeriodHours: 1 | 3 | null;
  readonly snowAccumulationMm: number | null;
  readonly snowAccumulationPeriodHours: 1 | 3 | null;
  readonly source: "openweather-current" | "openweather-forecast" | "demo-fixture";
  readonly cached: boolean;
  readonly freshnessTier: WeatherFreshnessTier;
  readonly isStale: boolean;
}

export interface OpenWeatherForecastSeries {
  readonly spatialKey: string;
  readonly requestedCoords: GeoCoordinate;
  readonly providerCoords: GeoCoordinate | null;
  readonly providerLocationName: string | null;
  readonly fetchedAtIso: string;
  readonly slots: readonly NormalizedWeatherMeasurement[];
}

export interface StationWeatherForecastItem {
  readonly locationKey: string;
  readonly spatialKey: string | null;
  readonly stationCode: string;
  readonly stationName: string;
  readonly sequence: number | null;
  readonly distanceKm: number | null;
  readonly coordinates: GeoCoordinate | null;
  readonly kind: WeatherLocationTargetKind;
  readonly arrivalTimestampIso: string | null;
  readonly arrivalProvenance: "estimated" | "scheduled" | "observed" | null;
  readonly matchStatus: WeatherForecastMatchStatus;
  /** Signed offset in minutes (`forecastForMs - arrivalMs`), within tolerance when matched. */
  readonly matchDeltaMinutes: number | null;
  readonly weather: NormalizedWeatherMeasurement | null;
  readonly cached: boolean;
  readonly isCurrentLocalIndependentOfJourney?: boolean;
  readonly errorNote: string | null;
}

export interface EligibleExtraWeatherStation {
  readonly sequence: number;
  readonly stationCode: string;
  readonly stationName: string;
  readonly distanceKm: number | null;
  readonly coordinates: GeoCoordinate | null;
  readonly arrivalTimestampIso: string | null;
  readonly arrivalProvenance: "estimated" | "scheduled" | "observed" | null;
}

export interface WeatherInsightHighlight {
  readonly id: string;
  readonly severity: "info" | "advisory";
  readonly title: string;
  readonly detail: string;
  readonly stationCode: string | null;
}

export interface JourneyWeatherResponse {
  readonly trainNumber: string;
  readonly departureDate: string;
  readonly journeyStatus: JourneyRunStatus;
  readonly evaluatedAtIso: string;
  readonly isSimulated: boolean;
  readonly isMixedVerification?: boolean;
  readonly positionContext: {
    readonly kind:
      | "provider-reported"
      | "estimated"
      | "last-reported"
      | "completed"
      | "scheduled"
      | "cancelled"
      | "unavailable";
    readonly locationLabel: string | null;
    readonly isStaleRailTelemetry: boolean;
    readonly railObservedAtIso: string | null;
  };
  readonly currentWeather: StationWeatherForecastItem | null;
  readonly destinationForecast: StationWeatherForecastItem | null;
  readonly upcomingStations: readonly StationWeatherForecastItem[];
  readonly extraEligibleStations: readonly EligibleExtraWeatherStation[];
  readonly highlights: readonly WeatherInsightHighlight[];
  readonly coverageSummary: {
    readonly totalEligibleStops: number;
    readonly sampledStationsCount: number;
    readonly matchedForecastsCount: number;
    readonly unavailableCount: number;
    readonly partialFailureCount: number;
    readonly forecastHorizonStartIso: string | null;
    readonly forecastHorizonEndIso: string | null;
  };
  readonly warnings: readonly string[];
  readonly attribution: {
    readonly label: "Weather data provided by OpenWeather";
    readonly url: "https://openweathermap.org/";
  };
  readonly requestsUsedThisCall: number;
  readonly cachedAll: boolean;
}
