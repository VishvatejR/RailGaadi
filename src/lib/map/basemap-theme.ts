import type { Map as MaplibreMap } from "maplibre-gl";

/**
 * Refined dark navy-charcoal palette layered over MapTiler `dataviz-v4-dark`
 * so land, water, borders, roads, and cities provide Apple Maps-inspired depth
 * while keeping the active railway route as the primary visual focal point.
 */
export const DARK_NAVY_BASEMAP_PALETTE = {
  land: "#111824",
  landSubtle: "#141D2B",
  landGreen: "#121E28",
  building: "#172233",
  water: "#08111E",
  waterShadow: "#050B14",
  river: "#0B192B",
  roadCasing: "#0D1420",
  road: "#1D2A3C",
  roadSubtle: "#172232",
  bgRailway: "#192436",
  bgRailwayDash: "#1E2B40",
  countryBorder: "#36465C",
  stateBorder: "#233146",
  cityLabel: "#9FB0C7",
  townLabel: "#75879F",
  adminLabel: "#64768E",
  waterLabel: "#3F5B7D",
  labelHalo: "#0A1019",
} as const;

type PaintPropertyName = Parameters<MaplibreMap["setPaintProperty"]>[1];
type PaintPropertyValue = Parameters<MaplibreMap["setPaintProperty"]>[2];
type PaintUpdate = readonly [
  layerId: string,
  prop: PaintPropertyName,
  value: PaintPropertyValue,
];

