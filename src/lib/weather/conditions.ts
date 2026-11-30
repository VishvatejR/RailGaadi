import type { WeatherConditionInfo, WeatherIconCategory } from "./types";

/**
 * Resolves OpenWeather `icon` suffix (`d`/`n`) into day/night classification.
 */
export function classifyWeatherDayNight(iconCode: string | null | undefined): "day" | "night" | "unknown" {
  if (!iconCode || typeof iconCode !== "string") {
    return "unknown";
  }
  const trimmed = iconCode.trim().toLowerCase();
  if (trimmed.endsWith("d")) {
    return "day";
  }
  if (trimmed.endsWith("n")) {
    return "night";
  }
  return "unknown";
}

/**
 * Maps verified OpenWeather WMO-style condition IDs (`2xx`–`8xx`) to crisp UI icon
 * categories without guessing clear skies when condition codes are missing.
 */
export function mapOpenWeatherConditionCode(
  code: number | null | undefined,
  mainRaw?: string | null,
  descriptionRaw?: string | null,
  iconRaw?: string | null
): WeatherConditionInfo {
  const validCode =
    typeof code === "number" && Number.isInteger(code) && code >= 100 && code <= 999
      ? code
      : null;

  const main = typeof mainRaw === "string" && mainRaw.trim() ? mainRaw.trim() : null;
  const description =
    typeof descriptionRaw === "string" && descriptionRaw.trim()
      ? descriptionRaw.trim()
      : null;
  const iconCode = typeof iconRaw === "string" && iconRaw.trim() ? iconRaw.trim() : null;
  const dayOrNight = classifyWeatherDayNight(iconCode);

  let category: WeatherIconCategory = "unknown";
  if (validCode !== null) {
    if (validCode >= 200 && validCode < 300) {
      category = "thunderstorm";
    } else if (validCode >= 300 && validCode < 400) {
      category = "drizzle";
    } else if (validCode === 502 || validCode === 503 || validCode === 504 || validCode === 522) {
      category = "heavy-rain";
    } else if (validCode === 511) {
      category = "snow";
    } else if (validCode >= 500 && validCode < 600) {
      category = "rain";
    } else if (validCode >= 600 && validCode < 700) {
      category = "snow";
    } else if (validCode >= 700 && validCode < 800) {
      category = "mist-fog";
    } else if (validCode === 800) {
      category = "clear";
    } else if (validCode === 801 || validCode === 802) {
      category = "partly-cloudy";
    } else if (validCode === 803 || validCode === 804) {
      category = "cloudy";
    }
  }

  return {
    code: validCode,
    main,
    description,
    iconCode,
    dayOrNight,
    category,
  };
}

export function formatWeatherConditionLabel(condition: WeatherConditionInfo): string {
  if (condition.description) {
    return condition.description.charAt(0).toUpperCase() + condition.description.slice(1);
  }
  if (condition.main) {
    return condition.main;
  }
  return "Condition unavailable";
}

export function formatWindDirectionCompass(deg: number | null): string | null {
  if (deg === null || !Number.isFinite(deg)) {
    return null;
  }
  const normalized = ((deg % 360) + 360) % 360;
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
  return dirs[Math.round(normalized / 45) % 8] ?? null;
}
