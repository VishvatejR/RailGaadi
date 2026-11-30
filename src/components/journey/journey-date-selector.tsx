"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Calendar } from "lucide-react";
import {
  formatIstDateLabel,
  formatWeekdayCode,
  isValidCalendarDate,
  shiftIsoDate,
} from "@/lib/railradar/dates";

interface JourneyDateSelectorProps {
  readonly trainNumber: string;
  readonly selectedDate: string;
  readonly istToday: string;
  readonly runDays?: readonly string[];
  readonly compact?: boolean;
}

/**
 * Allows switching the train run by origin departure date in IST (`Asia/Kolkata`).
 */
export function JourneyDateSelector({
  trainNumber,
  selectedDate,
  istToday,
  runDays,
  compact = false,
}: JourneyDateSelectorProps) {
  const router = useRouter();
  const [customDate, setCustomDate] = useState(
    isValidCalendarDate(selectedDate) ? selectedDate : istToday
  );

  const istYesterday = shiftIsoDate(istToday, -1);
  const istTomorrow = shiftIsoDate(istToday, 1);

  const quickDates = [
    { date: istYesterday, label: "Yesterday" },
    { date: istToday, label: "Today" },
    { date: istTomorrow, label: "Tomorrow" },
  ];

  function navigateToDate(targetDate: string) {
    if (!targetDate || targetDate === selectedDate) {
      return;
    }
    router.push(`/journey/${encodeURIComponent(trainNumber)}/${targetDate}`);
  }

  function handleCustomSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (customDate) {
      navigateToDate(customDate);
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
          <Calendar className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
          <span>Origin departure date (IST)</span>
          {runDays && runDays.length > 0 ? (
            <span className="text-ink-muted">
              &middot; Runs {runDays.map(formatWeekdayCode).join(", ")}
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {quickDates.map((option) => {
          const isCurrent = selectedDate === option.date;
          const shortDate = formatIstDateLabel(option.date, false);
          return (
            <button
              key={option.date}
              type="button"
              onClick={() => navigateToDate(option.date)}
              aria-pressed={isCurrent}
              className={`inline-flex min-h-11 items-center gap-1 rounded-control border px-2.5 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9 ${
                isCurrent
                  ? "border-accent-border bg-accent-subtle text-accent"
                  : "border-line-subtle bg-surface text-ink-secondary hover:border-line hover:bg-subtle hover:text-ink"
              }`}
            >
              <span>{option.label}</span>
              {!compact && shortDate ? (
                <span className="text-ink-muted tabular-nums">({shortDate})</span>
              ) : null}
            </button>
          );
        })}

        <form onSubmit={handleCustomSubmit} className="inline-flex items-center gap-1.5">
          <label htmlFor="journey-date-input" className="sr-only">
            Custom origin departure date in IST
          </label>
          <input
            id="journey-date-input"
            type="date"
            value={customDate}
            onChange={(event) => setCustomDate(event.target.value)}
            className="h-11 rounded-control border border-line-subtle bg-surface px-2.5 text-xs text-ink tabular-nums transition-colors duration-150 hover:border-line focus:border-accent focus:outline-none sm:h-9"
          />
          <button
            type="submit"
            disabled={!customDate || customDate === selectedDate}
            className="inline-flex h-11 min-w-11 items-center justify-center rounded-control border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors duration-150 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:h-9 sm:min-w-0 sm:px-2.5"
          >
            Go
          </button>
        </form>
      </div>
    </div>
  );
}
