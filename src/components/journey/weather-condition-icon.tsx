"use client";

import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  HelpCircle,
  Moon,
  Sun,
} from "lucide-react";
import type { WeatherIconCategory } from "@/lib/weather/types";

interface WeatherConditionIconProps {
  readonly category: WeatherIconCategory;
  readonly dayOrNight?: "day" | "night" | "unknown";
  readonly className?: string;
}

/**
 * Crisp icon mapped directly from OpenWeather verified condition groups without assuming
 * clear skies when upstream codes are unavailable.
 */
export function WeatherConditionIcon({
  category,
  dayOrNight = "unknown",
  className = "h-5 w-5",
}: WeatherConditionIconProps) {
  switch (category) {
    case "clear":
      return dayOrNight === "night" ? (
        <Moon className={`${className} text-indigo-500`} aria-hidden="true" />
      ) : (
        <Sun className={`${className} text-amber-500`} aria-hidden="true" />
      );
    case "partly-cloudy":
      return <CloudSun className={`${className} text-sky-600`} aria-hidden="true" />;
    case "cloudy":
      return <Cloud className={`${className} text-slate-500`} aria-hidden="true" />;
    case "mist-fog":
      return <CloudFog className={`${className} text-slate-500`} aria-hidden="true" />;
    case "drizzle":
      return <CloudDrizzle className={`${className} text-sky-600`} aria-hidden="true" />;
    case "rain":
    case "heavy-rain":
      return <CloudRain className={`${className} text-blue-600`} aria-hidden="true" />;
    case "thunderstorm":
      return <CloudLightning className={`${className} text-amber-600`} aria-hidden="true" />;
    case "snow":
      return <CloudSnow className={`${className} text-cyan-600`} aria-hidden="true" />;
    case "unknown":
    default:
      return <HelpCircle className={`${className} text-ink-muted`} aria-hidden="true" />;
  }
}

interface OpenWeatherAttributionProps {
  readonly dark?: boolean;
}

/**
 * Mandatory visible OpenWeather attribution displaying the unmodified official OpenWeather
 * logo, required attribution wording, and clickable hyperlink to openweathermap.org.
 */
export function OpenWeatherAttribution({ dark = false }: OpenWeatherAttributionProps) {
  const logoSrc = dark
    ? "/brand/openweather-negative-rgb.png"
    : "/brand/openweather-master-rgb.png";

  return (
    <div
      className={`inline-flex flex-wrap items-center gap-2 text-[11px] ${
        dark ? "text-slate-300" : "text-ink-muted"
      }`}
    >
      <a
        href="https://openweathermap.org/"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="OpenWeather"
        className="inline-flex shrink-0 items-center py-0.5"
      >
        {/* Unmodified official OpenWeather RGB screen logo from openweathermap.org brand assets */}
        <img
          src={logoSrc}
          alt="OpenWeather"
          width={64}
          height={28}
          className="h-6 w-auto object-contain"
        />
      </a>
      <span>
        Weather data provided by{" "}
        <a
          href="https://openweathermap.org/"
          target="_blank"
          rel="noopener noreferrer"
          className={`font-semibold underline underline-offset-2 ${
            dark
              ? "text-white hover:text-blue-300"
              : "text-ink hover:text-accent"
          }`}
        >
          OpenWeather
        </a>
      </span>
    </div>
  );
}
