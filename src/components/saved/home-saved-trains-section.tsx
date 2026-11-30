"use client";

import Link from "next/link";
import { ArrowRight, Bookmark, Clock } from "lucide-react";
import {
  RESTRICTED_DEFAULT_CAPABILITIES,
  type PublicFeatureCapabilities,
} from "@/lib/capabilities";
import {
  useHasRejectedDemoQuery,
  useIsDemoSavedMode,
  useSavedTrains,
} from "@/lib/storage/use-saved-trains";
import { SavedTrainRow } from "./saved-train-row";
import {
  ClearHistoryControl,
  RemovedFavouriteBanner,
  useRemovedFavouriteUndo,
} from "./saved-trains-feedback";

const HOMEPAGE_PREVIEW_LIMIT = 5;

/**
 * Compact homepage overview displaying stored recent searches and favourite trains
 * synced cleanly from localStorage with inline date selection and history clearing.
 */
interface HomeSavedTrainsSectionProps {
  readonly capabilities?: PublicFeatureCapabilities;
}

export function HomeSavedTrainsSection({
  capabilities = RESTRICTED_DEFAULT_CAPABILITIES,
}: HomeSavedTrainsSectionProps) {
  const isPortfolioMode = capabilities.mode === "portfolio";
  const isDemoMode = useIsDemoSavedMode(capabilities.demo.enabled);
  const hasRejectedDemo = useHasRejectedDemoQuery(capabilities.demo.enabled);
  const useIsolatedStorage = isPortfolioMode || isDemoMode;
  const { snapshot, store } = useSavedTrains(useIsolatedStorage ? "demo" : "default");
  const { removedFavourite, handleRemoveFavourite, handleUndoFavourite } =
    useRemovedFavouriteUndo(store);

  const savedPageHref = !isPortfolioMode && isDemoMode ? "/saved?demo=saved" : "/saved";
  const demoScenario = useIsolatedStorage ? "running" : null;
  void hasRejectedDemo;
  const previewRecents = snapshot.recents.slice(0, HOMEPAGE_PREVIEW_LIMIT);
  const previewFavourites = snapshot.favourites.slice(0, HOMEPAGE_PREVIEW_LIMIT);

  return (
    <div className="mt-10 grid grid-cols-1 gap-6 border-t border-line-subtle pt-8 md:mt-12 md:grid-cols-2 md:pt-10">
      {/* Recent Searches */}
      <section aria-labelledby="recent-searches-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2
              id="recent-searches-heading"
              className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
            >
              Recent searches
            </h2>
            <span className="rounded-pill border border-line-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted tabular-nums">
              {snapshot.recents.length}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {snapshot.recents.length > 0 ? (
              <ClearHistoryControl onConfirmClear={() => store.clearRecents()} />
            ) : (
              <span className="text-xs text-ink-muted">Up to 10</span>
            )}
          </div>
        </div>

        {snapshot.recents.length === 0 ? (
          <div className="rounded-panel border border-line-subtle bg-subtle px-4 py-4">
            <div className="flex items-start gap-3">
              <div className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-line-subtle bg-surface text-ink-muted shadow-control">
                <Clock className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-medium text-ink">No recent searches yet</h3>
                <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                  Trains appear here after you open their journey dashboard.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="overflow-hidden rounded-panel border border-line-subtle bg-surface shadow-control">
            <ul aria-label="Recent trains" className="divide-y divide-line-subtle">
              {previewRecents.map((item) => (
                <SavedTrainRow
                  key={item.number}
                  item={item}
                  kind="recent"
                  demoJourneyScenario={demoScenario}
                  onRemove={(num) => store.removeRecent(num)}
                />
              ))}
            </ul>

            {snapshot.recents.length > HOMEPAGE_PREVIEW_LIMIT ? (
              <div className="border-t border-line-subtle bg-subtle px-4 py-2 text-right">
                <Link
                  href={savedPageHref}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span>View all {snapshot.recents.length} in Saved trains</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </Link>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* Favourite Trains */}
      <section
        id="saved-trains"
        aria-labelledby="favourite-trains-heading"
        className="flex scroll-mt-20 flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2
              id="favourite-trains-heading"
              className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
            >
              Favourite trains
            </h2>
            <span className="rounded-pill border border-line-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted tabular-nums">
              {snapshot.favourites.length}
            </span>
          </div>

          <Link
            href={savedPageHref}
            className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 py-1 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <span>Open Saved trains</span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </div>

        <RemovedFavouriteBanner
          removedFavourite={removedFavourite}
          onUndo={handleUndoFavourite}
        />

        {snapshot.favourites.length === 0 ? (
          <div className="rounded-panel border border-line-subtle bg-subtle px-4 py-4">
            <div className="flex items-start gap-3">
              <div className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-line-subtle bg-surface text-ink-muted shadow-control">
                <Bookmark className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-medium text-ink">No favourite trains yet</h3>
                <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                  Bookmark trains from search results or any journey view for quick
                  access.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="overflow-hidden rounded-panel border border-line-subtle bg-surface shadow-control">
            <ul aria-label="Favourite trains" className="divide-y divide-line-subtle">
              {previewFavourites.map((item) => (
                <SavedTrainRow
                  key={item.number}
                  item={item}
                  kind="favourite"
                  demoJourneyScenario={demoScenario}
                  onRemove={handleRemoveFavourite}
                />
              ))}
            </ul>

            {snapshot.favourites.length > HOMEPAGE_PREVIEW_LIMIT ? (
              <div className="border-t border-line-subtle bg-subtle px-4 py-2 text-right">
                <Link
                  href={savedPageHref}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span>View all {snapshot.favourites.length} in Saved trains</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </Link>
              </div>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}
