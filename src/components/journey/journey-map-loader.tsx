"use client";

import dynamic from "next/dynamic";
import type {
  DiscoveryFilterGroup,
  JourneyDiscoveryResponse,
} from "@/lib/discovery/types";
import type { SelectedElevationMapSample } from "@/lib/elevation/types";
import type { TrainJourneyResponse } from "@/lib/railradar/types";
import type { JourneyWeatherResponse } from "@/lib/weather/types";
import { JourneyMapSkeleton } from "./journey-map-skeleton";

const LazyJourneyMap = dynamic(
  () => import("./journey-map").then((mod) => mod.JourneyMap),
  {
    ssr: false,
    loading: () => <JourneyMapSkeleton variant="dashboard" />,
  }
);

const LazyFullscreenJourneyMap = dynamic(
  () => import("./journey-map").then((mod) => mod.JourneyMap),
  {
    ssr: false,
    loading: () => <JourneyMapSkeleton variant="fullscreen" />,
  }
);

export interface JourneyMapLoaderProps {
  readonly journey: TrainJourneyResponse;
  readonly demoScenario?: string | null;
  readonly variant?: "dashboard" | "fullscreen";
  readonly selectedStationKey?: string | null;
  readonly onSelectStation?: (stationKey: string | null) => void;
  readonly selectedElevationSample?: SelectedElevationMapSample | null;
  readonly onClearElevationSample?: () => void;
  readonly weatherData?: JourneyWeatherResponse | null;
  readonly weatherLoading?: boolean;
  readonly showWeatherLayer?: boolean;
  readonly onToggleWeatherLayer?: () => void;
  readonly selectedWeatherLocationKey?: string | null;
  readonly onSelectWeatherLocation?: (locationKey: string | null) => void;
  readonly discoveryData?: JourneyDiscoveryResponse | null;
  readonly discoveryLoading?: boolean;
  readonly showExploreLayer?: boolean;
  readonly onToggleExploreLayer?: () => void;
  readonly selectedDiscoveryFeatureId?: string | null;
  readonly onSelectDiscoveryFeature?: (featureId: string | null) => void;
  readonly exploreFilterGroup?: DiscoveryFilterGroup;
  readonly onOpenCompanion?: (subTab?: "weather" | "explore") => void;
  readonly mapTilesEnabled?: boolean;
  readonly mapTilesDisabledReason?: string;
  readonly portfolioMapMode?: boolean;
  readonly weatherFeatureEnabled?: boolean;
  readonly exploreFeatureEnabled?: boolean;
  readonly initialUrlCamera?: {
    readonly lng?: string | null;
    readonly lat?: string | null;
    readonly zoom?: string | null;
    readonly bearing?: string | null;
    readonly pitch?: string | null;
    readonly follow?: string | null;
  };
}

/**
 * Client-side Next.js dynamic loader wrapper (`ssr: false`) ensuring MapLibre GL JS
 * is code-split cleanly out of initial HTML SSR and page bundles.
 */
export function JourneyMapLoader(props: JourneyMapLoaderProps) {
  if (props.variant === "fullscreen") {
    return <LazyFullscreenJourneyMap {...props} />;
  }

  return <LazyJourneyMap {...props} />;
}
