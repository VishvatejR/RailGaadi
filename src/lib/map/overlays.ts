import type { Feature, FeatureCollection, Point } from "geojson";
import type { Map as MaplibreMap } from "maplibre-gl";
import type {
  DiscoveredGeoFeature,
  DiscoveryFilterGroup,
  JourneyDiscoveryResponse,
} from "@/lib/discovery/types";
import {
  formatIstDateLabel,
  formatIstTime,
  getIstDateFromTimestamp,
} from "@/lib/railradar/dates";
import type { computeJourneyMapData } from "@/lib/railradar/geospatial";
import type { JourneyStop } from "@/lib/railradar/types";
import type {
  StationWeatherForecastItem,
  WeatherIconCategory,
} from "@/lib/weather/types";

export function formatDiscoveryRelationBadge(feat: DiscoveredGeoFeature): string {
  if (feat.category === "railway_structure") {
    if (
      feat.routeAssociation.alignmentConfidence === "verified-alignment" &&
      feat.routeAssociation.isAlignmentVerified
    ) {
      return "Matches mapped route alignment";
    }
    if (feat.routeAssociation.alignmentConfidence === "crossing-line") {
      return "Crossing / insufficient alignment";
    }
    return "Nearby railway infrastructure";
  }
  switch (feat.routeAssociation.relation) {
    case "crosses-route":
      return "Crosses the mapped railway line";
    case "along-route":
      return "Along the railway corridor";
    case "near-corridor":
    default:
      return "Near the railway corridor";
  }
}

export function getStationSelectionKey(stop: JourneyStop): string {
  return `${stop.sequence}::${stop.stationCode}`;
}

/**
 * Returns viewport-aware map fitBounds padding so embedded and fullscreen overlays
 * (HUD, controls rail, legend, and compact attribution) never clip endpoints or markers.
 */
export function getFitRoutePadding(
  variant: "dashboard" | "fullscreen",
  containerWidth: number
): { top: number; right: number; bottom: number; left: number } {
  if (variant !== "fullscreen") {
    if (containerWidth > 0 && containerWidth < 640) {
      return { top: 28, right: 68, bottom: 54, left: 26 };
    }
    return { top: 44, right: 76, bottom: 54, left: 48 };
  }
  if (containerWidth > 0 && containerWidth < 640) {
    return { top: 120, right: 80, bottom: 72, left: 28 };
  }
  return { top: 112, right: 76, bottom: 78, left: 56 };
}

export function registerDiscoveryCategoryIcons(map: MaplibreMap): void {
  if (typeof document === "undefined") {
    return;
  }

  const specs: readonly {
    readonly id: string;
    readonly bg: string;
    readonly glyph: "wave" | "mountain" | "bridge" | "landmark" | "city";
  }[] = [
    { id: "discovery-icon-waterbody", bg: "#0891B2", glyph: "wave" },
    { id: "discovery-icon-peak_pass", bg: "#059669", glyph: "mountain" },
    { id: "discovery-icon-railway_structure", bg: "#D97706", glyph: "bridge" },
    { id: "discovery-icon-landmark", bg: "#9333EA", glyph: "landmark" },
    { id: "discovery-icon-settlement", bg: "#475569", glyph: "city" },
  ];

  for (const spec of specs) {
    if (map.hasImage(spec.id)) {
      continue;
    }
    const canvas = document.createElement("canvas");
    canvas.width = 28;
    canvas.height = 28;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      continue;
    }

    ctx.beginPath();
    ctx.arc(14, 14, 11.5, 0, Math.PI * 2);
    ctx.fillStyle = spec.bg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();

    ctx.strokeStyle = "#FFFFFF";
    ctx.fillStyle = "#FFFFFF";
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (spec.glyph === "wave") {
      ctx.beginPath();
      ctx.moveTo(7.5, 13);
      ctx.quadraticCurveTo(10.5, 10.5, 14, 13);
      ctx.quadraticCurveTo(17.5, 15.5, 20.5, 13);
      ctx.moveTo(7.5, 17);
      ctx.quadraticCurveTo(10.5, 14.5, 14, 17);
      ctx.quadraticCurveTo(17.5, 19.5, 20.5, 17);
      ctx.stroke();
    } else if (spec.glyph === "mountain") {
      ctx.beginPath();
      ctx.moveTo(7, 19);
      ctx.lineTo(13, 9);
      ctx.lineTo(17, 15);
      ctx.lineTo(19, 12.5);
      ctx.lineTo(22, 19);
      ctx.closePath();
      ctx.stroke();
    } else if (spec.glyph === "bridge") {
      ctx.beginPath();
      ctx.moveTo(7, 12);
      ctx.lineTo(21, 12);
      ctx.moveTo(9, 12);
      ctx.lineTo(9, 19);
      ctx.moveTo(19, 12);
      ctx.lineTo(19, 19);
      ctx.moveTo(9, 18);
      ctx.quadraticCurveTo(14, 13, 19, 18);
      ctx.stroke();
    } else if (spec.glyph === "landmark") {
      ctx.beginPath();
      ctx.moveTo(8, 19.5);
      ctx.lineTo(20, 19.5);
      ctx.moveTo(10.5, 19.5);
      ctx.lineTo(10.5, 12);
      ctx.moveTo(14, 19.5);
      ctx.lineTo(14, 12);
      ctx.moveTo(17.5, 19.5);
      ctx.lineTo(17.5, 12);
      ctx.moveTo(8, 12);
      ctx.lineTo(14, 8);
      ctx.lineTo(20, 12);
      ctx.closePath();
      ctx.stroke();
    } else {
      ctx.fillRect(8.5, 12.5, 4.5, 7);
      ctx.fillRect(14.5, 9, 5, 10.5);
    }

    try {
      const imageData = ctx.getImageData(0, 0, 28, 28);
      map.addImage(spec.id, imageData, { pixelRatio: 2 });
    } catch {
      // Fall back silently to colored circles if MapLibre image upload fails
    }
  }
}

