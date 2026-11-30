"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import {
  RESTRICTED_DEFAULT_CAPABILITIES,
  type PublicFeatureCapabilities,
} from "@/lib/capabilities";
import { getIstTodayDateString, getIstWeekdayCode } from "@/lib/railradar/dates";
import {
  buildDemoSearchResults,
  buildPortfolioSearchResults,
} from "@/lib/railradar/demo-fixtures";
import {
  useHasRejectedDemoQuery,
  useIsDemoSavedMode,
} from "@/lib/storage/use-saved-trains";
import type {
  TrainSearchErrorResponse,
  TrainSearchResponse,
  TrainSearchResult,
} from "@/lib/railradar/types";
import {
  TrainSearchResults,
  type SearchErrorState,
} from "@/components/train-search-results";

function isSearchResponse(payload: unknown): payload is TrainSearchResponse {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  return (
    typeof record.query === "string" &&
    Array.isArray(record.results) &&
    typeof record.totalCount === "number"
  );
}

function isErrorResponse(payload: unknown): payload is TrainSearchErrorResponse {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.error !== "object" || record.error === null) {
    return false;
  }
  const err = record.error as Record<string, unknown>;
  return typeof err.code === "string" && typeof err.message === "string";
}

/**
 * Search-first train lookup component.
 * Fires requests exclusively on explicit Search submit (Enter or Search click)
 * and navigates to the canonical `/journey/[number]/[date]` dashboard when selected.
 */
interface TrainSearchProps {
  readonly capabilities?: PublicFeatureCapabilities;
}

