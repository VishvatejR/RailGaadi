"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  ChevronRight,
  Clock,
  RotateCcw,
  SearchX,
} from "lucide-react";
import {
  FavouriteTrainButton,
  type FavouriteFeedbackState,
} from "@/components/saved/favourite-train-button";
import {
  getSavedTrainsStore,
  type SavedTrainsScope,
} from "@/lib/storage/saved-trains";
import {
  findCandidateIstDates,
  formatIstDateLabel,
  formatWeekdayCode,
  getIstWeekdayCode,
  isValidCalendarDate,
  shiftIsoDate,
} from "@/lib/railradar/dates";
import type {
  TrainSearchErrorCode,
  TrainSearchResult,
} from "@/lib/railradar/types";

export interface SearchErrorState {
  readonly code: TrainSearchErrorCode | "NETWORK_ERROR";
  readonly message: string;
}

interface TrainSearchResultsProps {
  readonly searchedQuery: string | null;
  readonly results: readonly TrainSearchResult[] | null;
  readonly isLoading: boolean;
  readonly error: SearchErrorState | null;
  readonly istToday: string;
  readonly departureDate: string;
  readonly navigatingTrainNumber: string | null;
  readonly ambiguousTrain: TrainSearchResult | null;
  readonly cached: boolean;
  readonly storageScope?: SavedTrainsScope;
  readonly firstResultRef?: React.RefObject<HTMLButtonElement | null>;
  readonly onDepartureDateChange: (nextDate: string) => void;
  readonly onSelectTrain: (train: TrainSearchResult) => void;
  readonly onOpenTrainOnDate: (trainNumber: string, targetDate: string) => void;
  readonly onDismissAmbiguous: () => void;
  readonly onClearSearch: () => void;
  readonly onRetry: () => void;
}

function formatEndpoint(code: string | null, name: string | null): string | null {
  if (name && code) {
    return `${name} (${code})`;
  }
  return name ?? code ?? null;
}

function isQuotaError(code: SearchErrorState["code"]): boolean {
  return (
    code === "RATE_LIMITED" ||
    code === "BUDGET_EXCEEDED" ||
    code === "QUOTA_EXCEEDED"
  );
}

/**
 * Responsive, keyboard-accessible search results panel with IST origin departure
 * date selection, unambiguous run resolution, loading skeletons, and error states.
 */
