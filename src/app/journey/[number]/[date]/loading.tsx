import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { JourneyDashboardSkeleton } from "@/components/journey/journey-dashboard-skeleton";

export default function JourneyLoading() {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <SiteHeader />
      <main className="mx-auto w-full max-w-[var(--container-max)] flex-1 px-[var(--space-page-x)] py-8 sm:py-10">
        <JourneyDashboardSkeleton />
      </main>
      <SiteFooter />
    </div>
  );
}
