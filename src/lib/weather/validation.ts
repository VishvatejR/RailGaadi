import type { GeoCoordinate } from "../railradar/types";
import { mapOpenWeatherConditionCode } from "./conditions";
import type {
  NormalizedWeatherMeasurement,
  OpenWeatherForecastSeries,
} from "./types";

export class WeatherValidationError extends Error {
  readonly code = "INVALID_RESPONSE" as const;

  constructor(message: string) {
    super(message);
    this.name = "WeatherValidationError";
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function finiteInRange(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  if (value < min || value > max) {
    return null;
  }
  return value;
}

function roundOneDecimal(value: number | null): number | null {
  if (value === null) {
    return null;
  }
  return Math.round(value * 10) / 10;
}

function unixSecondsToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 946_684_800 || value > 4_102_444_800) {
    return null;
  }
  return new Date(value * 1000).toISOString();
}

export function convertWindMsToKmh(speedMs: unknown): number | null {
  const valid = finiteInRange(speedMs, 0, 150);
  if (valid === null) {
    return null;
  }
  return Math.round(valid * 3.6 * 10) / 10;
}

function parsePrecipitationVolume(
  rawObj: unknown
): { readonly mm: number | null; readonly periodHours: 1 | 3 | null } {
  const rec = asRecord(rawObj);
  if (!rec) {
    return { mm: null, periodHours: null };
  }
  const mm1h = finiteInRange(rec["1h"], 0, 1000);
  if (mm1h !== null) {
    return { mm: roundOneDecimal(mm1h), periodHours: 1 };
  }
  const mm3h = finiteInRange(rec["3h"], 0, 1000);
  if (mm3h !== null) {
    return { mm: roundOneDecimal(mm3h), periodHours: 3 };
  }
  return { mm: null, periodHours: null };
}

function parseCoords(rawCoord: unknown): GeoCoordinate | null {
  const rec = asRecord(rawCoord);
  if (!rec) {
    return null;
  }
  const lat = finiteInRange(rec.lat, -90, 90);
  const lng = finiteInRange(rec.lon, -180, 180);
  if (lat === null || lng === null) {
    return null;
  }
  return { lng, lat };
}

function parseConditionEntry(weatherArr: unknown) {
  if (!Array.isArray(weatherArr) || weatherArr.length === 0) {
    return mapOpenWeatherConditionCode(null, null, null, null);
  }
  const first = asRecord(weatherArr[0]);
  if (!first) {
    return mapOpenWeatherConditionCode(null, null, null, null);
  }
  return mapOpenWeatherConditionCode(
    typeof first.id === "number" ? first.id : null,
    typeof first.main === "string" ? first.main : null,
    typeof first.description === "string" ? first.description : null,
    typeof first.icon === "string" ? first.icon : null
  );
}

/**
 * Validates coordinates strictly before issuing upstream OpenWeather calls.
 */
export function assertValidWeatherCoords(coords: GeoCoordinate): GeoCoordinate {
  if (
    !Number.isFinite(coords.lat) ||
    !Number.isFinite(coords.lng) ||
    coords.lat < -90 ||
    coords.lat > 90 ||
    coords.lng < -180 ||
    coords.lng > 180
  ) {
    throw new Error("Invalid WGS 84 coordinates provided for weather lookup.");
  }
  return coords;
}

/**
 * Parses and normalizes OpenWeather `/data/2.5/weather` JSON payload (`units=metric`).
 * Preserves valid zero measurements and leaves unavailable fields strictly `null`.
 */
export function parseOpenWeatherCurrentResponse(
  payload: unknown,
  requestedCoords: GeoCoordinate,
  fetchedAtMs = Date.now()
): NormalizedWeatherMeasurement {
  const root = asRecord(payload);
  if (!root) {
    throw new WeatherValidationError("OpenWeather current response was not a JSON object.");
  }

  const main = asRecord(root.main);
  if (!main) {
    throw new WeatherValidationError("OpenWeather current response is missing required `main` block.");
  }

  const temperatureC = roundOneDecimal(finiteInRange(main.temp, -90, 65));
  const feelsLikeC = roundOneDecimal(finiteInRange(main.feels_like, -100, 75));
  const humidityRaw = finiteInRange(main.humidity, 0, 100);
  const humidityPercent = humidityRaw !== null ? Math.round(humidityRaw) : null;
  const pressureRaw = finiteInRange(main.pressure, 800, 1100);
  const pressureHpa = pressureRaw !== null ? Math.round(pressureRaw) : null;

  const wind = asRecord(root.wind);
  const windSpeedKmh = convertWindMsToKmh(wind?.speed);
  const windDirRaw = finiteInRange(wind?.deg, 0, 360);
  const windDirectionDeg = windDirRaw !== null ? Math.round(windDirRaw) : null;

  const visMeters = finiteInRange(root.visibility, 0, 100_000);
  const visibilityKm = visMeters !== null ? Math.round((visMeters / 1000) * 10) / 10 : null;

  const clouds = asRecord(root.clouds);
  const cloudsRaw = finiteInRange(clouds?.all, 0, 100);
  const cloudCoverPercent = cloudsRaw !== null ? Math.round(cloudsRaw) : null;

  const rain = parsePrecipitationVolume(root.rain);
  const snow = parsePrecipitationVolume(root.snow);
  const condition = parseConditionEntry(root.weather);

  const observedAtIso = unixSecondsToIso(root.dt);
  const providerCoords = parseCoords(root.coord);
  const providerLocationName =
    typeof root.name === "string" && root.name.trim() ? root.name.trim() : null;

  if (
    temperatureC === null &&
    condition.code === null &&
    observedAtIso === null
  ) {
    throw new WeatherValidationError(
      "OpenWeather current payload contained no usable weather measurements."
    );
  }

  return {
    requestedCoords,
    providerCoords,
    providerLocationName,
    observedAtIso,
    fetchedAtIso: new Date(fetchedAtMs).toISOString(),
    forecastForIso: null,
    temperatureC,
    feelsLikeC,
    humidityPercent,
    windSpeedKmh,
    windDirectionDeg,
    pressureHpa,
    visibilityKm,
    cloudCoverPercent,
    condition,
    precipitationProbabilityPercent: null, // `/data/2.5/weather` does not include PoP
    rainAccumulationMm: rain.mm,
    rainAccumulationPeriodHours: rain.periodHours,
    snowAccumulationMm: snow.mm,
    snowAccumulationPeriodHours: snow.periodHours,
    source: "openweather-current",
    cached: false,
    freshnessTier: "recent",
    isStale: false,
  };
}

