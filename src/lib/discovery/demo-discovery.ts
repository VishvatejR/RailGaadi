import {
  computeCategoryCounts,
  normalizeOverpassElementsWithDiagnostics,
} from "./client";
import {
  buildCorridorQuerySections,
  computeDiscoveryGeometryFingerprint,
  extractOrderedTrackSegments,
  prioritizeAndSelectDefaultSection,
  resolveDiscoveryTelemetryBasis,
  resolveValidatedTrackGeometryForDiscovery,
} from "./geometry";
import { runDiscoveryPreflight } from "./query-builder";
import {
  DISCOVERY_DEFAULT_RADIUS_METERS,
  type DiscoveryCorridorSection,
  type JourneyDiscoveryResponse,
  type RawOsmElement,
} from "./types";
import type { TrainJourneyResponse } from "../railradar/types";

/**
 * Rich, geographically accurate synthetic OSM elements positioned directly along authentic
 * corridors of the MMCT->NDLS fixture so each bounded 15-km section (MMCT->BVI, BRC,
 * KOTA->SWM, NDLS, etc.) strictly returns ONLY in-section features, and deliberate
 * out-of-section candidates validate local section clipping cleanly.
 */
function buildSyntheticOverpassFixtureCatalog(): readonly RawOsmElement[] {
  return [
    // Section near origin MMCT -> BVI (0–28 km)
    {
      type: "way",
      id: 9100101,
      center: { lat: 19.035, lon: 72.842 },
      geometry: [
        { lat: 19.032, lon: 72.82 },
        { lat: 19.038, lon: 72.865 },
      ],
      tags: {
        waterway: "river",
        name: "Mithi River",
        wikipedia: "en:Mithi_River",
      },
    },
    {
      type: "way",
      id: 9100102,
      center: { lat: 19.034, lon: 72.8415 },
      geometry: [
        { lat: 19.031, lon: 72.841 },
        { lat: 19.037, lon: 72.8425 },
      ],
      tags: {
        railway: "rail",
        bridge: "yes",
        name: "Mahim Creek Rail Bridge",
        length: "180",
      },
    },
    {
      type: "node",
      id: 9100103,
      lat: 19.0398,
      lon: 72.8405,
      tags: {
        historic: "fort",
        name: "Mahim Fort",
        wikipedia: "en:Mahim_Fort",
      },
    },
    {
      type: "node",
      id: 9100104,
      lat: 19.076,
      lon: 72.8777,
      tags: {
        place: "city",
        name: "Mumbai",
        population: "12442373",
      },
    },
    {
      type: "node",
      id: 9100105,
      lat: 19.21,
      lon: 72.905,
      tags: {
        natural: "peak",
        name: "Sanjay Gandhi National Park Ridge",
        ele: "468",
      },
    },

    // Section near Surat / Bharuch (~260–315 km)
    {
      type: "way",
      id: 9101001,
      center: { lat: 21.682, lon: 73.001 },
      geometry: [
        { lat: 21.678, lon: 72.96 },
        { lat: 21.684, lon: 73.04 },
      ],
      tags: {
        waterway: "river",
        name: "Narmada River",
        wikipedia: "en:Narmada_River",
        wikidata: "Q191527",
      },
    },

    // Active corridor section near Kota Jn -> Sawai Madhopur (~855–985 km)
    {
      type: "way",
      id: 9101002,
      center: { lat: 25.249, lon: 75.875 },
      geometry: [
        { lat: 25.242, lon: 75.864 },
        { lat: 25.256, lon: 75.878 },
      ],
      tags: {
        railway: "rail",
        bridge: "viaduct",
        name: "Chambal Railway Bridge",
        length: "720",
      },
    },
    {
      type: "way",
      id: 9101003,
      center: { lat: 25.248, lon: 75.874 },
      geometry: [
        { lat: 25.245, lon: 75.83 },
        { lat: 25.252, lon: 75.92 },
      ],
      tags: {
        waterway: "river",
        name: "Chambal River",
        wikipedia: "en:Chambal_River",
      },
    },
    {
      type: "node",
      id: 9101004,
      lat: 25.205,
      lon: 75.84,
      tags: {
        historic: "fort",
        name: "Garh Palace Kota",
        wikipedia: "en:City_Palace,_Kota",
      },
    },
    {
      type: "node",
      id: 9101005,
      lat: 25.2232,
      lon: 75.8573,
      tags: {
        place: "city",
        name: "Kota",
        population: "1001694",
      },
    },
    {
      type: "way",
      id: 9101006,
      center: { lat: 25.24, lon: 75.868 },
      geometry: [
        { lat: 25.239, lon: 75.867 },
        { lat: 25.243, lon: 75.869 },
      ],
      tags: {
        railway: "rail",
        tunnel: "yes",
        // Intentionally unnamed to confirm safe generic labeling without fabricated names
      },
    },
    {
      type: "node",
      id: 9101007,
      lat: 25.275,
      lon: 75.902,
      tags: {
        natural: "peak",
        name: "Hadoti Plateau Escarpment",
        ele: "345",
      },
    },
    {
      type: "node",
      id: 9101008,
      lat: 26.0173,
      lon: 76.3571,
      tags: {
        place: "town",
        name: "Sawai Madhopur",
        population: "121106",
      },
    },
    {
      type: "node",
      id: 9101009,
      lat: 25.991,
      lon: 76.432,
      tags: {
        tourism: "attraction",
        name: "Ranthambore Heritage Gate",
        heritage: "state",
      },
    },

    // Destination section near Mathura -> New Delhi
    {
      type: "node",
      id: 9101012,
      lat: 28.6129,
      lon: 77.2295,
      tags: {
        historic: "monument",
        name: "India Gate Memorial",
        wikipedia: "en:India_Gate",
      },
    },
    {
      type: "node",
      id: 9101013,
      lat: 28.6428,
      lon: 77.2197,
      tags: {
        place: "city",
        name: "New Delhi",
        population: "16787941",
      },
    },
  ];
}

