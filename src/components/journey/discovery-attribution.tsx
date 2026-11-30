"use client";

import {
  Building2,
  Compass,
  Landmark,
  Mountain,
  TrainFront,
  Waves,
} from "lucide-react";
import type { DiscoveryCategory, DiscoveryFilterGroup } from "@/lib/discovery/types";

interface OpenStreetMapAttributionProps {
  readonly dark?: boolean;
  readonly compact?: boolean;
}

/**
 * Mandatory OpenStreetMap ODbL attribution link clearly separated from RailRadar live tracking data.
 */
export function OpenStreetMapAttribution({
  dark = false,
  compact = false,
}: OpenStreetMapAttributionProps) {
  return (
    <div
      className={`inline-flex flex-wrap items-center gap-1.5 text-[11px] leading-snug ${
        dark ? "text-slate-300" : "text-ink-muted"
      }`}
    >
      <span>
        Geographical data{" "}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener noreferrer"
          className={`font-medium underline underline-offset-2 ${
            dark ? "text-sky-300 hover:text-sky-200" : "text-accent hover:text-accent-hover"
          }`}
        >
          © OpenStreetMap contributors
        </a>
      </span>
      {!compact ? (
        <span className={dark ? "text-slate-400" : "text-ink-muted"}>
          (ODbL · Overpass API · Independent from live train status)
        </span>
      ) : null}
    </div>
  );
}

export function getDiscoveryCategoryColorHex(category: DiscoveryCategory): string {
  switch (category) {
    case "waterbody":
      return "#06B6D4"; // Cyan - rivers/lakes
    case "peak_pass":
      return "#10B981"; // Emerald - mountains/passes/ghats
    case "railway_structure":
      return "#F59E0B"; // Amber - railway bridges & tunnels
    case "landmark":
      return "#A855F7"; // Violet - monuments & attractions
    case "settlement":
    default:
      return "#94A3B8"; // Slate - cities & towns
  }
}

export function getDiscoveryGroupLabel(group: DiscoveryFilterGroup): string {
  switch (group) {
    case "nature":
      return "Nature";
    case "landmarks":
      return "Landmarks";
    case "railway":
      return "Railway";
    case "cities":
      return "Cities";
    case "all":
    default:
      return "All";
  }
}

export function DiscoveryCategoryIcon({
  category,
  className = "h-4 w-4",
}: {
  readonly category: DiscoveryCategory;
  readonly className?: string;
}) {
  switch (category) {
    case "waterbody":
      return <Waves className={`${className} text-cyan-600`} aria-hidden="true" />;
    case "peak_pass":
      return <Mountain className={`${className} text-emerald-600`} aria-hidden="true" />;
    case "railway_structure":
      return <TrainFront className={`${className} text-amber-600`} aria-hidden="true" />;
    case "landmark":
      return <Landmark className={`${className} text-purple-600`} aria-hidden="true" />;
    case "settlement":
      return <Building2 className={`${className} text-slate-600`} aria-hidden="true" />;
    default:
      return <Compass className={`${className} text-accent`} aria-hidden="true" />;
  }
}
