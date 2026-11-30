import along from "@turf/along";
import { lineString } from "@turf/helpers";
import turfLength from "@turf/length";
import {
  isSupportedDemoJourneyScenario,
  isSupportedDemoJourneyTrainNumber,
} from "../capabilities";
import { shiftIsoDate } from "./dates";
import { parseRailRadarLiveResponse } from "./validation";
import type {
  LngLatTuple,
  TrainJourneyResponse,
  TrainSearchResult,
} from "./types";

export type DemoScenario =
  | "running"
  | "completed"
  | "dense"
  | "estimated"
  | "stale"
  | "outdated"
  | "diverted"
  | "schematic"
  | "cancelled"
  | "missing-location"
  | "partial";

/**
 * Authentic Western Railway -> West Central -> Northern Railway corridor vertices `[lng, lat]`
 * along Mumbai Central (MMCT) -> New Delhi (NDLS) for deterministic zero-quota map verification.
 */
const RAJDHANI_CORRIDOR_COORDS: readonly LngLatTuple[] = [
  [72.8195, 18.969], // MMCT Mumbai Central
  [72.8396, 19.0185], // Dadar / Bandra corridor
  [72.8567, 19.229], // BVI Borivali
  [72.8112, 19.418], // Vasai Road
  [72.7324, 19.696], // Palghar
  [72.739, 19.992], // Dahanu Road
  [72.912, 20.371], // Vapi
  [72.934, 20.61], // Valsad
  [72.927, 20.946], // Navsari
  [72.8407, 21.2049], // ST Surat
  [73.012, 21.628], // Ankleshwar
  [72.996, 21.705], // Bharuch Jn
  [73.1808, 22.3106], // BRC Vadodara Jn
  [73.619, 22.776], // GDA Godhra Jn
  [74.256, 22.836], // DHD Dahod
  [74.539, 22.912], // MGN Meghnagar
  [75.0493, 23.3347], // RTM Ratlam Jn
  [75.4173, 23.4573], // NAD Nagda Jn
  [75.639, 24.186], // SGZ Shamgarh
  [75.826, 24.415], // BWM Bhawani Mandi
  [75.948, 24.645], // RMA Ramganj Mandi
  [75.8573, 25.2232], // KOTA Kota Jn
  [76.171, 25.672], // LKE Lakheri
  [76.3571, 26.0173], // SWM Sawai Madhopur Jn
  [76.7261, 26.473], // GGC Gangapur City
  [77.037, 26.737], // HAN Hindaun City
  [77.287, 26.909], // BXN Bayana Jn
  [77.493, 27.2173], // BTE Bharatpur Jn
  [77.6737, 27.4924], // MTJ Mathura Jn
  [77.332, 28.148], // PWL Palwal
  [77.311, 28.409], // FDB Faridabad
  [77.251, 28.589], // NZM Hazrat Nizamuddin
  [77.2197, 28.6428], // NDLS New Delhi
];