function buildPartialScenarioElements(): readonly RawOsmElement[] {
  return [
    // In-section Kota/Chambal subset plus an intentionally distant element (lat 21.682)
    // to prove local filtering keeps section-relevant results strictly aligned.
    {
      type: "way",
      id: 8801001,
      center: { lat: 25.248, lon: 75.874 },
      geometry: [
        { lat: 25.245, lon: 75.83 },
        { lat: 25.252, lon: 75.92 },
      ],
      tags: {
        waterway: "river",
        name: "Chambal River",
        "name:en": "Chambal River",
        wikipedia: "en:Chambal_River",
      },
    },
    {
      type: "way",
      id: 8801002,
      center: { lat: 25.24, lon: 75.868 },
      geometry: [
        { lat: 25.239, lon: 75.867 },
        { lat: 25.243, lon: 75.869 },
      ],
      tags: {
        railway: "rail",
        tunnel: "yes",
      },
    },
    {
      type: "node",
      id: 8801003,
      lat: 25.2232,
      lon: 75.8573,
      tags: {
        place: "city",
        name: "Kota",
        population: "1001694",
      },
    },
    // Distant element outside KOTA section — must be filtered out as outOfSection
    {
      type: "way",
      id: 8801999,
      center: { lat: 21.682, lon: 73.001 },
      geometry: [
        { lat: 21.678, lon: 72.97 },
        { lat: 21.685, lon: 73.03 },
      ],
      tags: {
        waterway: "river",
        name: "Narmada River",
      },
    },
  ];
}

/**
 * Builds deterministic, strictly section-consistent offline geographical discovery responses
 * matching inspected section bounds cleanly.
 */