export function buildDiscoveryFeatureCollection(
  discoveryData: JourneyDiscoveryResponse | null | undefined,
  filterGroup: DiscoveryFilterGroup
): FeatureCollection<Point> {
  if (!discoveryData) {
    return { type: "FeatureCollection", features: [] };
  }
  const filtered =
    filterGroup === "all"
      ? discoveryData.features
      : discoveryData.features.filter((f) => f.filterGroup === filterGroup);

  const features: Feature<Point>[] = filtered.map((feat) => ({
    type: "Feature",
    geometry: {
      type: "Point",
      coordinates: [feat.coordinates.lng, feat.coordinates.lat],
    },
    properties: {
      id: feat.id,
      displayName: feat.displayName,
      category: feat.category,
      categoryLabel: feat.categoryLabel,
      relation: feat.routeAssociation.relation,
      rankingScore: feat.rankingScore,
    },
  }));

  return {
    type: "FeatureCollection",
    features,
  };
}

export function buildStationsFeatureCollection(
  mapData: ReturnType<typeof computeJourneyMapData>
): FeatureCollection<Point> {
  const features: Feature<Point>[] = mapData.stationPoints.map((pt) => {
    const { stop, isCurrentReport, isNextHalt } = pt;
    return {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [pt.coordinates[0], pt.coordinates[1]],
      },
      properties: {
        key: getStationSelectionKey(stop),
        sequence: stop.sequence,
        stationCode: stop.stationCode,
        stationName: stop.stationName,
        isHalt: stop.isHalt,
        state: stop.state,
        isOrigin: stop.isOrigin,
        isDestination: stop.isDestination,
        isCurrentReport,
        isNextHalt,
      },
    };
  });

  return {
    type: "FeatureCollection",
    features,
  };
}

function weatherCategoryGlyph(category: WeatherIconCategory): string {
  switch (category) {
    case "clear":
      return "☀";
    case "partly-cloudy":
      return "⛅";
    case "cloudy":
      return "☁";
    case "mist-fog":
      return "🌫";
    case "drizzle":
    case "rain":
    case "heavy-rain":
      return "🌧";
    case "thunderstorm":
      return "⛈";
    case "snow":
      return "❄";
    default:
      return "•";
  }
}