/**
 * Parses and normalizes OpenWeather `/data/2.5/forecast` JSON payload (`units=metric`).
 * Distinguishes valid `pop = 0` (`0%`) from missing `pop` (`null`), and enforces sorted UTC slots.
 */
export function parseOpenWeatherForecastResponse(
  payload: unknown,
  spatialKey: string,
  requestedCoords: GeoCoordinate,
  fetchedAtMs = Date.now()
): OpenWeatherForecastSeries {
  const root = asRecord(payload);
  if (!root) {
    throw new WeatherValidationError("OpenWeather forecast response was not a JSON object.");
  }

  if (!Array.isArray(root.list) || root.list.length === 0) {
    throw new WeatherValidationError("OpenWeather forecast response contains an empty `list` array.");
  }

  const city = asRecord(root.city);
  const providerCoords = parseCoords(city?.coord);
  const providerLocationName =
    typeof city?.name === "string" && city.name.trim() ? city.name.trim() : null;
  const fetchedAtIso = new Date(fetchedAtMs).toISOString();

  const slots: NormalizedWeatherMeasurement[] = [];
  for (const item of root.list) {
    const slotRec = asRecord(item);
    if (!slotRec) {
      continue;
    }

    const forecastForIso = unixSecondsToIso(slotRec.dt);
    const main = asRecord(slotRec.main);
    if (!forecastForIso || !main) {
      continue;
    }

    const temperatureC = roundOneDecimal(finiteInRange(main.temp, -90, 65));
    const feelsLikeC = roundOneDecimal(finiteInRange(main.feels_like, -100, 75));
    const humidityRaw = finiteInRange(main.humidity, 0, 100);
    const humidityPercent = humidityRaw !== null ? Math.round(humidityRaw) : null;
    const pressureRaw = finiteInRange(main.pressure, 800, 1100);
    const pressureHpa = pressureRaw !== null ? Math.round(pressureRaw) : null;

    const wind = asRecord(slotRec.wind);
    const windSpeedKmh = convertWindMsToKmh(wind?.speed);
    const windDirRaw = finiteInRange(wind?.deg, 0, 360);
    const windDirectionDeg = windDirRaw !== null ? Math.round(windDirRaw) : null;

    const visMeters = finiteInRange(slotRec.visibility, 0, 100_000);
    const visibilityKm =
      visMeters !== null ? Math.round((visMeters / 1000) * 10) / 10 : null;

    const clouds = asRecord(slotRec.clouds);
    const cloudsRaw = finiteInRange(clouds?.all, 0, 100);
    const cloudCoverPercent = cloudsRaw !== null ? Math.round(cloudsRaw) : null;

    // Strictly distinguish `pop: 0` (valid 0%) from missing/undefined `pop` (`null`).
    const popFraction = finiteInRange(slotRec.pop, 0, 1);
    const precipitationProbabilityPercent =
      popFraction !== null ? Math.round(popFraction * 100) : null;

    const rain = parsePrecipitationVolume(slotRec.rain);
    const snow = parsePrecipitationVolume(slotRec.snow);
    const condition = parseConditionEntry(slotRec.weather);

    slots.push({
      requestedCoords,
      providerCoords,
      providerLocationName,
      observedAtIso: fetchedAtIso,
      fetchedAtIso,
      forecastForIso,
      temperatureC,
      feelsLikeC,
      humidityPercent,
      windSpeedKmh,
      windDirectionDeg,
      pressureHpa,
      visibilityKm,
      cloudCoverPercent,
      condition,
      precipitationProbabilityPercent,
      rainAccumulationMm: rain.mm,
      rainAccumulationPeriodHours: rain.periodHours,
      snowAccumulationMm: snow.mm,
      snowAccumulationPeriodHours: snow.periodHours,
      source: "openweather-forecast",
      cached: false,
      freshnessTier: "recent",
      isStale: false,
    });
  }

  if (slots.length === 0) {
    throw new WeatherValidationError(
      "OpenWeather forecast payload contained zero valid forecast timestamps."
    );
  }

  slots.sort((a, b) => Date.parse(a.forecastForIso!) - Date.parse(b.forecastForIso!));

  return {
    spatialKey,
    requestedCoords,
    providerCoords,
    providerLocationName,
    fetchedAtIso,
    slots,
  };
}