function buildBaseStops(
  day1: string,
  day2: string,
  trainState: "running-kota-swm" | "stale-mtj-ndls" | "missing" | "cancelled"
) {
  if (trainState === "cancelled") {
    return [
      {
        sequence: 1,
        stationCode: "MMCT",
        stationName: "Mumbai Central",
        isHalt: true,
        status: "cancelled",
        scheduledDeparture: `${day1}T17:00:00+05:30`,
        departureDay: 1,
        distance: 0,
        lat: 18.969,
        lng: 72.8195,
      },
      {
        sequence: 4,
        stationCode: "BRC",
        stationName: "Vadodara Jn",
        isHalt: true,
        status: "cancelled",
        scheduledArrival: `${day1}T21:14:00+05:30`,
        arrivalDay: 1,
        distance: 392.4,
        lat: 22.3106,
        lng: 73.1808,
      },
      {
        sequence: 6,
        stationCode: "KOTA",
        stationName: "Kota Jn",
        isHalt: true,
        status: "cancelled",
        scheduledArrival: `${day2}T03:15:00+05:30`,
        arrivalDay: 2,
        distance: 920.5,
        lat: 25.2232,
        lng: 75.8573,
      },
      {
        sequence: 9,
        stationCode: "NDLS",
        stationName: "New Delhi",
        isHalt: true,
        status: "cancelled",
        scheduledArrival: `${day2}T08:32:00+05:30`,
        arrivalDay: 2,
        distance: 1388.9,
        lat: 28.6428,
        lng: 77.2197,
      },
    ];
  }

  if (trainState === "missing") {
    return [
      {
        sequence: 1,
        stationCode: "MMCT",
        stationName: "Mumbai Central",
        isHalt: true,
        status: "departed",
        scheduledDeparture: `${day1}T17:00:00+05:30`,
        departureDay: 1,
        distance: 0,
        lat: 18.969,
        lng: 72.8195,
      },
      {
        sequence: 3,
        stationCode: "ST",
        stationName: "Surat",
        isHalt: true,
        status: "upcoming",
        scheduledArrival: `${day1}T19:43:00+05:30`,
        arrivalDay: 1,
        distance: 263.1,
        lat: 21.2049,
        lng: 72.8407,
      },
      {
        sequence: 9,
        stationCode: "NDLS",
        stationName: "New Delhi",
        isHalt: true,
        status: "upcoming",
        scheduledArrival: `${day2}T08:32:00+05:30`,
        arrivalDay: 2,
        lat: 28.6428,
        lng: 77.2197,
      },
    ];
  }

  const isStaleNearNdls = trainState === "stale-mtj-ndls";

  return [
    {
      sequence: 1,
      stationCode: "MMCT",
      stationName: "Mumbai Central",
      isHalt: true,
      status: "departed",
      scheduledDeparture: `${day1}T17:00:00+05:30`,
      departureDay: 1,
      actualDeparture: `${day1}T17:01:00+05:30`,
      provenance: "observed",
      delayDeparture: 1,
      platform: "1",
      distance: 0,
      lat: 18.969,
      lng: 72.8195,
    },
    {
      sequence: 2,
      stationCode: "BVI",
      stationName: "Borivali",
      isHalt: true,
      status: "departed",
      scheduledArrival: `${day1}T17:22:00+05:30`,
      scheduledDeparture: `${day1}T17:24:00+05:30`,
      arrivalDay: 1,
      departureDay: 1,
      actualArrival: `${day1}T17:24:00+05:30`,
      actualDeparture: `${day1}T17:26:00+05:30`,
      provenance: "observed",
      delayArrival: 2,
      delayDeparture: 2,
      platform: "4",
      distance: 30.1,
      lat: 19.229,
      lng: 72.8567,
    },
    {
      sequence: 3,
      stationCode: "ST",
      stationName: "Surat",
      isHalt: true,
      status: "departed",
      scheduledArrival: `${day1}T19:43:00+05:30`,
      scheduledDeparture: `${day1}T19:48:00+05:30`,
      arrivalDay: 1,
      departureDay: 1,
      actualArrival: `${day1}T19:46:00+05:30`,
      actualDeparture: `${day1}T19:50:00+05:30`,
      provenance: "observed",
      delayArrival: 3,
      delayDeparture: 2,
      platform: "1",
      distance: 263.1,
      lat: 21.2049,
      lng: 72.8407,
    },
    {
      sequence: 4,
      stationCode: "BRC",
      stationName: "Vadodara Jn",
      isHalt: true,
      status: "departed",
      scheduledArrival: `${day1}T21:14:00+05:30`,
      scheduledDeparture: `${day1}T21:24:00+05:30`,
      arrivalDay: 1,
      departureDay: 1,
      actualArrival: `${day1}T21:18:00+05:30`,
      actualDeparture: `${day1}T21:28:00+05:30`,
      provenance: "observed",
      delayArrival: 4,
      delayDeparture: 4,
      platform: "2",
      distance: 392.4,
      lat: 22.3106,
      lng: 73.1808,
    },
    {
      sequence: 5,
      stationCode: "RTM",
      stationName: "Ratlam Jn",
      isHalt: true,
      status: "departed",
      scheduledArrival: `${day2}T00:10:00+05:30`,
      scheduledDeparture: `${day2}T00:13:00+05:30`,
      arrivalDay: 2,
      departureDay: 2,
      actualArrival: `${day2}T00:16:00+05:30`,
      actualDeparture: `${day2}T00:19:00+05:30`,
      provenance: "observed",
      delayArrival: 6,
      delayDeparture: 6,
      platform: "4",
      distance: 653.4,
      lat: 23.3347,
      lng: 75.0493,
    },
    {
      sequence: 6,
      stationCode: "KOTA",
      stationName: "Kota Jn",
      isHalt: true,
      status: "departed",
      scheduledArrival: `${day2}T03:15:00+05:30`,
      scheduledDeparture: `${day2}T03:20:00+05:30`,
      arrivalDay: 2,
      departureDay: 2,
      actualArrival: `${day2}T03:23:00+05:30`,
      actualDeparture: `${day2}T03:28:00+05:30`,
      provenance: "observed",
      delayArrival: 8,
      delayDeparture: 8,
      platform: "1",
      distance: 920.5,
      lat: 25.2232,
      lng: 75.8573,
    },
    {
      sequence: 7,
      stationCode: "SWM",
      stationName: "Sawai Madhopur Jn",
      isHalt: true,
      status: isStaleNearNdls ? "departed" : "upcoming",
      scheduledArrival: `${day2}T04:32:00+05:30`,
      scheduledDeparture: `${day2}T04:34:00+05:30`,
      arrivalDay: 2,
      departureDay: 2,
      actualArrival: `${day2}T04:40:00+05:30`,
      actualDeparture: isStaleNearNdls ? `${day2}T04:42:00+05:30` : undefined,
      provenance: isStaleNearNdls ? "observed" : "predicted",
      delayArrival: 8,
      delayDeparture: isStaleNearNdls ? 8 : undefined,
      platform: "1",
      distance: 1028.4,
      lat: 26.0173,
      lng: 76.3571,
    },
    {
      sequence: 8,
      stationCode: "MTJ",
      stationName: "Mathura Jn",
      isHalt: true,
      status: isStaleNearNdls ? "departed" : "upcoming",
      scheduledArrival: `${day2}T06:28:00+05:30`,
      scheduledDeparture: `${day2}T06:30:00+05:30`,
      arrivalDay: 2,
      departureDay: 2,
      actualArrival: isStaleNearNdls
        ? `${day2}T06:40:00+05:30`
        : `${day2}T06:36:00+05:30`,
      actualDeparture: isStaleNearNdls ? `${day2}T06:42:00+05:30` : undefined,
      provenance: isStaleNearNdls ? "observed" : "predicted",
      delayArrival: isStaleNearNdls ? 12 : 8,
      platform: "2",
      distance: 1244.1,
      lat: 27.4924,
      lng: 77.6737,
    },
    {
      sequence: 9,
      stationCode: "NDLS",
      stationName: "New Delhi",
      isHalt: true,
      status: "upcoming",
      scheduledArrival: `${day2}T08:32:00+05:30`,
      arrivalDay: 2,
      actualArrival: isStaleNearNdls
        ? `${day2}T08:44:00+05:30`
        : `${day2}T08:40:00+05:30`,
      provenance: "predicted",
      delayArrival: isStaleNearNdls ? 12 : 8,
      platform: "3",
      distance: 1388.9,
      lat: 28.6428,
      lng: 77.2197,
    },
  ];
}