export function updateWeatherPinSelectionDom(
  btn: HTMLButtonElement,
  isSelected: boolean,
  isSimulatedData: boolean
): void {
  btn.style.backgroundColor = isSelected ? "#1D4ED8" : "rgba(15, 23, 42, 0.92)";
  btn.style.border = isSelected
    ? "1.5px solid #93C5FD"
    : isSimulatedData
      ? "1.5px dashed rgba(251, 191, 36, 0.85)"
      : "1.5px solid rgba(56, 189, 248, 0.72)";
  btn.style.zIndex = isSelected ? "25" : "12";
  btn.setAttribute("aria-pressed", String(isSelected));
}

/**
 * Distinct compact slate/indigo weather marker pill clearly differentiated from the blue
 * locomotive pin and emerald terrain-sample pin without obscuring route geometry.
 */
export function createWeatherPinDom(
  item: StationWeatherForecastItem,
  isSelected: boolean,
  isSimulatedData: boolean,
  onClick: () => void
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "railgaadi-weather-pin";
  const tempLabel =
    item.weather?.temperatureC !== null && item.weather?.temperatureC !== undefined
      ? `${Math.round(item.weather.temperatureC)}°`
      : "--°";
  btn.setAttribute(
    "aria-label",
    `${isSimulatedData ? "Simulated weather" : "Weather"} at ${item.stationName} (${item.stationCode}): ${tempLabel}`
  );
  btn.style.display = "inline-flex";
  btn.style.alignItems = "center";
  btn.style.gap = "4px";
  btn.style.padding = "3px 7px";
  btn.style.borderRadius = "9999px";
  btn.style.fontSize = "11px";
  btn.style.fontWeight = "600";
  btn.style.fontVariantNumeric = "tabular-nums";
  btn.style.color = "#F8FAFC";
  btn.style.boxShadow = "0 2px 8px rgba(8, 17, 30, 0.72)";
  btn.style.cursor = "pointer";
  btn.style.position = "relative";
  btn.style.transform = "translateY(-14px)";
  updateWeatherPinSelectionDom(btn, isSelected, isSimulatedData);

  const glyphSpan = document.createElement("span");
  glyphSpan.textContent = item.weather
    ? weatherCategoryGlyph(item.weather.condition.category)
    : "•";
  glyphSpan.setAttribute("aria-hidden", "true");

  const tempSpan = document.createElement("span");
  tempSpan.textContent = tempLabel;

  btn.appendChild(glyphSpan);
  btn.appendChild(tempSpan);

  if (isSimulatedData) {
    const simSpan = document.createElement("span");
    simSpan.textContent = "SIM";
    simSpan.style.fontSize = "9px";
    simSpan.style.color = "#FCD34D";
    simSpan.style.fontWeight = "700";
    btn.appendChild(simSpan);
  }

  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    onClick();
  });
  return btn;
}

/**
 * Distinct emerald terrain-sample pin clearly differentiated from the blue train
 * locomotive badge and neutral white station dots.
 */
export function createTerrainPinDom(): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "railgaadi-terrain-pin";
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", "Selected terrain elevation sample");
  el.style.width = "22px";
  el.style.height = "22px";
  el.style.borderRadius = "9999px";
  el.style.backgroundColor = "#10B981";
  el.style.border = "2.5px solid #FFFFFF";
  el.style.boxShadow = "0 2px 10px rgba(8, 17, 30, 0.78), 0 0 0 4px rgba(16, 185, 129, 0.28)";
  el.style.display = "flex";
  el.style.alignItems = "center";
  el.style.justifyContent = "center";
  el.style.position = "relative";
  el.style.zIndex = "20";
  el.style.pointerEvents = "none";

  const dot = document.createElement("span");
  dot.style.width = "6px";
  dot.style.height = "6px";
  dot.style.borderRadius = "2px";
  dot.style.transform = "rotate(45deg)";
  dot.style.backgroundColor = "#064E3B";
  el.appendChild(dot);

  return el;
}

/**
 * Builds an original, compact railway locomotive marker DOM structure.
 */
