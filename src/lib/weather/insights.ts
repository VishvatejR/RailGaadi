import type {
  StationWeatherForecastItem,
  WeatherInsightHighlight,
} from "./types";

/**
 * Generates restrained, strictly evidence-backed weather highlights from matched
 * forecast slots without fabricating route-wide averages or severe weather alerts.
 */
export function generateWeatherInsights(params: {
  readonly upcomingStations: readonly StationWeatherForecastItem[];
  readonly destinationForecast: StationWeatherForecastItem | null;
  readonly currentWeather: StationWeatherForecastItem | null;
}): readonly WeatherInsightHighlight[] {
  const highlights: WeatherInsightHighlight[] = [];
  const { upcomingStations, destinationForecast, currentWeather } = params;

  // 1. Thunderstorms near upcoming stops
  const stormStops = upcomingStations.filter(
    (s) => s.matchStatus === "matched" && s.weather?.condition.category === "thunderstorm"
  );
  if (stormStops.length > 0) {
    const firstStorm = stormStops[0]!;
    highlights.push({
      id: `storm-${firstStorm.stationCode}`,
      severity: "advisory",
      title: `Thunderstorms forecast near ${firstStorm.stationName} (${firstStorm.stationCode})`,
      detail: `Matched 3-hour forecast indicates thunderstorm activity around arrival time.`,
      stationCode: firstStorm.stationCode,
    });
  }

  // 2. Active rain / accumulation near upcoming stops
  const rainStops = upcomingStations.filter(
    (s) =>
      s.matchStatus === "matched" &&
      s.weather !== null &&
      (s.weather.condition.category === "rain" ||
        s.weather.condition.category === "heavy-rain" ||
        s.weather.condition.category === "drizzle" ||
        (s.weather.rainAccumulationMm !== null && s.weather.rainAccumulationMm > 0))
  );
  if (rainStops.length > 0) {
    const topRain = rainStops[0]!;
    const mmNote =
      topRain.weather?.rainAccumulationMm !== null &&
      topRain.weather?.rainAccumulationPeriodHours !== null
        ? ` (~${topRain.weather?.rainAccumulationMm} mm / ${topRain.weather?.rainAccumulationPeriodHours}h)`
        : "";
    highlights.push({
      id: `rain-${topRain.stationCode}`,
      severity: "advisory",
      title: `Rain forecast near ${topRain.stationName} (${topRain.stationCode})${mmNote}`,
      detail: `${topRain.weather?.condition.description ?? "Rain"} expected in the nearest 3-hour arrival window.`,
      stationCode: topRain.stationCode,
    });
  }

  // 3. Elevated precipitation probability at destination
  if (
    destinationForecast?.matchStatus === "matched" &&
    destinationForecast.weather?.precipitationProbabilityPercent !== null &&
    destinationForecast.weather !== null &&
    destinationForecast.weather.precipitationProbabilityPercent >= 50
  ) {
    highlights.push({
      id: `dest-pop-${destinationForecast.stationCode}`,
      severity: "advisory",
      title: `Higher precipitation chance at ${destinationForecast.stationName} (${destinationForecast.weather.precipitationProbabilityPercent}%)`,
      detail: `OpenWeather reports ${destinationForecast.weather.precipitationProbabilityPercent}% precipitation probability for the destination arrival slot.`,
      stationCode: destinationForecast.stationCode,
    });
  }

  // 4. Notable corridor temperature contrast (>= 7°C difference along sampled points)
  const validTemps: { stationCode: string; stationName: string; temp: number }[] = [];
  if (currentWeather?.weather?.temperatureC !== null && currentWeather?.weather?.temperatureC !== undefined) {
    validTemps.push({
      stationCode: currentWeather.stationCode,
      stationName: currentWeather.stationName,
      temp: currentWeather.weather.temperatureC,
    });
  }
  for (const s of upcomingStations) {
    if (s.matchStatus === "matched" && s.weather?.temperatureC !== null && s.weather?.temperatureC !== undefined) {
      validTemps.push({
        stationCode: s.stationCode,
        stationName: s.stationName,
        temp: s.weather.temperatureC,
      });
    }
  }
  if (validTemps.length >= 2) {
    let minItem = validTemps[0]!;
    let maxItem = validTemps[0]!;
    for (const item of validTemps) {
      if (item.temp < minItem.temp) minItem = item;
      if (item.temp > maxItem.temp) maxItem = item;
    }
    const delta = Math.round(maxItem.temp - minItem.temp);
    if (delta >= 7) {
      highlights.push({
        id: `temp-contrast-${minItem.stationCode}-${maxItem.stationCode}`,
        severity: "info",
        title: `${delta}°C temperature spread across sampled corridor points`,
        detail: `Ranges from ${Math.round(minItem.temp)}°C (${minItem.stationCode}) to ${Math.round(maxItem.temp)}°C (${maxItem.stationCode}).`,
        stationCode: minItem.stationCode,
      });
    }
  }

  // 5. Missing precipitation probability honesty note
  const matchedStops = upcomingStations.filter((s) => s.matchStatus === "matched");
  if (
    matchedStops.length > 0 &&
    matchedStops.some((s) => s.weather?.precipitationProbabilityPercent === null)
  ) {
    highlights.push({
      id: "pop-missing-note",
      severity: "info",
      title: "Partial precipitation probability fields",
      detail:
        "Stations without provider PoP values are shown as Unavailable rather than 0%.",
      stationCode: null,
    });
  }

  return highlights;
}