/**
 * Generates a deterministic 100-station dense corridor fixture (11 passenger halts + 89
 * intermediate crossing stations, including close terminal `NZM` near `NDLS`) to test
 * progressive zoom visibility and symbol collision handling cleanly with zero API quota.
 */
function buildDenseCorridorStops(day1: string, day2: string) {
  const trackLine = lineString(RAJDHANI_CORRIDOR_COORDS.map((c) => [c[0], c[1]]));
  const trackKm = turfLength(trackLine, { units: "kilometers" });
  const totalRailKm = 1388.9;

  // 11 scheduled passenger halts along the 100-stop corridor (mirrors 12002 halt/pass ratio)
  const majorHalts = new Map<
    number,
    {
      code: string;
      name: string;
      status: "departed" | "upcoming";
      schedArr?: string;
      schedDep?: string;
      actArr?: string;
      actDep?: string;
      day: number;
      provenance?: "observed" | "predicted";
      delay?: number;
      platform?: string;
    }
  >([
    [
      1,
      {
        code: "MMCT",
        name: "Mumbai Central",
        status: "departed",
        schedDep: `${day1}T17:00:00+05:30`,
        actDep: `${day1}T17:01:00+05:30`,
        day: 1,
        provenance: "observed",
        delay: 1,
        platform: "1",
      },
    ],
    [
      3,
      {
        code: "BVI",
        name: "Borivali",
        status: "departed",
        schedArr: `${day1}T17:22:00+05:30`,
        schedDep: `${day1}T17:24:00+05:30`,
        actArr: `${day1}T17:20:00+05:30`,
        actDep: `${day1}T17:24:00+05:30`,
        day: 1,
        provenance: "observed",
        delay: -2,
        platform: "4",
      },
    ],
    [
      11,
      {
        code: "VAPI",
        name: "Vapi",
        status: "departed",
        schedArr: `${day1}T18:54:00+05:30`,
        schedDep: `${day1}T18:56:00+05:30`,
        actArr: `${day1}T18:58:00+05:30`,
        actDep: `${day1}T19:00:00+05:30`,
        day: 1,
        provenance: "observed",
        delay: 4,
        platform: "2",
      },
    ],
    [
      20,
      {
        code: "ST",
        name: "Surat",
        status: "departed",
        schedArr: `${day1}T19:43:00+05:30`,
        schedDep: `${day1}T19:48:00+05:30`,
        actArr: `${day1}T19:55:00+05:30`,
        actDep: `${day1}T19:59:00+05:30`,
        day: 1,
        provenance: "observed",
        delay: 12,
        platform: "1",
      },
    ],
    [
      29,
      {
        code: "BRC",
        name: "Vadodara Jn",
        status: "departed",
        schedArr: `${day1}T21:14:00+05:30`,
        schedDep: `${day1}T21:24:00+05:30`,
        actArr: `${day1}T21:32:00+05:30`,
        actDep: `${day1}T21:39:00+05:30`,
        day: 1,
        provenance: "observed",
        delay: 18,
        platform: "2",
      },
    ],
    [
      48,
      {
        code: "RTM",
        name: "Ratlam Jn",
        status: "departed",
        schedArr: `${day2}T00:10:00+05:30`,
        schedDep: `${day2}T00:13:00+05:30`,
        actArr: `${day2}T00:21:00+05:30`,
        actDep: `${day2}T00:24:00+05:30`,
        day: 2,
        provenance: "observed",
        delay: 11,
        platform: "4",
      },
    ],
    [
      67,
      {
        code: "KOTA",
        name: "Kota Jn",
        status: "departed",
        schedArr: `${day2}T03:15:00+05:30`,
        schedDep: `${day2}T03:20:00+05:30`,
        actArr: `${day2}T03:23:00+05:30`,
        actDep: `${day2}T03:28:00+05:30`,
        day: 2,
        provenance: "observed",
        delay: 8,
        platform: "1",
      },
    ],
    [
      75,
      {
        code: "SWM",
        name: "Sawai Madhopur Jn",
        status: "upcoming",
        schedArr: `${day2}T04:32:00+05:30`,
        schedDep: `${day2}T04:34:00+05:30`,
        actArr: `${day2}T04:40:00+05:30`,
        day: 2,
        provenance: "predicted",
        delay: 8,
        platform: "1",
      },
    ],
    [
      90,
      {
        code: "MTJ",
        name: "Mathura Jn",
        status: "upcoming",
        schedArr: `${day2}T06:28:00+05:30`,
        schedDep: `${day2}T06:30:00+05:30`,
        actArr: `${day2}T06:34:00+05:30`,
        day: 2,
        provenance: "predicted",
        delay: 6,
        platform: "2",
      },
    ],
    [
      99,
      {
        code: "NZM",
        name: "Hazrat Nizamuddin",
        status: "upcoming",
        schedArr: `${day2}T08:16:00+05:30`,
        schedDep: `${day2}T08:18:00+05:30`,
        actArr: `${day2}T08:21:00+05:30`,
        day: 2,
        provenance: "predicted",
        delay: 5,
        platform: "5",
      },
    ],
    [
      100,
      {
        code: "NDLS",
        name: "New Delhi",
        status: "upcoming",
        schedArr: `${day2}T08:32:00+05:30`,
        actArr: `${day2}T08:36:00+05:30`,
        day: 2,
        provenance: "predicted",
        delay: 4,
        platform: "3",
      },
    ],
  ]);

  const stops = [];
  const trainStopCutoffSeq = 71; // Train has just passed intermediate station #71 between KOTA (67) and SWM (75)

  for (let seq = 1; seq <= 100; seq += 1) {
    const fraction = seq === 1 ? 0 : seq === 99 ? 0.9945 : (seq - 1) / 99;
    const pt = along(trackLine, fraction * trackKm, { units: "kilometers" });
    const [lng, lat] = pt.geometry.coordinates;
    const distanceKm = Math.round(fraction * totalRailKm * 10) / 10;

    const halt = majorHalts.get(seq);
    if (halt) {
      stops.push({
        sequence: seq,
        stationCode: halt.code,
        stationName: halt.name,
        isHalt: true,
        status: halt.status,
        scheduledArrival: halt.schedArr ?? null,
        scheduledDeparture: halt.schedDep ?? null,
        arrivalDay: halt.schedArr ? halt.day : null,
        departureDay: halt.schedDep ? halt.day : null,
        actualArrival: halt.actArr ?? undefined,
        actualDeparture: halt.actDep ?? undefined,
        provenance: halt.provenance,
        delayArrival: halt.delay,
        delayDeparture: halt.delay,
        platform: halt.platform ?? null,
        distance: distanceKm,
        lat,
        lng,
      });
    } else {
      const code = `BL${String(seq).padStart(2, "0")}`;
      stops.push({
        sequence: seq,
        stationCode: code,
        stationName: `Block Post ${seq}`,
        isHalt: false,
        status: seq <= trainStopCutoffSeq ? "departed" : "upcoming",
        distance: distanceKm,
        lat,
        lng,
      });
    }
  }

  return stops;
}