export function createTrainMarkerDom(): {
  root: HTMLDivElement;
  pulseHalo: HTMLSpanElement;
  ring: HTMLDivElement;
  core: HTMLDivElement;
  directionalTrain: SVGSVGElement;
  stationaryTrain: SVGSVGElement;
  tag: HTMLSpanElement;
} {
  const root = document.createElement("div");
  root.className = "railgaadi-train-marker";
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", "Train location marker");
  root.style.position = "relative";
  root.style.zIndex = "35";
  root.style.display = "flex";
  root.style.flexDirection = "column";
  root.style.alignItems = "center";
  root.style.pointerEvents = "none";

  const ringWrap = document.createElement("div");
  ringWrap.style.position = "relative";
  ringWrap.style.width = "30px";
  ringWrap.style.height = "30px";
  ringWrap.style.display = "flex";
  ringWrap.style.alignItems = "center";
  ringWrap.style.justifyContent = "center";

  const pulseHalo = document.createElement("span");
  pulseHalo.style.position = "absolute";
  pulseHalo.style.inset = "0";
  pulseHalo.style.borderRadius = "9999px";
  pulseHalo.style.backgroundColor = "rgba(59, 130, 246, 0.35)";
  pulseHalo.style.display = "none";

  const ring = document.createElement("div");
  ring.style.position = "relative";
  ring.style.width = "30px";
  ring.style.height = "30px";
  ring.style.borderRadius = "9999px";
  ring.style.display = "flex";
  ring.style.alignItems = "center";
  ring.style.justifyContent = "center";
  ring.style.backgroundColor = "rgba(37, 99, 235, 0.22)";
  ring.style.border = "1.5px solid rgba(147, 197, 253, 0.6)";
  ring.style.boxShadow = "0 3px 12px rgba(8, 17, 30, 0.72)";

  const core = document.createElement("div");
  core.style.width = "22px";
  core.style.height = "22px";
  core.style.borderRadius = "9999px";
  core.style.backgroundColor = "#2563EB";
  core.style.border = "2px solid #FFFFFF";
  core.style.display = "flex";
  core.style.alignItems = "center";
  core.style.justifyContent = "center";
  core.style.transition = "transform 180ms ease-out";

  const svgNs = "http://www.w3.org/2000/svg";

  const directionalTrain = document.createElementNS(svgNs, "svg");
  directionalTrain.setAttribute("viewBox", "0 0 16 16");
  directionalTrain.setAttribute("width", "14");
  directionalTrain.setAttribute("height", "14");
  directionalTrain.setAttribute("aria-hidden", "true");

  const body = document.createElementNS(svgNs, "path");
  body.setAttribute(
    "d",
    "M8 1.3C9.95 1.3 11.4 3.05 11.4 5.3V12.6C11.4 13.65 10.6 14.4 9.55 14.4H6.45C5.4 14.4 4.6 13.65 4.6 12.6V5.3C4.6 3.05 6.05 1.3 8 1.3Z"
  );
  body.setAttribute("fill", "#FFFFFF");

  const windshield = document.createElementNS(svgNs, "path");
  windshield.setAttribute(
    "d",
    "M5.85 4.6C6.45 3.65 7.2 3.25 8 3.25C8.8 3.25 9.55 3.65 10.15 4.6L9.75 6.1H6.25L5.85 4.6Z"
  );
  windshield.setAttribute("fill", "#0F172A");

  const roofLine = document.createElementNS(svgNs, "rect");
  roofLine.setAttribute("x", "6.9");
  roofLine.setAttribute("y", "7.6");
  roofLine.setAttribute("width", "2.2");
  roofLine.setAttribute("height", "4.8");
  roofLine.setAttribute("rx", "1");
  roofLine.setAttribute("fill", "#93C5FD");

  directionalTrain.appendChild(body);
  directionalTrain.appendChild(windshield);
  directionalTrain.appendChild(roofLine);

  const stationaryTrain = document.createElementNS(svgNs, "svg");
  stationaryTrain.setAttribute("viewBox", "0 0 16 16");
  stationaryTrain.setAttribute("width", "13");
  stationaryTrain.setAttribute("height", "13");
  stationaryTrain.setAttribute("aria-hidden", "true");
  stationaryTrain.style.display = "none";

  const cab = document.createElementNS(svgNs, "path");
  cab.setAttribute(
    "d",
    "M4.4 3.4C4.4 2.5 5.1 1.8 6 1.8H10C10.9 1.8 11.6 2.5 11.6 3.4V10.6C11.6 11.6 10.8 12.4 9.8 12.4H6.2C5.2 12.4 4.4 11.6 4.4 10.6V3.4Z"
  );
  cab.setAttribute("fill", "#FFFFFF");

  const frontWindow = document.createElementNS(svgNs, "rect");
  frontWindow.setAttribute("x", "5.5");
  frontWindow.setAttribute("y", "3.4");
  frontWindow.setAttribute("width", "5");
  frontWindow.setAttribute("height", "3.2");
  frontWindow.setAttribute("rx", "0.8");
  frontWindow.setAttribute("fill", "#0F172A");

  const lightLeft = document.createElementNS(svgNs, "circle");
  lightLeft.setAttribute("cx", "6.2");
  lightLeft.setAttribute("cy", "9.8");
  lightLeft.setAttribute("r", "1");
  lightLeft.setAttribute("fill", "#0F172A");

  const lightRight = document.createElementNS(svgNs, "circle");
  lightRight.setAttribute("cx", "9.8");
  lightRight.setAttribute("cy", "9.8");
  lightRight.setAttribute("r", "1");
  lightRight.setAttribute("fill", "#0F172A");

  const railTie = document.createElementNS(svgNs, "path");
  railTie.setAttribute("d", "M5 14.1L6.2 12.5M11 14.1L9.8 12.5");
  railTie.setAttribute("stroke", "#FFFFFF");
  railTie.setAttribute("stroke-width", "1.4");
  railTie.setAttribute("stroke-linecap", "round");

  stationaryTrain.appendChild(cab);
  stationaryTrain.appendChild(frontWindow);
  stationaryTrain.appendChild(lightLeft);
  stationaryTrain.appendChild(lightRight);
  stationaryTrain.appendChild(railTie);

  core.appendChild(directionalTrain);
  core.appendChild(stationaryTrain);
  ring.appendChild(core);
  ringWrap.appendChild(pulseHalo);
  ringWrap.appendChild(ring);

  const tag = document.createElement("span");
  tag.style.marginTop = "4px";
  tag.style.padding = "2px 6px";
  tag.style.borderRadius = "6px";
  tag.style.backgroundColor = "rgba(8, 17, 30, 0.92)";
  tag.style.border = "1px solid rgba(255, 255, 255, 0.16)";
  tag.style.color = "#E2E8F0";
  tag.style.fontSize = "10px";
  tag.style.fontWeight = "600";
  tag.style.lineHeight = "1.2";
  tag.style.whiteSpace = "nowrap";
  tag.style.display = "none";

  root.appendChild(ringWrap);
  root.appendChild(tag);

  return {
    root,
    pulseHalo,
    ring,
    core,
    directionalTrain,
    stationaryTrain,
    tag,
  };
}

