import type { Metadata } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { JourneyDashboard } from "@/components/journey/journey-dashboard";
import { JourneyDashboardSkeleton } from "@/components/journey/journey-dashboard-skeleton";
import { getIstTodayDateString } from "@/lib/railradar/dates";
import { resolveJourneyPageInitialData } from "@/lib/security/journey-page-loader";

export async function generateMetadata({
  params,
}: PageProps<"/journey/[number]/[date]">): Promise<Metadata> {
  const { number, date } = await params;
  const decodedNumber = decodeURIComponent(number);
  const decodedDate = decodeURIComponent(date);

  return {
    title: `Train ${decodedNumber} (${decodedDate}) — RailGaadi`,
    description: `Live running status and station timeline for Indian Railways train ${decodedNumber} departing origin on ${decodedDate} (IST).`,
  };
}

async function JourneyServerLoader({
  params,
  searchParams,
}: Pick<PageProps<"/journey/[number]/[date]">, "params" | "searchParams">) {
  await connection();

  const { number, date } = await params;
  const resolvedSearchParams = await searchParams;
  const headerList = await headers();
  const trainNumber = decodeURIComponent(number);
  const departureDate = decodeURIComponent(date);
  const istToday = getIstTodayDateString();

  const resolved = await resolveJourneyPageInitialData({
    trainNumber,
    departureDate,
    searchParams: resolvedSearchParams,
    headers: headerList,
    allowMixedSubParams: true,
  });

  return (
    <JourneyDashboard
      key={`${trainNumber}::${departureDate}::${resolved.demoScenario ?? "live"}`}
      trainNumber={trainNumber}
      departureDate={departureDate}
      istToday={istToday}
      demoScenario={resolved.demoScenario}
      weatherScenario={resolved.weatherScenario}
      discoverScenario={resolved.discoverScenario}
      capabilities={resolved.capabilities}
      initialJourney={resolved.initialJourney}
      initialError={resolved.initialError}
    />
  );
}

export default function JourneyPage({
  params,
  searchParams,
}: PageProps<"/journey/[number]/[date]">) {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <SiteHeader wide activeNav="none" />

      <main className="mx-auto w-full max-w-[var(--journey-container-max)] flex-1 px-[var(--space-page-x)] py-6 sm:py-8">
        <Suspense fallback={<JourneyDashboardSkeleton />}>
          <JourneyServerLoader params={params} searchParams={searchParams} />
        </Suspense>
      </main>

      <SiteFooter wide />
    </div>
  );
}