function resolveDemoTrainIdentity(displayNumber: string): {
  readonly name: string;
  readonly type: string;
  readonly category: string;
  readonly runDays: readonly string[];
} {
  if (displayNumber === "02951") {
    return {
      name: "Mumbai Central - New Delhi AC Special",
      type: "Special",
      category: "AC Special",
      runDays: ["mon", "wed", "fri"],
    };
  }
  return {
    name: "Mumbai Central - New Delhi Tejas Rajdhani Express",
    type: "Rajdhani Express",
    category: "Premium",
    runDays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
  };
}

/**
 * Returns deterministic, explicitly labeled demo fixture data for UI and geospatial map
 * verification without consuming RailRadar API quota. Never used as a fallback for live failures.
 */
export function buildDemoJourneyFixture(
  scenarioRaw: string | undefined,
  trainNumber: string,
  departureDate: string,
  nowMs?: number
): TrainJourneyResponse | null {
  if (
    !isSupportedDemoJourneyScenario(scenarioRaw) ||
    !isSupportedDemoJourneyTrainNumber(trainNumber)
  ) {
    return null;
  }

  const displayNumber = trainNumber.trim();
  const demoIdentity = resolveDemoTrainIdentity(displayNumber);
  const displayDate = /^\d{4}-\d{2}-\d{2}$/.test(departureDate)
    ? departureDate
    : "2026-11-24";
  const day1 = displayDate;
  const day2 = shiftIsoDate(displayDate, 1);

  const geoEnvelope = {
    trainNumber: displayNumber,
    format: "geojson",
    geojson: {
      type: "Feature",
      properties: { trainNumber: displayNumber },
      geometry: {
        type: "LineString",
        coordinates: RAJDHANI_CORRIDOR_COORDS.map((c) => [c[0], c[1]]),
      },
    },
  };

  if (scenarioRaw === "completed") {
    const snapshotIso = `${day2}T08:45:00+05:30`;
    const evalMs = nowMs ?? Date.parse(snapshotIso) + 60_000;
    const completedRoute = buildBaseStops(day1, day2, "stale-mtj-ndls").map(
      (stop) =>
        stop.sequence === 9
          ? {
              ...stop,
              status: "arrived" as const,
              actualArrival: `${day2}T08:40:00+05:30`,
              provenance: "observed" as const,
              delayArrival: 8,
            }
          : stop
    );

    const parsed = parseRailRadarLiveResponse(
      {
        success: true,
        data: {
          trainNumber: displayNumber,
          trainName: demoIdentity.name,
          startDate: displayDate,
          lastUpdatedAt:
            nowMs !== undefined ? new Date(nowMs - 60_000).toISOString() : snapshotIso,
          status: "completed",
          delayMinutes: 8,
          isLive: false,
          trackingMode: "real-time",
          train: {
            number: displayNumber,
            name: demoIdentity.name,
            type: demoIdentity.type,
            category: demoIdentity.category,
            source: { code: "MMCT", name: "Mumbai Central" },
            destination: { code: "NDLS", name: "New Delhi" },
            runDays: [...demoIdentity.runDays],
            distance: 1388.9,
          },
          currentLocation: {
            stationCode: "NDLS",
            stationName: "New Delhi",
            sequence: 9,
            status: "arrived",
            isHalt: true,
            coordinates: { lat: 28.6428, lng: 77.2197 },
            distanceFromOriginKm: 1388.9,
            distanceFromLastStationKm: 0,
            segmentProgress: 1,
            speedKmh: 0,
            delayMinutes: 8,
          },
          previousHalt: {
            stationCode: "NDLS",
            stationName: "New Delhi",
            sequence: 9,
            distance: 1388.9,
          },
          nextHalt: null,
          exceptions: [],
          geometry: geoEnvelope,
          route: completedRoute,
        },
      },
      { nowMs: evalMs }
    );

    return {
      ...parsed,
      routeGeometry: parsed.routeGeometry
        ? {
            ...parsed.routeGeometry,
            scheduledRoute: parsed.routeGeometry.scheduledRoute
              ? {
                  ...parsed.routeGeometry.scheduledRoute,
                  source: "demo",
                }
              : null,
          }
        : null,
      isDemo: true,
    };
  }

  if (scenarioRaw === "cancelled") {
    const evalMs = nowMs ?? Date.parse(`${day2}T01:00:00+05:30`);
    const parsed = parseRailRadarLiveResponse(
      {
        success: true,
        data: {
          trainNumber: displayNumber,
          trainName: demoIdentity.name,
          startDate: displayDate,
          lastUpdatedAt: `${day1}T15:30:00+05:30`,
          status: "cancelled",
          delayMinutes: null,
          isLive: true,
          trackingMode: "none",
          train: {
            number: displayNumber,
            name: demoIdentity.name,
            type: demoIdentity.type,
            category: demoIdentity.category,
            source: { code: "MMCT", name: "Mumbai Central" },
            destination: { code: "NDLS", name: "New Delhi" },
            runDays: [...demoIdentity.runDays],
            distance: 1388.9,
          },
          currentLocation: null,
          previousHalt: null,
          nextHalt: null,
          exceptions: [
            {
              type: "CANCELLED",
              message: "This service is cancelled for the selected origin departure date.",
            },
          ],
          geometry: geoEnvelope,
          route: buildBaseStops(day1, day2, "cancelled"),
        },
      },
      { nowMs: evalMs }
    );
    return { ...parsed, isDemo: true };
  }

  if (scenarioRaw === "missing-location") {
    const evalMs = nowMs ?? Date.parse(`${day1}T17:15:00+05:30`);
    const parsed = parseRailRadarLiveResponse(
      {
        success: true,
        data: {
          trainNumber: displayNumber,
          trainName: demoIdentity.name,
          startDate: displayDate,
          lastUpdatedAt: null,
          status: "running",
          delayMinutes: null,
          isLive: false,
          trackingMode: "none",
          train: {
            number: displayNumber,
            name: demoIdentity.name,
            type: demoIdentity.type,
            category: demoIdentity.category,
            source: { code: "MMCT", name: "Mumbai Central" },
            destination: { code: "NDLS", name: "New Delhi" },
            runDays: [...demoIdentity.runDays],
            distance: null,
          },
          currentLocation: null,
          previousHalt: null,
          nextHalt: null,
          exceptions: [],
          geometry: geoEnvelope,
          route: buildBaseStops(day1, day2, "missing"),
        },
      },
      { nowMs: evalMs }
    );
    return { ...parsed, isDemo: true };
  }

  if (scenarioRaw === "partial") {
    const snapshotIso = `${day1}T22:18:00+05:30`;
    const evalMs = nowMs ?? Date.parse(snapshotIso) + 5 * 60_000; // 5m stale snapshot
    const parsed = parseRailRadarLiveResponse(
      {
        success: true,
        data: {
          trainNumber: displayNumber,
          trainName: demoIdentity.name,
          startDate: displayDate,
          lastUpdatedAt:
            nowMs !== undefined ? new Date(nowMs - 5 * 60_000).toISOString() : snapshotIso,
          status: "running",
          delayMinutes: null,
          isLive: true,
          trackingMode: "real-time",
          train: {
            number: displayNumber,
            name: demoIdentity.name,
            type: demoIdentity.type,
            category: demoIdentity.category,
            source: { code: "MMCT", name: "Mumbai Central" },
            destination: { code: "NDLS", name: "New Delhi" },
            runDays: [...demoIdentity.runDays],
            distance: 0,
          },
          currentLocation: {
            stationCode: "BRC",
            stationName: "Vadodara Jn",
            sequence: 4,
            status: "departed",
            isHalt: true,
            coordinates: { lat: 22.3106, lng: 73.1808 },
          },
          previousHalt: {
            stationCode: "BRC",
            stationName: "Vadodara Jn",
            sequence: 4,
          },
          nextHalt: {
            stationCode: "KOTA",
            stationName: "Kota Jn",
            sequence: 6,
          },
          exceptions: [],
          geometry: geoEnvelope,
          route: [
            {
              sequence: 1,
              stationCode: "MMCT",
              stationName: "Mumbai Central",
              isHalt: true,
              status: "departed",
              scheduledDeparture: `${day1}T17:00:00+05:30`,
              departureDay: 1,
              actualDeparture: `${day1}T17:01:00+05:30`,
              provenance: "observed",
              delayDeparture: 1,
              lat: 18.969,
              lng: 72.8195,
            },
            {
              sequence: 2,
              stationCode: "BVI",
              stationName: "Borivali",
              isHalt: true,
              status: "departed",
              scheduledArrival: `${day1}T17:22:00+05:30`,
              arrivalDay: 1,
              actualArrival: `${day1}T17:20:00+05:30`,
              provenance: "observed",
              delayArrival: -2,
              lat: 19.229,
              lng: 72.8567,
            },
            {
              sequence: 3,
              stationCode: "ST",
              stationName: "Surat",
              isHalt: true,
              status: "departed",
              scheduledArrival: `${day1}T19:43:00+05:30`,
              arrivalDay: 1,
              lat: 21.2049,
              lng: 72.8407,
            },
            {
              sequence: 4,
              stationCode: "BRC",
              stationName: "Vadodara Jn",
              isHalt: true,
              status: "departed",
              scheduledArrival: `${day1}T21:14:00+05:30`,
              arrivalDay: 1,
              actualArrival: `${day1}T21:25:00+05:30`,
              provenance: "observed",
              delayArrival: 11,
              lat: 22.3106,
              lng: 73.1808,
            },
            {
              sequence: 5,
              stationCode: "RTM",
              stationName: "Ratlam Jn",
              isHalt: true,
              status: "upcoming",
              scheduledArrival: `${day2}T00:10:00+05:30`,
              arrivalDay: 2,
              lat: 23.3347,
              lng: 75.0493,
            },
            {
              sequence: 6,
              stationCode: "KOTA",
              stationName: "Kota Jn",
              isHalt: true,
              status: "upcoming",
              scheduledArrival: `${day2}T03:15:00+05:30`,
              arrivalDay: 2,
              actualArrival: `${day2}T03:24:00+05:30`,
              provenance: "predicted",
              delayArrival: 9,
              lat: 25.2232,
              lng: 75.8573,
            },
            {
              sequence: 7,
              stationCode: "NDLS",
              stationName: "New Delhi",
              isHalt: true,
              status: "upcoming",
              scheduledArrival: `${day2}T08:32:00+05:30`,
              arrivalDay: 2,
              actualArrival: `${day2}T08:40:00+05:30`,
              provenance: "predicted",
              delayArrival: 8,
              lat: 28.6428,
              lng: 77.2197,
            },
          ],
        },
      },
      { nowMs: evalMs }
    );
    return { ...parsed, isDemo: true };
  }

  const isStale = scenarioRaw === "stale";
  const isOutdated = scenarioRaw === "outdated";
  const isSchematic = scenarioRaw === "schematic";
  const isDiverted = scenarioRaw === "diverted";
  const isDense = scenarioRaw === "dense";
  const isEstimated = scenarioRaw === "estimated";

  const ageOffsetMs = isOutdated
    ? 14 * 60_000 // 14 minutes -> Outdated (>600s)
    : isStale
      ? 4 * 60_000 // 4 minutes -> Stale (>120s..600s)
      : 45_000; // 45 seconds -> Recent (0..120s)

  const nearDestination = isStale || isOutdated;

  // Keep observation timestamp strictly aligned with station timeline when caller omits explicit `nowMs`.
  const coherentSnapshotIso = nearDestination
    ? `${day2}T07:12:00+05:30`
    : `${day2}T04:04:00+05:30`;
  const lastUpdatedAtIso =
    nowMs !== undefined
      ? new Date(nowMs - ageOffsetMs).toISOString()
      : coherentSnapshotIso;
  const evalNowMs =
    nowMs !== undefined ? nowMs : Date.parse(coherentSnapshotIso) + ageOffsetMs;

  const denseStops = isDense ? buildDenseCorridorStops(day1, day2) : null;
  const currentLocation = isDense
    ? {
        stationCode: "BL71",
        stationName: "Block Post 71",
        sequence: 71,
        status: "departed",
        isHalt: false,
        coordinates: {
          lat: denseStops![70]!.lat,
          lng: denseStops![70]!.lng,
        },
        distanceFromOriginKm: denseStops![70]!.distance,
        distanceFromLastStationKm: 14,
        segmentProgress: 0,
        speedKmh: 122,
        bearingDegrees: 38,
        delayMinutes: 8,
      }
    : nearDestination
      ? {
          stationCode: "MTJ",
          stationName: "Mathura Jn",
          sequence: 8,
          status: "departed",
          isHalt: true,
          coordinates: { lat: 27.912, lng: 77.456 },
          distanceFromOriginKm: 1302.4,
          distanceFromLastStationKm: 58.3,
          segmentProgress: 0.4,
          speedKmh: 112,
          bearingDegrees: 344,
          delayMinutes: 12,
        }
      : isEstimated
        ? {
            stationCode: "KOTA",
            stationName: "Kota Jn",
            sequence: 6,
            status: "departed",
            isHalt: true,
            distanceFromOriginKm: 974.4,
            distanceFromLastStationKm: 53.9,
            segmentProgress: 0.5,
            speedKmh: 120,
            delayMinutes: 8,
          }
        : {
            stationCode: "KOTA",
            stationName: "Kota Jn",
            sequence: 6,
            status: "departed",
            isHalt: true,
            isDiverted,
            coordinates: isDiverted
              ? { lat: 25.812, lng: 75.945 }
              : undefined,
            distanceFromOriginKm: 974.4,
            distanceFromLastStationKm: 53.9,
            segmentProgress: 0.5,
            speedKmh: 124,
            delayMinutes: 8,
          };

  const parsed = parseRailRadarLiveResponse(
    {
      success: true,
      data: {
        trainNumber: displayNumber,
        trainName: demoIdentity.name,
        startDate: displayDate,
        lastUpdatedAt: lastUpdatedAtIso,
        status: "running",
        delayMinutes: nearDestination ? 12 : 8,
        isLive: !isEstimated,
        trackingMode: isEstimated ? "simulated" : "real-time",
        train: {
          number: displayNumber,
          name: demoIdentity.name,
          type: demoIdentity.type,
          category: demoIdentity.category,
          source: { code: "MMCT", name: "Mumbai Central" },
          destination: { code: "NDLS", name: "New Delhi" },
          runDays: [...demoIdentity.runDays],
          distance: 1388.9,
        },
        currentLocation,
        previousHalt: nearDestination
          ? {
              stationCode: "MTJ",
              stationName: "Mathura Jn",
              sequence: 8,
              distance: 1244.1,
            }
          : {
              stationCode: "KOTA",
              stationName: "Kota Jn",
              sequence: isDense ? 67 : 6,
              distance: 920.5,
            },
        nextHalt: nearDestination
          ? {
              stationCode: "NDLS",
              stationName: "New Delhi",
              sequence: 9,
              distance: 1388.9,
            }
          : {
              stationCode: "SWM",
              stationName: "Sawai Madhopur Jn",
              sequence: isDense ? 75 : 7,
              distance: 1028.4,
            },
        exceptions: isDiverted
          ? [
              {
                type: "DIVERTED",
                message:
                  "Diverted between Kota Jn and Sawai Madhopur Jn due to track block.",
              },
            ]
          : [],
        geometry: isSchematic ? undefined : geoEnvelope,
        route:
          denseStops ??
          buildBaseStops(
            day1,
            day2,
            nearDestination ? "stale-mtj-ndls" : "running-kota-swm"
          ),
      },
    },
    { nowMs: evalNowMs }
  );

  return {
    ...parsed,
    routeGeometry: parsed.routeGeometry
      ? {
          ...parsed.routeGeometry,
          scheduledRoute: parsed.routeGeometry.scheduledRoute
            ? {
                ...parsed.routeGeometry.scheduledRoute,
                source: "demo",
              }
            : null,
        }
      : null,
    isDemo: true,
  };
}