export function TrainSearchResults({
  searchedQuery,
  results,
  isLoading,
  error,
  istToday,
  departureDate,
  navigatingTrainNumber,
  ambiguousTrain,
  cached,
  storageScope = "default",
  firstResultRef,
  onDepartureDateChange,
  onSelectTrain,
  onOpenTrainOnDate,
  onDismissAmbiguous,
  onClearSearch,
  onRetry,
}: TrainSearchResultsProps) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [favFeedback, setFavFeedback] = useState<FavouriteFeedbackState | null>(null);

  useEffect(() => {
    if (!favFeedback) {
      return;
    }
    const timer = setTimeout(() => setFavFeedback(null), 5000);
    return () => clearTimeout(timer);
  }, [favFeedback]);

  function handleUndoSearchFavourite() {
    if (!favFeedback?.removedRecord) {
      return;
    }
    const restored = getSavedTrainsStore(storageScope).addFavourite(
      favFeedback.removedRecord,
      { savedAt: favFeedback.removedRecord.savedAt }
    );
    if (restored.ok) {
      setFavFeedback({
        kind: "restored",
        message: `Restored ${restored.record.number} to favourites`,
      });
    }
  }

  const hasPanelContent = isLoading || error !== null || results !== null;
  if (!hasPanelContent) {
    return null;
  }

  const hasValidIstToday = isValidCalendarDate(istToday);
  const istYesterday = hasValidIstToday ? shiftIsoDate(istToday, -1) : "";
  const istTomorrow = hasValidIstToday ? shiftIsoDate(istToday, 1) : "";

  const quickDates = hasValidIstToday
    ? [
        { date: istYesterday, label: "Yesterday" },
        { date: istToday, label: "Today" },
        { date: istTomorrow, label: "Tomorrow" },
      ]
    : [];

  function handleOptionKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
    total: number
  ) {
    if (total === 0) {
      return;
    }

    let targetIndex: number | null = null;
    if (event.key === "ArrowDown") {
      targetIndex = (index + 1) % total;
    } else if (event.key === "ArrowUp") {
      targetIndex = (index - 1 + total) % total;
    } else if (event.key === "Home") {
      targetIndex = 0;
    } else if (event.key === "End") {
      targetIndex = total - 1;
    }

    if (targetIndex !== null) {
      event.preventDefault();
      buttonRefs.current[targetIndex]?.focus();
    }
  }

  const candidateDates =
    ambiguousTrain && ambiguousTrain.runDays && ambiguousTrain.runDays.length > 0
      ? findCandidateIstDates(ambiguousTrain.runDays, departureDate, 4)
      : [];

  return (
    <div
      className="mt-4 rounded-panel border border-line-subtle bg-surface shadow-control"
      aria-live="polite"
      aria-busy={isLoading}
    >
      {/* Loading skeleton */}
      {isLoading ? (
        <div className="p-4 sm:p-5" role="status" aria-label="Searching trains">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="h-4 w-36 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            <div className="h-4 w-16 animate-pulse rounded bg-muted motion-reduce:animate-none" />
          </div>
          <div className="space-y-2.5">
            {[0, 1, 2].map((item) => (
              <div
                key={item}
                className="flex flex-col gap-2 rounded-control border border-line-subtle bg-subtle p-3.5 sm:flex-row sm:items-center sm:gap-3"
              >
                <div className="h-6 w-16 shrink-0 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-4 w-3/4 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                  <div className="h-3.5 w-1/2 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Error & quota-exhaustion state */}
      {!isLoading && error !== null ? (
        <div className="p-4 sm:p-5" role="alert">
          <div className="flex items-start gap-3">
            <div
              className={
                isQuotaError(error.code)
                  ? "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-info-border bg-info-bg text-info-text"
                  : "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-line bg-subtle text-ink-secondary"
              }
            >
              {isQuotaError(error.code) ? (
                <Clock className="h-4 w-4" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink">
                {isQuotaError(error.code)
                  ? "Search temporarily limited"
                  : "Unable to complete search"}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-ink-secondary">
                {error.message}
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!isQuotaError(error.code) && error.code !== "INVALID_QUERY" ? (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="inline-flex min-h-9 items-center rounded-control border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors duration-150 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Try again
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onClearSearch}
                  className="inline-flex min-h-9 items-center rounded-control px-2.5 py-1.5 text-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Clear search
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Empty results state */}
      {!isLoading && error === null && results !== null && results.length === 0 ? (
        <div className="p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-line-subtle bg-subtle text-ink-muted">
                <SearchX className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">
                  No trains found
                  {searchedQuery ? ` for “${searchedQuery}”` : ""}
                </p>
                <p className="mt-1 text-sm leading-relaxed text-ink-secondary">
                  Try another 5-digit train number or a partial train name.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClearSearch}
              className="inline-flex min-h-9 shrink-0 items-center rounded-control px-2.5 py-1.5 text-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Clear
            </button>
          </div>
        </div>
      ) : null}

      {/* Results list */}
      {!isLoading && error === null && results !== null && results.length > 0 ? (
        <div>
          <div className="space-y-3 border-b border-line-subtle px-4 py-3.5 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-medium text-ink-secondary tabular-nums">
                  {results.length === 1
                    ? "1 train found"
                    : `${results.length} trains found`}
                  {searchedQuery ? ` for “${searchedQuery}”` : ""}
                </p>
                {cached ? (
                  <span className="inline-flex items-center rounded-pill border border-line-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                    Cached
                  </span>
                ) : null}
              </div>

              <button
                type="button"
                onClick={onClearSearch}
                className="inline-flex min-h-8 items-center rounded-control px-2 py-1 text-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Clear
              </button>
            </div>

            {/* Origin Departure Date (IST) selector */}
            <div className="flex flex-col gap-2 rounded-control border border-line-subtle bg-subtle px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-1.5 text-xs text-ink-secondary">
                <Calendar className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                <span>Origin departure (IST):</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {quickDates.map((item) => {
                  const active = departureDate === item.date;
                  return (
                    <button
                      key={item.date}
                      type="button"
                      onClick={() => onDepartureDateChange(item.date)}
                      aria-pressed={active}
                      className={`inline-flex min-h-8 items-center rounded-control border px-2 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                        active
                          ? "border-accent-border bg-accent-subtle text-accent"
                          : "border-line-subtle bg-surface text-ink-secondary hover:border-line hover:text-ink"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}

                <label htmlFor="search-departure-date" className="sr-only">
                  Origin departure date in IST
                </label>
                <input
                  id="search-departure-date"
                  type="date"
                  value={departureDate}
                  onChange={(event) => {
                    if (event.target.value) {
                      onDepartureDateChange(event.target.value);
                    }
                  }}
                  className="h-8 rounded-control border border-line-subtle bg-surface px-2 text-xs text-ink tabular-nums transition-colors duration-150 hover:border-line focus:border-accent focus:outline-none"
                />
              </div>
            </div>

            {favFeedback ? (
              <div
                role="status"
                aria-live="polite"
                className={`flex flex-wrap items-center justify-between gap-2 rounded-control border px-3 py-2 text-xs ${
                  favFeedback.kind === "error"
                    ? "border-warning-border bg-warning-bg text-warning-text"
                    : "border-line-subtle bg-subtle text-ink-secondary"
                }`}
              >
                <span>{favFeedback.message}</span>
                {favFeedback.kind === "removed" && favFeedback.removedRecord ? (
                  <button
                    type="button"
                    onClick={handleUndoSearchFavourite}
                    className="inline-flex items-center gap-1 font-medium text-accent hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Undo</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <ul
            aria-label="Matching trains"
            className="divide-y divide-line-subtle"
          >
            {results.map((train, index) => {
              const isAmbiguous = ambiguousTrain?.number === train.number;
              const isNavigating = navigatingTrainNumber === train.number;
              const originLabel = formatEndpoint(train.originCode, train.originName);
              const destinationLabel = formatEndpoint(
                train.destinationCode,
                train.destinationName
              );

              const hasDayMismatch =
                Boolean(train.runDays && train.runDays.length > 0) &&
                !train.runDays?.includes(getIstWeekdayCode(departureDate));

              return (
                <li key={train.number}>
                  <div
                    className={`flex items-center gap-2 pr-3 transition-colors duration-150 sm:pr-4 ${
                      isAmbiguous || isNavigating
                        ? "bg-accent-subtle/70"
                        : "hover:bg-subtle"
                    }`}
                  >
                    <button
                      ref={(node) => {
                        buttonRefs.current[index] = node;
                        if (index === 0 && firstResultRef) {
                          firstResultRef.current = node;
                        }
                      }}
                      type="button"
                      aria-pressed={isAmbiguous}
                      disabled={navigatingTrainNumber !== null}
                      onClick={() => onSelectTrain(train)}
                      onKeyDown={(event) =>
                        handleOptionKeyDown(event, index, results.length)
                      }
                      className="flex min-w-0 flex-1 items-start justify-between gap-3 py-3.5 pl-4 pr-1 text-left disabled:opacity-70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:items-center sm:pl-5"
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3.5">
                        <span
                          className={`inline-flex w-fit shrink-0 items-center rounded-control border px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                            isAmbiguous || isNavigating
                              ? "border-accent-border bg-surface text-accent"
                              : "border-line-subtle bg-subtle text-ink"
                          }`}
                        >
                          {train.number}
                        </span>

                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-medium leading-snug text-ink">
                            {train.name}
                          </p>

                          {originLabel || destinationLabel ? (
                            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-secondary">
                              {originLabel ? <span>{originLabel}</span> : null}
                              {originLabel && destinationLabel ? (
                                <ArrowRight
                                  className="h-3 w-3 shrink-0 text-ink-muted"
                                  aria-hidden="true"
                                />
                              ) : null}
                              {destinationLabel ? (
                                <span>
                                  {!originLabel ? `To ${destinationLabel}` : destinationLabel}
                                </span>
                              ) : null}
                            </p>
                          ) : null}

                          {hasDayMismatch ? (
                            <p className="mt-1 text-[11px] font-medium text-warning-text">
                              Does not depart origin on{" "}
                              {formatIstDateLabel(departureDate, false) ?? departureDate} (select to choose run)
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent sm:mt-0">
                        <span>{isNavigating ? "Opening..." : "Track"}</span>
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </span>
                    </button>

                    <FavouriteTrainButton
                      train={{
                        number: train.number,
                        name: train.name,
                        originCode: train.originCode,
                        originName: train.originName,
                        destinationCode: train.destinationCode,
                        destinationName: train.destinationName,
                        runDays: train.runDays,
                      }}
                      scope={storageScope}
                      variant="icon"
                      inlineFeedback={false}
                      onFeedback={setFavFeedback}
                    />
                  </div>

                  {/* Unambiguous date selection drawer if train does not run on chosen date */}
                  {isAmbiguous ? (
                    <div className="border-t border-accent-border bg-accent-subtle/60 px-4 py-3 text-xs sm:px-5">
                      <p className="font-medium text-ink">
                        Train {train.number} does not depart its origin on{" "}
                        {formatIstDateLabel(departureDate, true) ?? departureDate}.
                        {train.runDays && train.runDays.length > 0
                          ? ` Scheduled days: ${train.runDays
                              .map(formatWeekdayCode)
                              .join(", ")}.`
                          : ""}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        {candidateDates.map((candidate) => (
                          <button
                            key={candidate}
                            type="button"
                            onClick={() => onOpenTrainOnDate(train.number, candidate)}
                            className="inline-flex min-h-8 items-center rounded-control border border-accent-border bg-surface px-2.5 py-1 text-xs font-medium text-accent transition-colors duration-150 hover:bg-accent-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            {formatIstDateLabel(candidate, true) ?? candidate} &rarr;
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={onDismissAmbiguous}
                          className="inline-flex min-h-8 items-center rounded-control px-2 py-1 text-xs font-medium text-ink-muted hover:text-ink"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