export function buildDemoJourneyDiscovery(
  journey: TrainJourneyResponse,
  scenario: string,
  options?: {
    readonly variant?: string | null;
    readonly sectionIndex?: number;
  }
): JourneyDiscoveryResponse | null {
  const geometry = resolveValidatedTrackGeometryForDiscovery(journey, {
    allowDemo: true,
  });

  if (!geometry) {
    return null;
  }

  const segments = extractOrderedTrackSegments(geometry);
  if (segments.length === 0) {
    return null;
  }

  const totalRouteLengthKm =
    Math.round(segments.reduce((acc, s) => acc + s.lengthKm, 0) * 10) / 10;
  const rawSections = buildCorridorQuerySections(segments, journey.stops, {
    baseRadiusMeters: DISCOVERY_DEFAULT_RADIUS_METERS,
  });
  if (rawSections.length === 0) {
    return null;
  }

  const { defaultIndex, annotatedSections } = prioritizeAndSelectDefaultSection(
    journey,
    segments,
    rawSections
  );

  // For partial scenario default near Kota if sectionIndex not explicitly supplied
  const kotaFallbackIdx = annotatedSections.findIndex(
    (s) => s.startKm <= 872 && s.endKm >= 868
  );

  const isPartialVariant =
    scenario === "partial" || options?.variant === "partial";

  const resolvedDefaultIdx =
    isPartialVariant && kotaFallbackIdx >= 0 ? kotaFallbackIdx : defaultIndex;

  const activeSectionIdx =
    options?.sectionIndex !== undefined &&
    options.sectionIndex >= 0 &&
    options.sectionIndex < annotatedSections.length
      ? options.sectionIndex
      : resolvedDefaultIdx;
  const activeSection: DiscoveryCorridorSection = annotatedSections[activeSectionIdx]!;

  const rawElements =
    options?.variant === "empty"
      ? []
      : isPartialVariant
        ? buildPartialScenarioElements()
        : buildSyntheticOverpassFixtureCatalog();

  const { features, diagnostics } = normalizeOverpassElementsWithDiagnostics({
    elements: rawElements,
    segments,
    journey,
    activeSection,
    source: "demo-fixture",
    isSimulated: true,
    strategyUsed: "compact-bbox",
    queryBytes: 0,
  });

  const remarks: string[] = [];
  if (isPartialVariant) {
    remarks.push(
      `Simulated partial result notice: Overpass returned incomplete corridor coverage for the ${activeSection.startKm.toFixed(1)}–${activeSection.endKm.toFixed(1)} km section due to a simulated query remark.`
    );
  }
  if (geometry.hasGeometryGaps) {
    remarks.push("Track geometry contains unmapped corridor gaps.");
  }

  const telemetryBasis = resolveDiscoveryTelemetryBasis(journey);

  return {
    trainNumber: journey.trainNumber,
    trainName: journey.trainName,
    departureDate: journey.departureDate,
    provider: "openstreetmap-overpass",
    providerEndpointLabel: "demo-fixture.overpass.local",
    attribution: {
      requiredText: "© OpenStreetMap contributors",
      copyrightUrl: "https://www.openstreetmap.org/copyright",
      licenseName: "ODbL",
      separatedFromRailRadar: true,
    },
    geometryFingerprint: computeDiscoveryGeometryFingerprint(geometry),
    generatedAtIso: new Date().toISOString(),
    osmDataTimestampIso: null,
    cached: false,
    isSimulated: true,
    isMixedVerification: false,
    testGeometryNote: null,
    categoryCounts: computeCategoryCounts(features),
    coverage: {
      queriedLengthKm: activeSection.lengthKm,
      totalRouteLengthKm,
      coveredStartKm: activeSection.startKm,
      coveredEndKm: activeSection.endKm,
      coverageMode: "demo-section",
      activeSectionIndex: activeSection.index,
      sections: annotatedSections,
      hasGeometryGaps: geometry.hasGeometryGaps,
      isDivertedRoute: geometry.isDivertedRoute,
      isPartialOrTruncated: isPartialVariant || geometry.hasGeometryGaps,
      remarks,
      telemetryBasis,
      preflight: runDiscoveryPreflight(activeSection, { strategy: "compact-bbox" }),
    },
    diagnostics,
    features,
  };
}