const DEMO_SEARCH_CATALOG: readonly TrainSearchResult[] = [
  {
    number: "02951",
    name: "Mumbai Central - New Delhi AC Special",
    originCode: "MMCT",
    originName: "Mumbai Central",
    destinationCode: "NDLS",
    destinationName: "New Delhi",
    runDays: ["mon", "wed", "fri"],
  },
  {
    number: "12951",
    name: "Mumbai Central - New Delhi Tejas Rajdhani Express",
    originCode: "MMCT",
    originName: "Mumbai Central",
    destinationCode: "NDLS",
    destinationName: "New Delhi",
    runDays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
  },
  {
    number: "12952",
    name: "New Delhi - Mumbai Central Tejas Rajdhani Express",
    originCode: "NDLS",
    originName: "New Delhi",
    destinationCode: "MMCT",
    destinationName: "Mumbai Central",
    runDays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
  },
  {
    number: "12002",
    name: "Rani Kamalapati - New Delhi Shatabdi Express",
    originCode: "RKMP",
    originName: "Rani Kamalapati",
    destinationCode: "NDLS",
    destinationName: "New Delhi",
    runDays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
  },
];

/**
 * Deterministic local search catalog used when `?demo=saved` is active
 * in browser verification, requiring zero RailRadar upstream requests.
 */
export function buildDemoSearchResults(query: string): readonly TrainSearchResult[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return [];
  }
  return DEMO_SEARCH_CATALOG.filter(
    (train) =>
      train.number.toLowerCase().includes(normalized) ||
      train.name.toLowerCase().includes(normalized) ||
      (train.originCode?.toLowerCase().includes(normalized) ?? false) ||
      (train.destinationCode?.toLowerCase().includes(normalized) ?? false)
  );
}

/**
 * Curated runnable catalog for Portfolio showcase mode (every returned train has
 * complete synthetic corridor geometry, timeline, elevation, weather, and explore fixtures).
 */
export function buildPortfolioSearchResults(
  query: string
): readonly TrainSearchResult[] {
  return buildDemoSearchResults(query).filter((train) =>
    isSupportedDemoJourneyTrainNumber(train.number)
  );
}