const LAYER_PAINT_UPDATES: readonly PaintUpdate[] = [
  // Land & natural cover
  ["Background", "background-color", DARK_NAVY_BASEMAP_PALETTE.land],
  ["Residential", "fill-color", DARK_NAVY_BASEMAP_PALETTE.landSubtle],
  ["Cemetery", "fill-color", DARK_NAVY_BASEMAP_PALETTE.landSubtle],
  ["Wood", "fill-color", "rgba(18, 30, 40, 0.36)"],
  ["Grass", "fill-color", DARK_NAVY_BASEMAP_PALETTE.landGreen],
  ["Forest", "fill-color", "rgba(18, 30, 40, 0.34)"],
  ["Stadium", "fill-color", DARK_NAVY_BASEMAP_PALETTE.building],
  ["Stadium", "fill-outline-color", DARK_NAVY_BASEMAP_PALETTE.roadCasing],
  ["Pier", "fill-color", DARK_NAVY_BASEMAP_PALETTE.landSubtle],
  ["Bridge", "fill-color", DARK_NAVY_BASEMAP_PALETTE.roadSubtle],
  ["Building", "fill-color", DARK_NAVY_BASEMAP_PALETTE.building],
  ["Building top", "fill-color", DARK_NAVY_BASEMAP_PALETTE.building],
  ["Building top", "fill-outline-color", DARK_NAVY_BASEMAP_PALETTE.roadCasing],

  // Oceans, lakes, and rivers
  ["Water shadow", "fill-color", DARK_NAVY_BASEMAP_PALETTE.waterShadow],
  ["Water", "fill-color", DARK_NAVY_BASEMAP_PALETTE.water],
  ["River", "line-color", DARK_NAVY_BASEMAP_PALETTE.river],
  ["River intermittent", "line-color", DARK_NAVY_BASEMAP_PALETTE.river],

  // Subdued transport infrastructure so active RailGaadi route remains dominant
  ["Aviation line", "line-color", DARK_NAVY_BASEMAP_PALETTE.roadSubtle],
  ["Tunnel outline", "line-color", DARK_NAVY_BASEMAP_PALETTE.roadCasing],
  ["Tunnel", "line-color", DARK_NAVY_BASEMAP_PALETTE.roadSubtle],
  ["Tunnel pathway", "line-color", DARK_NAVY_BASEMAP_PALETTE.roadCasing],
  ["Road network outline", "line-color", DARK_NAVY_BASEMAP_PALETTE.roadCasing],
  ["Road network", "line-color", DARK_NAVY_BASEMAP_PALETTE.road],
  ["Road bridge outline", "line-color", DARK_NAVY_BASEMAP_PALETTE.roadCasing],
  ["Road bridge", "line-color", DARK_NAVY_BASEMAP_PALETTE.road],
  ["Pathway outline", "line-color", DARK_NAVY_BASEMAP_PALETTE.roadSubtle],
  ["Pathway", "line-color", DARK_NAVY_BASEMAP_PALETTE.roadCasing],

  // Recess basemap railways cleanly behind the primary train corridor
  ["Railway", "line-color", DARK_NAVY_BASEMAP_PALETTE.bgRailway],
  ["Railway dash", "line-color", DARK_NAVY_BASEMAP_PALETTE.bgRailwayDash],
  ["Railway minor", "line-color", DARK_NAVY_BASEMAP_PALETTE.bgRailway],
  ["Railway minor hatching", "line-color", DARK_NAVY_BASEMAP_PALETTE.bgRailwayDash],
  ["Railway bridge", "line-color", DARK_NAVY_BASEMAP_PALETTE.bgRailway],
  ["Railway bridge dash", "line-color", DARK_NAVY_BASEMAP_PALETTE.bgRailwayDash],
  ["Minor railway bridge", "line-color", DARK_NAVY_BASEMAP_PALETTE.bgRailway],
  ["Minor railway bridge hatching", "line-color", DARK_NAVY_BASEMAP_PALETTE.bgRailwayDash],
  ["Railway tunnel", "line-color", DARK_NAVY_BASEMAP_PALETTE.roadCasing],
  ["Railway tunnel dash", "line-color", DARK_NAVY_BASEMAP_PALETTE.bgRailway],

  // Administrative & international boundaries (geometry & filters preserved untouched)
  ["Other border", "line-color", DARK_NAVY_BASEMAP_PALETTE.stateBorder],
  ["Other border dash", "line-color", DARK_NAVY_BASEMAP_PALETTE.stateBorder],
  ["Country border", "line-color", DARK_NAVY_BASEMAP_PALETTE.countryBorder],
  ["Disputed border", "line-color", DARK_NAVY_BASEMAP_PALETTE.countryBorder],

  // Geographical labels
  ["Ocean labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.waterLabel],
  ["Bay labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.waterLabel],
  ["Bay labels (lines)", "text-color", DARK_NAVY_BASEMAP_PALETTE.waterLabel],
  ["Strait labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.waterLabel],
  ["Sea labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.waterLabel],
  ["Sea labels (lines)", "text-color", DARK_NAVY_BASEMAP_PALETTE.waterLabel],
  ["Pond labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.waterLabel],
  ["Lake labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.waterLabel],
  ["Country labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.adminLabel],
  ["Country labels", "text-halo-color", DARK_NAVY_BASEMAP_PALETTE.labelHalo],
  ["Country labels disputed", "text-color", DARK_NAVY_BASEMAP_PALETTE.adminLabel],
  ["Country labels disputed", "text-halo-color", DARK_NAVY_BASEMAP_PALETTE.labelHalo],
  ["State labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.stateBorder],
  ["State labels", "text-halo-color", DARK_NAVY_BASEMAP_PALETTE.labelHalo],
  ["Capital city labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.cityLabel],
  ["Capital city labels", "text-halo-color", DARK_NAVY_BASEMAP_PALETTE.labelHalo],
  ["City labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.cityLabel],
  ["City labels", "text-halo-color", DARK_NAVY_BASEMAP_PALETTE.labelHalo],
  ["Town labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.townLabel],
  ["Town labels", "text-halo-color", DARK_NAVY_BASEMAP_PALETTE.labelHalo],
  ["Place labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.townLabel],
  ["Place labels", "text-halo-color", DARK_NAVY_BASEMAP_PALETTE.labelHalo],
  ["Village labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.adminLabel],
  ["Village labels", "text-halo-color", DARK_NAVY_BASEMAP_PALETTE.labelHalo],
  ["Road labels", "text-color", DARK_NAVY_BASEMAP_PALETTE.adminLabel],
  ["Road labels", "text-halo-color", DARK_NAVY_BASEMAP_PALETTE.labelHalo],
];

/**
 * Applies restrained dark navy-charcoal paint refinements to verified MapTiler
 * `dataviz-v4-dark` style layers without altering boundaries, filters, or vector sources.
 */
export function applyDarkNavyBasemapTheme(map: MaplibreMap): number {
  let updatedCount = 0;

  for (const [layerId, prop, value] of LAYER_PAINT_UPDATES) {
    if (!map.getLayer(layerId)) {
      continue;
    }
    try {
      map.setPaintProperty(layerId, prop, value);
      updatedCount += 1;
    } catch {
      // Ignore individual style property mismatch if upstream style version evolves.
    }
  }

  return updatedCount;
}