export function TrainSearch({
  capabilities = RESTRICTED_DEFAULT_CAPABILITIES,
}: TrainSearchProps) {
  const router = useRouter();
  const isPortfolioMode = capabilities.mode === "portfolio";
  const isDemoMode = useIsDemoSavedMode(capabilities.demo.enabled);
  const hasRejectedDemoParam = useHasRejectedDemoQuery(capabilities.demo.enabled);
  const isIsolatedCuratedSearch = isPortfolioMode || isDemoMode;
  const canSearchLive =
    isIsolatedCuratedSearch ||
    (capabilities.liveTracking.enabled && !hasRejectedDemoParam);

  const [query, setQuery] = useState("");
  const [searchedQuery, setSearchedQuery] = useState<string | null>(null);
  const [results, setResults] = useState<readonly TrainSearchResult[] | null>(null);
  const [cached, setCached] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<SearchErrorState | null>(null);
  const [departureDate, setDepartureDate] = useState<string>("");
  const [istToday, setIstToday] = useState<string>("");
  const [navigatingTrainNumber, setNavigatingTrainNumber] = useState<string | null>(null);
  const [ambiguousTrain, setAmbiguousTrain] = useState<TrainSearchResult | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const firstResultRef = useRef<HTMLButtonElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const latestRequestIdRef = useRef(0);
  const inFlightQueryRef = useRef<string | null>(null);

  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      const target = event.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      if (isEditable) {
        return;
      }

      event.preventDefault();
      inputRef.current?.focus();
    }

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
      abortControllerRef.current?.abort();
    };
  }, []);

  async function executeSearch(rawQuery: string) {
    const trimmed = rawQuery.trim().replace(/\s+/g, " ");

    if (trimmed.length === 0) {
      abortControllerRef.current?.abort();
      inFlightQueryRef.current = null;
      setIsLoading(false);
      setSearchedQuery(null);
      setResults(null);
      setCached(false);
      setAmbiguousTrain(null);
      setNavigatingTrainNumber(null);
      setError({
        code: "INVALID_QUERY",
        message: "Enter a train number or train name to search.",
      });
      inputRef.current?.focus();
      return;
    }

    if (trimmed.length > 100) {
      setError({
        code: "INVALID_QUERY",
        message: "Search query must be 100 characters or fewer.",
      });
      inputRef.current?.focus();
      return;
    }

    // Prevent duplicate concurrent requests for the same query.
    if (isLoading && inFlightQueryRef.current === trimmed) {
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const requestId = ++latestRequestIdRef.current;
    inFlightQueryRef.current = trimmed;

    const todayIst = getIstTodayDateString();
    setIstToday((prev) => prev || todayIst);
    setDepartureDate((prev) => prev || todayIst);

    if (hasRejectedDemoParam) {
      setError({
        code: "DEMO_DISABLED",
        message: capabilities.demo.message,
      });
      return;
    }

    if (isPortfolioMode) {
      setIsLoading(false);
      setError(null);
      setSearchedQuery(trimmed);
      setAmbiguousTrain(null);
      setNavigatingTrainNumber(null);
      setResults(buildPortfolioSearchResults(trimmed));
      setCached(false);
      return;
    }

    if (isDemoMode) {
      setIsLoading(false);
      setError(null);
      setSearchedQuery(trimmed);
      setAmbiguousTrain(null);
      setNavigatingTrainNumber(null);
      setResults(buildDemoSearchResults(trimmed));
      setCached(false);
      return;
    }

    if (!capabilities.liveTracking.enabled) {
      setError({
        code: "FEATURE_DISABLED",
        message: capabilities.liveTracking.message,
      });
      return;
    }

    setIsLoading(true);
    setError(null);
    setSearchedQuery(trimmed);
    setAmbiguousTrain(null);
    setNavigatingTrainNumber(null);

    try {
      const searchParams = new URLSearchParams({ q: trimmed });
      const response = await fetch(`/api/trains/search?${searchParams.toString()}`, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });

      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (requestId !== latestRequestIdRef.current) {
        return;
      }

      if (!response.ok) {
        if (isErrorResponse(payload)) {
          setResults(null);
          setCached(false);
          setError({
            code: payload.error.code,
            message: payload.error.message,
          });
          return;
        }

        setResults(null);
        setCached(false);
        setError({
          code: "UPSTREAM_ERROR",
          message: "Unable to complete train search right now. Please try again.",
        });
        return;
      }

      if (!isSearchResponse(payload)) {
        setResults(null);
        setCached(false);
        setError({
          code: "INVALID_UPSTREAM_RESPONSE",
          message: "Received an unexpected response format from the server.",
        });
        return;
      }

      setResults(payload.results);
      setCached(Boolean(payload.cached));
      setError(null);
    } catch (caughtError) {
      if (caughtError instanceof Error && caughtError.name === "AbortError") {
        return;
      }

      if (requestId !== latestRequestIdRef.current) {
        return;
      }

      setResults(null);
      setCached(false);
      setError({
        code: "NETWORK_ERROR",
        message: "Network connection failed while searching. Please try again.",
      });
    } finally {
      if (requestId === latestRequestIdRef.current) {
        inFlightQueryRef.current = null;
        setIsLoading(false);
      }
    }
  }

  function handleClear() {
    abortControllerRef.current?.abort();
    latestRequestIdRef.current += 1;
    inFlightQueryRef.current = null;

    setQuery("");
    setSearchedQuery(null);
    setResults(null);
    setCached(false);
    setIsLoading(false);
    setError(null);
    setAmbiguousTrain(null);
    setNavigatingTrainNumber(null);
    inputRef.current?.focus();
  }

  function handleInputChange(nextValue: string) {
    setQuery(nextValue);
    if (error?.code === "INVALID_QUERY") {
      setError(null);
    }
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      if (query.length > 0 || results !== null || error !== null) {
        event.preventDefault();
        handleClear();
      }
      return;
    }

    if (event.key === "ArrowDown" && !isLoading && results && results.length > 0) {
      event.preventDefault();
      firstResultRef.current?.focus();
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void executeSearch(query);
  }

  function handleRetry() {
    const targetQuery = searchedQuery ?? query;
    void executeSearch(targetQuery);
  }

  function handleOpenTrainOnDate(trainNumber: string, targetDate: string) {
    setAmbiguousTrain(null);
    setNavigatingTrainNumber(trainNumber);
    const demoSuffix = isIsolatedCuratedSearch ? "?demo=running" : "";
    router.push(`/journey/${encodeURIComponent(trainNumber)}/${targetDate}${demoSuffix}`);
  }

  function handleSelectTrain(train: TrainSearchResult) {
    const activeDate = departureDate || istToday || getIstTodayDateString();
    if (
      train.runDays &&
      train.runDays.length > 0 &&
      !train.runDays.includes(getIstWeekdayCode(activeDate))
    ) {
      setAmbiguousTrain(train);
      return;
    }

    handleOpenTrainOnDate(train.number, activeDate);
  }

  return (
    <div>
      <form role="search" onSubmit={handleSubmit} noValidate>
        <label htmlFor="train-search" className="sr-only">
          Search by train number or name
        </label>

        <div className="group flex items-center gap-1.5 rounded-input border border-line bg-surface p-1.5 pl-3.5 shadow-control transition-[border-color,box-shadow] duration-150 hover:border-line-strong focus-within:border-accent focus-within:shadow-[var(--shadow-elevated),var(--shadow-focus)] sm:gap-2">
          <Search
            className="h-[18px] w-[18px] shrink-0 text-ink-placeholder transition-colors duration-150 group-focus-within:text-accent"
            aria-hidden="true"
          />

          <input
            ref={inputRef}
            id="train-search"
            name="q"
            type="search"
            inputMode="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => handleInputChange(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Train number or name"
            aria-describedby="search-helper"
            className="min-w-0 flex-1 bg-transparent py-2 text-[15px] text-ink tabular-nums placeholder:text-ink-placeholder focus:outline-none sm:text-base"
          />

          {query.length > 0 ? (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear search"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-ink-muted transition-colors duration-150 hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <kbd
              aria-hidden="true"
              className="hidden shrink-0 items-center rounded border border-line-subtle bg-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-muted tabular-nums sm:inline-flex"
            >
              /
            </kbd>
          )}

          <button
            type="submit"
            disabled={isLoading || !canSearchLive}
            className="inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-control bg-accent px-3.5 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:px-4"
          >
            {isLoading ? "Searching..." : "Search"}
          </button>
        </div>

        {hasRejectedDemoParam ? (
          <p
            role="alert"
            className="mt-2.5 rounded-control border border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning-text"
          >
            {capabilities.demo.message}
          </p>
        ) : !capabilities.liveTracking.enabled && !isIsolatedCuratedSearch ? (
          <p
            role="status"
            className="mt-2.5 rounded-control border border-line-subtle bg-subtle px-3 py-2 text-xs text-ink-secondary"
          >
            {capabilities.liveTracking.message}
          </p>
        ) : null}

        <p id="search-helper" className="mt-2.5 text-xs leading-relaxed text-ink-muted">
          {isPortfolioMode
            ? "Portfolio showcase catalog: searches curated trains (12951, 02951) locally with isolated browser storage; live railway lookup is disabled."
            : isDemoMode
              ? "Demo verification mode: search results and bookmarks use isolated local test storage."
              : "Search by 5-digit train number or name, then press Enter or click Search."}
        </p>
      </form>

      <TrainSearchResults
        searchedQuery={searchedQuery}
        results={results}
        isLoading={isLoading}
        error={error}
        istToday={istToday || departureDate}
        departureDate={departureDate || istToday}
        navigatingTrainNumber={navigatingTrainNumber}
        ambiguousTrain={ambiguousTrain}
        cached={cached}
        storageScope={isIsolatedCuratedSearch ? "demo" : "default"}
        firstResultRef={firstResultRef}
        onDepartureDateChange={(nextDate) => {
          setDepartureDate(nextDate);
          setAmbiguousTrain(null);
        }}
        onSelectTrain={handleSelectTrain}
        onOpenTrainOnDate={handleOpenTrainOnDate}
        onDismissAmbiguous={() => setAmbiguousTrain(null)}
        onClearSearch={handleClear}
        onRetry={handleRetry}
      />
    </div>
  );
}
