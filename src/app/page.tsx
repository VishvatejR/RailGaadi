import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { HomeSavedTrainsSection } from "@/components/saved/home-saved-trains-section";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { TrainSearch } from "@/components/train-search";
import { RESTRICTED_DEFAULT_CAPABILITIES } from "@/lib/capabilities";
import { getPublicFeatureCapabilities } from "@/lib/policy";
import { getIstTodayDateString } from "@/lib/railradar/dates";

function HomeFallback() {
  return (
    <section aria-labelledby="search-heading" className="max-w-2xl">
      <h1
        id="search-heading"
        className="text-[1.625rem] font-semibold leading-[1.2] tracking-[-0.025em] text-ink sm:text-[2rem] lg:text-[2.125rem]"
      >
        Every journey, in sight.
      </h1>
      <p className="mt-2.5 text-[15px] leading-relaxed text-ink-secondary sm:text-base">
        Track Indian Railways trains by number or name for live running status, station
        timelines, and route tracking across India.
      </p>
      <div className="mt-6">
        <TrainSearch capabilities={RESTRICTED_DEFAULT_CAPABILITIES} />
      </div>
    </section>
  );
}

async function HomeContent() {
  await connection();
  const capabilities = getPublicFeatureCapabilities();
  const isPortfolioMode = capabilities.mode === "portfolio";
  const istToday = getIstTodayDateString();

  const curatedSamples = [
    {
      number: "12951",
      label: "12951 Tejas Rajdhani — Live-style running",
      href: `/journey/12951/${istToday}?demo=running`,
    },
    {
      number: "12951",
      label: "12951 Tejas Rajdhani — 100-stop corridor",
      href: `/journey/12951/${istToday}?demo=dense`,
    },
    {
      number: "12951",
      label: "12951 Tejas Rajdhani — Delayed update (stale)",
      href: `/journey/12951/${istToday}?demo=stale`,
    },
    {
      number: "12951",
      label: "12951 Tejas Rajdhani — Completed arrival",
      href: `/journey/12951/${istToday}?demo=completed`,
    },
    {
      number: "02951",
      label: "02951 AC Special — Scheduled run",
      href: `/journey/02951/${istToday}?demo=running`,
    },
  ] as const;

  return (
    <>
      <section aria-labelledby="search-heading" className="max-w-2xl">
        <h1
          id="search-heading"
          className="text-[1.625rem] font-semibold leading-[1.2] tracking-[-0.025em] text-ink sm:text-[2rem] lg:text-[2.125rem]"
        >
          Every journey, in sight.
        </h1>
        <p className="mt-2.5 text-[15px] leading-relaxed text-ink-secondary sm:text-base">
          {isPortfolioMode
            ? "Explore RailGaadi in interactive portfolio mode with curated synthetic Indian Railways journeys, route maps, elevation, weather, and corridor discovery."
            : "Track Indian Railways trains by number or name for live running status, station timelines, and route tracking across India."}
        </p>

        {isPortfolioMode ? (
          <div
            role="status"
            className="mt-5 rounded-panel border border-accent-border bg-accent-subtle p-4 text-xs text-ink"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-ink">
                Portfolio showcase · Curated synthetic data only
              </p>
              <span className="rounded-pill border border-line-subtle bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                External APIs offline
              </span>
            </div>
            <p className="mt-1.5 leading-relaxed text-ink-secondary">
              Live RailRadar, OpenWeather, OpenTopography, MapTiler, and Overpass integrations
              are disabled in this deployment. Launch a curated sample below or search sample
              trains <span className="font-mono font-semibold text-ink">12951</span> /{" "}
              <span className="font-mono font-semibold text-ink">02951</span>.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {curatedSamples.map((sample) => (
                <Link
                  key={sample.label}
                  href={sample.href}
                  prefetch={false}
                  className="inline-flex min-h-9 items-center rounded-control border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink shadow-control transition-colors hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {sample.label}
                </Link>
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-6">
          <TrainSearch capabilities={capabilities} />
        </div>
      </section>

      <HomeSavedTrainsSection capabilities={capabilities} />
    </>
  );
}

export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <SiteHeader activeNav="home" />

      <main className="mx-auto w-full max-w-[var(--container-max)] flex-1 px-[var(--space-page-x)] py-[var(--space-section-y)]">
        <Suspense fallback={<HomeFallback />}>
          <HomeContent />
        </Suspense>
      </main>

      <SiteFooter />
    </div>
  );
}
