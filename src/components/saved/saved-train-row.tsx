"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Bookmark,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  Trash2,
  X,
} from "lucide-react";
import {
  formatIstDateLabel,
  formatWeekdayCode,
  getIstTodayDateString,
  getIstWeekdayCode,
  isValidCalendarDate,
  shiftIsoDate,
} from "@/lib/railradar/dates";
import {
  buildSavedTrainJourneyHref,
  type FavouriteTrainRecord,
  type RecentSearchRecord,
} from "@/lib/storage/saved-trains";

type SavedOrRecentRecord = FavouriteTrainRecord | RecentSearchRecord;

interface SavedTrainRowProps {
  readonly item: SavedOrRecentRecord;
  readonly kind: "favourite" | "recent";
  readonly onRemove: (trainNumber: string) => void;
  readonly demoJourneyScenario?: string | null;
}

function formatEndpoint(code: string | null, name: string | null): string | null {
  if (name && code) {
    return `${name} (${code})`;
  }
  return name ?? code ?? null;
}

function formatRecentOpenedCaption(isoTimestamp: string): string | null {
  const timestampMs = Date.parse(isoTimestamp);
  if (Number.isNaN(timestampMs)) {
    return null;
  }
  const diffMinutes = Math.max(0, Math.floor((Date.now() - timestampMs) / 60_000));
  if (diffMinutes < 1) {
    return "Just now";
  }
  if (diffMinutes < 60) {
    return `${diffMinutes}m ago`;
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }
  return formatIstDateLabel(isoTimestamp, false);
}

/**
 * Compact, interactive row for Favourite trains and Recent searches.
 * Selecting a row expands an explicit IST origin departure date picker rather
 * than silently launching an outdated historical run.
 */
