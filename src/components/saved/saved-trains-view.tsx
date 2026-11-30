"use client";

import Link from "next/link";
import { ArrowLeft, Bookmark, Clock, Search } from "lucide-react";
import {
  RESTRICTED_DEFAULT_CAPABILITIES,
  type PublicFeatureCapabilities,
} from "@/lib/capabilities";
import {
  MAX_FAVOURITE_TRAINS,
  MAX_RECENT_SEARCHES,
} from "@/lib/storage/saved-trains";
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

/**
 * Full management view for `/saved`: displays up to 50 favourite trains and
 * up to 10 recent searches with counts, removal, undo, clear confirmation,
 * and IST origin departure date selection before tracking.
 */
interface SavedTrainsViewProps {
  readonly capabilities?: PublicFeatureCapabilities;
}

export function SavedTrainsView({
  capabilities = RESTRICTED_DEFAULT_CAPABILITIES,
}: SavedTrainsViewProps) {
  const isPortfolioMode = capabilities.mode === "portfolio";
  const isDemoMode = useIsDemoSavedMode(capabilities.demo.enabled);
  const hasRejectedDemo = useHasRejectedDemoQuery(capabilities.demo.enabled);
  const useIsolatedStorage = isPortfolioMode || isDemoMode;
  const { snapshot, store } = useSavedTrains(useIsolatedStorage ? "demo" : "default");
  const { removedFavourite, handleRemoveFavourite, handleUndoFavourite } =
    useRemovedFavouriteUndo(store);

  const searchHref = !isPortfolioMode && isDemoMode ? "/?demo=saved" : "/";
  const demoScenario = useIsolatedStorage ? "running" : null;

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col gap-4 border-b border-line-subtle pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link
            href={searchHref}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-line-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-line hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to search</span>
          </Link>

          <h1 className="mt-4 text-[1.625rem] font-semibold leading-[1.2] tracking-[-0.025em] text-ink sm:text-[2rem]">
            Saved trains
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary sm:text-[15px]">
            {isPortfolioMode
              ? "Portfolio mode uses isolated browser-only storage for sample bookmarks and recent launches. External provider APIs remain offline."
              : isDemoMode
                ? "Viewing isolated demo browser storage. Pick an IST origin departure date to preview a demo journey without modifying your real Saved trains."
                : "Bookmark regular trains and revisit recent lookups in this browser. Pick an IST origin departure date on any train before opening live tracking."}
          </p>
        </div>

        <Link
          href={searchHref}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-control bg-accent px-3.5 py-2 text-xs font-medium text-white transition-colors duration-150 hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-10 sm:text-sm"
        >
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Search trains</span>
        </Link>
      </div>

      {/* Undo notification when a favourite is removed */}
      {hasRejectedDemo ? (
        <div
          role="alert"
          className="rounded-panel border border-warning-border bg-warning-bg px-4 py-3 text-xs text-warning-text"
        >
          {capabilities.demo.message}
        </div>
      ) : null}

      <RemovedFavouriteBanner
        removedFavourite={removedFavourite}
        onUndo={handleUndoFavourite}
        showTrainName
      />

      {/* Two-Column Saved Collections */}
      <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
        {/* Favourite Trains Section */}
        <section aria-labelledby="saved-favourites-heading" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2
                id="saved-favourites-heading"
                className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
              >
                Favourite trains
              </h2>
              <span className="rounded-pill border border-line-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted tabular-nums">
                {snapshot.favourites.length >= MAX_FAVOURITE_TRAINS - 5
                  ? `${snapshot.favourites.length} / ${MAX_FAVOURITE_TRAINS}`
                  : `${snapshot.favourites.length}`}
              </span>
            </div>
          </div>

          {snapshot.favourites.length === 0 ? (
            <div className="rounded-panel border border-line-subtle bg-subtle p-5">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-line-subtle bg-surface text-ink-muted shadow-control">
                <Bookmark className="h-4 w-4" aria-hidden="true" />
              </div>
              <h3 className="mt-3 text-sm font-medium text-ink">
                No favourite trains yet
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                Use the bookmark action on search results or any journey dashboard to save
                up to {MAX_FAVOURITE_TRAINS} trains locally.
              </p>
              <Link
                href={searchHref}
                className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-control border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span>Find a train</span>
              </Link>
            </div>
          ) : (
            <div className="overflow-hidden rounded-panel border border-line-subtle bg-surface shadow-control">
              <ul
                aria-label="All favourite trains"
                className="divide-y divide-line-subtle"
              >
                {snapshot.favourites.map((item) => (
                  <SavedTrainRow
                    key={item.number}
                    item={item}
                    kind="favourite"
                    demoJourneyScenario={demoScenario}
                    onRemove={handleRemoveFavourite}
                  />
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Recent Searches Section */}
        <section aria-labelledby="saved-recents-heading" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2
                id="saved-recents-heading"
                className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
              >
                Recent searches
              </h2>
              <span className="rounded-pill border border-line-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted tabular-nums">
                {snapshot.recents.length >= MAX_RECENT_SEARCHES - 2
                  ? `${snapshot.recents.length} / ${MAX_RECENT_SEARCHES}`
                  : `${snapshot.recents.length}`}
              </span>
            </div>

            {snapshot.recents.length > 0 ? (
              <ClearHistoryControl
                borderedRestingButton
                onConfirmClear={() => store.clearRecents()}
              />
            ) : null}
          </div>

          {snapshot.recents.length === 0 ? (
            <div className="rounded-panel border border-line-subtle bg-subtle p-5">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-line-subtle bg-surface text-ink-muted shadow-control">
                <Clock className="h-4 w-4" aria-hidden="true" />
              </div>
              <h3 className="mt-3 text-sm font-medium text-ink">
                No recent searches yet
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                Your last {MAX_RECENT_SEARCHES} opened train journeys are recorded here
                once their journey page loads successfully.
              </p>
              <Link
                href={searchHref}
                className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-control border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span>Return to search</span>
              </Link>
            </div>
          ) : (
            <div className="overflow-hidden rounded-panel border border-line-subtle bg-surface shadow-control">
              <ul
                aria-label="All recent searches"
                className="divide-y divide-line-subtle"
              >
                {snapshot.recents.map((item) => (
                  <SavedTrainRow
                    key={item.number}
                    item={item}
                    kind="recent"
                    demoJourneyScenario={demoScenario}
                    onRemove={(num) => store.removeRecent(num)}
                  />
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
