import type { TrainJourneyResponse } from "../railradar/types";
import { ElevationServiceError } from "./client";
import {
  applyJourneyTelemetryToElevationProfile,
  buildStaticElevationProfile,
} from "./profile";
import { sampleValidatedRouteGeometry } from "./sampler";
import type { ElevationProfileResponse } from "./types";

/**
 * Deterministic terrain curve approximating Mumbai Central (MMCT) -> Konkan/Gujarat plains ->
 * Malwa/Ratlam ridge (~548 m) -> Chambal/Kota plateau (~260 m) -> Yamuna plain (~175 m) -> Delhi Ridge (~216 m)
 * strictly for offline/demo UI and verification without consuming OpenTopography quota.
 */
function evaluateSimulatedTerrainMeters(fraction: number): number {
  const anchors: readonly [number, number][] = [
    [0.0, 14], // MMCT Mumbai Central
    [0.03, 18], // Borivali
    [0.18, 22], // Surat Tapi plain
    [0.29, 39], // Vadodara alluvial plain
    [0.42, 315], // Dahod / Vindhya climb
    [0.48, 518], // Ratlam Malwa Plateau
    [0.52, 548], // High crest north of Ratlam
    [0.67, 262], // Kota Chambal plateau
    [0.75, 258], // Sawai Madhopur
    [0.9, 174], // Mathura Yamuna plain
    [0.99, 212], // Hazrat Nizamuddin
    [1.0, 216], // NDLS New Delhi
  ];

  const t = Math.max(0, Math.min(1, fraction));
  for (let i = 0; i < anchors.length - 1; i += 1) {
    const [x0, y0] = anchors[i]!;
    const [x1, y1] = anchors[i + 1]!;
    if (t >= x0 && t <= x1) {
      const localT = x1 > x0 ? (t - x0) / (x1 - x0) : 0;
      const smooth = y0 + (y1 - y0) * (localT * localT * (3 - 2 * localT));
      const microUndulation = Math.sin(t * 74) * 6 + Math.cos(t * 149) * 3;
      return Math.round(Math.max(4, smooth + microUndulation));
    }
  }
  return 216;
}

/**
 * Generates an explicitly labeled simulated elevation profile using the journey's
 * validated geometry without making network requests.
 */
export function buildDemoElevationProfile(
  journey: TrainJourneyResponse,
  scenario: string | null | undefined
): ElevationProfileResponse {
  const scheduledRoute = journey.routeGeometry?.scheduledRoute ?? null;
  if (!scheduledRoute || !journey.routeGeometry?.hasValidTrackGeometry) {
    throw new ElevationServiceError(
      "MISSING_GEOMETRY",
      422,
      "Valid railway track geometry is unavailable in this demo scenario (schematic fallback only)."
    );
  }

  const corridor = sampleValidatedRouteGeometry(scheduledRoute, journey.stops, journey);
  if (!corridor || corridor.points.length === 0) {
    throw new ElevationServiceError(
      "MISSING_GEOMETRY",
      422,
      "Unable to sample coordinate points from demo route geometry."
    );
  }

  const isPartialScenario = scenario === "partial";
  const totalKm = Math.max(1, corridor.totalGeometryKm);

  const elevations: (number | null)[] = [];
  const dataKinds: ("sampled" | "nodata" | "out-of-bounds")[] = [];

  for (const pt of corridor.points) {
    const fraction = pt.chainageKm / totalKm;
    // Simulate a realistic NoData void band along ~18%..34% (ST..BRC) and ~54%..64% for `partial`.
    if (
      isPartialScenario &&
      ((fraction >= 0.17 && fraction <= 0.33) || (fraction >= 0.55 && fraction <= 0.65))
    ) {
      elevations.push(null);
      dataKinds.push("nodata");
    } else {
      elevations.push(evaluateSimulatedTerrainMeters(fraction));
      dataKinds.push("sampled");
    }
  }

  const warnings: string[] = [
    "Simulated COP90-scale demo elevation profile — no OpenTopography API requests were made.",
  ];
  if (isPartialScenario) {
    warnings.push(
      "Simulated NoData void bands along Surat–Vadodara and Chambal approaches demonstrate gap handling without interpolation."
    );
  }

  const staticProfile = buildStaticElevationProfile({
    trainNumber: journey.trainNumber,
    departureDate: journey.departureDate,
    corridor,
    elevations,
    dataKinds,
    dataset: "COP90",
    samplingMethod: "bilinear",
    verticalDatum: "EGM2008 geoid (simulated COP90 baseline, metres)",
    isSimulated: true,
    requestCountUsed: 0,
    estimatedRasterMemoryBytes: 0,
    warnings,
  });

  return applyJourneyTelemetryToElevationProfile(
    staticProfile,
    corridor,
    journey,
    false
  );
}