export function formatStopTimeSummary(stop: JourneyStop, departureDate: string): string {
  const actual = formatIstTime(
    stop.actualOrEstimatedArrival ?? stop.actualOrEstimatedDeparture
  );
  const sched = formatIstTime(stop.scheduledArrival ?? stop.scheduledDeparture);
  const iso =
    stop.actualOrEstimatedArrival ??
    stop.actualOrEstimatedDeparture ??
    stop.scheduledArrival ??
    stop.scheduledDeparture;
  const istDate = getIstDateFromTimestamp(iso);
  const dayStr =
    istDate && istDate !== departureDate
      ? formatIstDateLabel(istDate, false)
      : null;

  const provLabel =
    stop.provenance === "observed"
      ? "Observed"
      : stop.provenance === "predicted"
        ? "Estimated"
        : "Scheduled";

  const eventLabel = stop.isOrigin ? "Dep delay" : "Arr delay";
  const delayMin = stop.isOrigin ? stop.delayDepartureMinutes : stop.delayArrivalMinutes;
  const delayStr =
    delayMin === null
      ? stop.state !== "skipped" && stop.state !== "upcoming"
        ? " · Arrival delay unavailable"
        : ""
      : delayMin === 0
        ? ` · ${eventLabel}: On time`
        : delayMin < 0
          ? ` · ${eventLabel}: ${Math.abs(delayMin)}m early`
          : ` · ${eventLabel}: +${delayMin}m late`;

  if (actual && stop.provenance !== "scheduled") {
    return `${actual} IST (${provLabel}${dayStr ? `, ${dayStr}` : ""})${delayStr}${sched ? ` · Sched ${sched}` : ""}`;
  }
  if (sched) {
    return `Scheduled ${sched} IST${dayStr ? ` (${dayStr})` : ""}${delayStr}`;
  }
  return "Schedule time unavailable";
}
