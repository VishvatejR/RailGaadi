import type { Metadata } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { FullscreenMapView } from "@/components/journey/fullscreen-map-view";
import { JourneyMapSkeleton } from "@/components/journey/journey-map-skeleton";
import { resolveJourneyPageInitialData } from "@/lib/security/journey-page-loader";

export async function generateMetadata({
  params,
}: PageProps<"/journey/[number]/[date]/map">): Promise<Metadata> {
  const { number, date } = await params;
  const decodedNumber = decodeURIComponent(number);
  const decodedDate = decodeURIComponent(date);

  return {
    title: `Route Map — Train ${decodedNumber} (${decodedDate}) — RailGaadi`,
    description: `Full-viewport interactive dark railway route map for train ${decodedNumber} departing ${decodedDate} (IST).`,
  };
}

async function FullscreenMapLoader({
  params,
  searchParams,
}: Pick<PageProps<"/journey/[number]/[date]/map">, "params" | "searchParams">) {
  await connection();

  const { number, date } = await params;
  const resolvedSearchParams = await searchParams;
  const headerList = await headers();
  const trainNumber = decodeURIComponent(number);
  const departureDate = decodeURIComponent(date);

  const readParam = (key: string): string | null =>
    typeof resolvedSearchParams[key] === "string"
      ? (resolvedSearchParams[key] as string)
      : null;

  const initialUrlCamera = {
    lng: readParam("lng"),
    lat: readParam("lat"),
    zoom: readParam("zoom"),
    bearing: readParam("bearing"),
    pitch: readParam("pitch"),
    follow: readParam("follow"),
  };

  const resolved = await resolveJourneyPageInitialData({
    trainNumber,
    departureDate,
    searchParams: resolvedSearchParams,
    headers: headerList,
    allowMixedSubParams: false,
  });

  return (
    <FullscreenMapView
      key={`${trainNumber}::${departureDate}::${resolved.demoScenario ?? "live"}`}
      trainNumber={trainNumber}
      departureDate={departureDate}
      demoScenario={resolved.demoScenario}
      capabilities={resolved.capabilities}
      initialJourney={resolved.initialJourney}
      initialError={resolved.initialError}
      initialUrlCamera={initialUrlCamera}
    />
  );
}

export default function FullscreenJourneyMapPage({
  params,
  searchParams,
}: PageProps<"/journey/[number]/[date]/map">) {
  return (
    <Suspense fallback={<JourneyMapSkeleton variant="fullscreen" />}>
      <FullscreenMapLoader params={params} searchParams={searchParams} />
    </Suspense>
  );
}