export function SavedTrainRow({
  item,
  kind,
  onRemove,
  demoJourneyScenario = null,
}: SavedTrainRowProps) {
  const router = useRouter();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [istToday, setIstToday] = useState<string>("");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [navigating, setNavigating] = useState(false);

  const originLabel = formatEndpoint(item.originCode, item.originName);
  const destinationLabel = formatEndpoint(item.destinationCode, item.destinationName);

  const lastOpenedCaption =
    kind === "recent" && "lastOpenedAt" in item
      ? formatRecentOpenedCaption(item.lastOpenedAt)
      : null;

  const lastDateLabel =
    kind === "recent" && "lastDepartureDate" in item
      ? formatIstDateLabel(item.lastDepartureDate, false) ?? item.lastDepartureDate
      : null;

  function handleTogglePicker() {
    if (!pickerOpen) {
      const today = getIstTodayDateString();
      setIstToday(today);
      setSelectedDate((prev) => (isValidCalendarDate(prev) ? prev : today));
    }
    setPickerOpen((prev) => !prev);
  }

  function handleOpenJourney() {
    const targetDate = selectedDate || getIstTodayDateString();
    const href = buildSavedTrainJourneyHref(item.number, targetDate, {
      demoScenario: demoJourneyScenario,
    });
    if (!href) {
      return;
    }
    setNavigating(true);
    router.push(href);
  }

  const effectiveToday = istToday || selectedDate;
  const quickDates =
    effectiveToday && isValidCalendarDate(effectiveToday)
      ? [
          { date: shiftIsoDate(effectiveToday, -1), label: "Yesterday" },
          { date: effectiveToday, label: "Today" },
          { date: shiftIsoDate(effectiveToday, 1), label: "Tomorrow" },
        ]
      : [];

  const activeWeekday =
    selectedDate && isValidCalendarDate(selectedDate)
      ? getIstWeekdayCode(selectedDate)
      : null;

  const hasDayMismatch =
    Boolean(activeWeekday) &&
    Boolean(item.runDays && item.runDays.length > 0) &&
    !item.runDays!.includes(activeWeekday!);

  return (
    <li className="bg-surface">
      <div className="flex items-stretch justify-between gap-2 px-3.5 py-2.5 sm:px-4">
        <button
          type="button"
          onClick={handleTogglePicker}
          aria-expanded={pickerOpen}
          className="group flex min-w-0 flex-1 items-center gap-3 rounded-control py-0.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span
            className={`inline-flex shrink-0 items-center rounded-control border px-2 py-0.5 font-mono text-xs font-semibold tabular-nums transition-colors ${
              pickerOpen
                ? "border-accent-border bg-accent-subtle text-accent"
                : "border-line-subtle bg-subtle text-ink group-hover:border-line"
            }`}
          >
            {item.number}
          </span>

          <div className="min-w-0 flex-1">
            <p className="break-words text-sm font-medium leading-snug text-ink group-hover:text-accent">
              {item.name}
            </p>

            {originLabel || destinationLabel ? (
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-ink-secondary">
                {originLabel ? <span className="break-words">{originLabel}</span> : null}
                {destinationLabel ? (
                  <span className="inline-flex min-w-0 items-center gap-1">
                    {originLabel ? (
                      <ArrowRight
                        className="h-3 w-3 shrink-0 text-ink-muted"
                        aria-hidden="true"
                      />
                    ) : null}
                    <span className="break-words">{destinationLabel}</span>
                  </span>
                ) : null}
              </p>
            ) : null}

            {kind === "recent" && (lastOpenedCaption || lastDateLabel) ? (
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-muted tabular-nums">
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="min-w-0 truncate">
                  {lastOpenedCaption ? `Opened ${lastOpenedCaption}` : "Opened"}
                  {lastDateLabel ? ` · Last run ${lastDateLabel}` : ""}
                </span>
              </p>
            ) : kind === "favourite" ? (
              <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-muted">
                <Bookmark className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                <span>Select date to track</span>
              </p>
            ) : null}
          </div>

          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent">
            <span className="hidden sm:inline">
              {pickerOpen ? "Choose date" : "Track"}
            </span>
            {pickerOpen ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onRemove(item.number)}
          aria-label={
            kind === "favourite"
              ? `Remove train ${item.number} (${item.name}) from favourite trains`
              : `Remove train ${item.number} (${item.name}) from recent searches`
          }
          title={kind === "favourite" ? "Remove favourite" : "Remove from history"}
          className="inline-flex h-11 w-11 shrink-0 self-center items-center justify-center rounded-control text-ink-muted transition-colors duration-150 hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:h-9 sm:w-9"
        >
          {kind === "favourite" ? (
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Explicit IST Origin Departure Date Confirmation Panel */}
      {pickerOpen ? (
        <div className="border-t border-line-subtle bg-subtle px-3.5 py-3 text-xs sm:px-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-ink-secondary">
              <Calendar className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              <span>Origin departure date (IST)</span>
            </span>
            {item.runDays && item.runDays.length > 0 ? (
              <span className="text-[11px] text-ink-muted">
                Runs {item.runDays.map(formatWeekdayCode).join(", ")}
              </span>
            ) : null}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {quickDates.map((option) => {
              const active = selectedDate === option.date;
              return (
                <button
                  key={option.date}
                  type="button"
                  onClick={() => setSelectedDate(option.date)}
                  aria-pressed={active}
                  className={`inline-flex min-h-11 items-center rounded-control border px-2.5 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9 ${
                    active
                      ? "border-accent-border bg-accent-subtle text-accent"
                      : "border-line-subtle bg-surface text-ink-secondary hover:border-line hover:text-ink"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}

            <label
              htmlFor={`saved-date-${kind}-${item.number}`}
              className="sr-only"
            >
              Origin departure date for train {item.number} in IST
            </label>
            <input
              id={`saved-date-${kind}-${item.number}`}
              type="date"
              value={selectedDate}
              onChange={(event) => {
                if (event.target.value) {
                  setSelectedDate(event.target.value);
                }
              }}
              className="h-11 rounded-control border border-line-subtle bg-surface px-2 text-xs text-ink tabular-nums transition-colors duration-150 hover:border-line focus:border-accent focus:outline-none sm:h-9"
            />
          </div>

          {hasDayMismatch ? (
            <p className="mt-2 text-[11px] font-medium text-warning-text">
              Does not typically depart origin on{" "}
              {formatIstDateLabel(selectedDate, false) ?? selectedDate}. Pick another
              date or continue if a special run exists.
            </p>
          ) : null}

          <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="inline-flex min-h-11 items-center rounded-control px-2.5 py-1 text-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!isValidCalendarDate(selectedDate) || navigating}
              onClick={handleOpenJourney}
              className="inline-flex min-h-11 items-center gap-1 rounded-control bg-accent px-3 py-1 text-xs font-medium text-white transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9"
            >
              <span>
                {navigating
                  ? "Opening..."
                  : `Track ${formatIstDateLabel(selectedDate, false) ?? selectedDate}`}
              </span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
