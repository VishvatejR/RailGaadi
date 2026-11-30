import type { JourneyRunStatus, ObservationFreshnessTier } from "./types";

export const IST_TIMEZONE = "Asia/Kolkata";
export const RECENT_OBSERVATION_MAX_SECONDS = 120;
export const STALE_OBSERVATION_MAX_SECONDS = 600;
export const STALE_OBSERVATION_THRESHOLD_MINUTES = 2;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAY_CODES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type WeekdayCode = (typeof WEEKDAY_CODES)[number];

const WEEKDAY_LABELS: Record<WeekdayCode, string> = {
  sun: "Sun",
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
};

/**
 * Validates strict YYYY-MM-DD calendar date syntax and impossible dates (e.g. 2026-02-30).
 */
export function isValidCalendarDate(dateStr: string): boolean {
  const match = DATE_PATTERN.exec(dateStr);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

/**
 * Returns the current calendar date (`YYYY-MM-DD`) in Indian Standard Time (`Asia/Kolkata`).
 */
export function getIstTodayDateString(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

/**
 * Shifts a valid `YYYY-MM-DD` calendar date by `deltaDays`.
 */
export function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const match = DATE_PATTERN.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid ISO date string: ${dateStr}`);
  }

  const utcDate = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays)
  );
  const year = String(utcDate.getUTCFullYear());
  const month = String(utcDate.getUTCMonth() + 1).padStart(2, "0");
  const day = String(utcDate.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Returns the lowercase 3-letter weekday code (`mon`..`sun`) for an IST calendar date.
 */
export function getIstWeekdayCode(dateStr: string): WeekdayCode {
  const match = DATE_PATTERN.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid ISO date string: ${dateStr}`);
  }

  const utcDate = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  );
  return WEEKDAY_CODES[utcDate.getUTCDay()] ?? "sun";
}

export function formatWeekdayCode(code: string): string {
  const normalized = code.toLowerCase() as WeekdayCode;
  return WEEKDAY_LABELS[normalized] ?? code;
}

/**
 * Formats an ISO 8601 timestamp into 24-hour IST time (e.g. `07:50`).
 */
export function formatIstTime(isoTimestamp: string | null | undefined): string | null {
  if (!isoTimestamp) {
    return null;
  }

  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed);
}

/**
 * Formats a `YYYY-MM-DD` date or ISO timestamp as `25 Nov 2026` in IST.
 */
export function formatIstDateLabel(
  dateOrIso: string | null | undefined,
  includeYear = true
): string | null {
  if (!dateOrIso) {
    return null;
  }

  const parsed = DATE_PATTERN.test(dateOrIso)
    ? new Date(`${dateOrIso}T00:00:00+05:30`)
    : new Date(dateOrIso);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TIMEZONE,
    day: "numeric",
    month: "short",
    ...(includeYear ? { year: "numeric" } : {}),
  }).format(parsed);
}

/**
 * Formats an ISO 8601 timestamp as `25 Nov 2026, 01:48 IST`.
 */
export function formatIstTimestampFull(isoTimestamp: string | null | undefined): string | null {
  if (!isoTimestamp) {
    return null;
  }

  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  const datePart = formatIstDateLabel(isoTimestamp, true);
  const timePart = formatIstTime(isoTimestamp);
  if (!datePart || !timePart) {
    return null;
  }

  return `${datePart}, ${timePart} IST`;
}

/**
 * Extracts the `YYYY-MM-DD` IST calendar date for an ISO 8601 timestamp.
 */
export function getIstDateFromTimestamp(isoTimestamp: string | null | undefined): string | null {
  if (!isoTimestamp) {
    return null;
  }

  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return getIstTodayDateString(parsed);
}

export interface ObservationFreshnessInfo {
  readonly freshnessTier: ObservationFreshnessTier;
  readonly observationAgeSeconds: number | null;
  readonly isStale: boolean;
  readonly staleAgeMinutes: number | null;
}

/**
 * Evaluates provisional live telemetry freshness strictly from `lastUpdatedAt`
 * without inferring liveness when status is not `"running"`:
 * - 0–120s: `recent`
 * - >120s–600s: `stale`
 * - >600s: `outdated`
 * - missing/invalid: `unknown`
 */
export function getObservationFreshness(
  lastUpdatedAt: string | null | undefined,
  status: JourneyRunStatus,
  nowMs = Date.now()
): ObservationFreshnessInfo {
  if (!lastUpdatedAt) {
    return {
      freshnessTier: "unknown",
      observationAgeSeconds: null,
      isStale: false,
      staleAgeMinutes: null,
    };
  }

  const parsedMs = Date.parse(lastUpdatedAt);
  if (Number.isNaN(parsedMs)) {
    return {
      freshnessTier: "unknown",
      observationAgeSeconds: null,
      isStale: false,
      staleAgeMinutes: null,
    };
  }

  const deltaMs = nowMs - parsedMs;
  // Reject implausibly far future timestamps (> 5 min clock skew) as unknown freshness.
  if (deltaMs < -300_000) {
    return {
      freshnessTier: "unknown",
      observationAgeSeconds: null,
      isStale: false,
      staleAgeMinutes: null,
    };
  }

  const ageSeconds = Math.max(0, Math.round(deltaMs / 1000));
  const ageMinutes = Math.max(0, Math.round(ageSeconds / 60));

  if (status !== "running") {
    return {
      freshnessTier: "unknown",
      observationAgeSeconds: ageSeconds,
      isStale: false,
      staleAgeMinutes: ageMinutes,
    };
  }

  let freshnessTier: ObservationFreshnessTier;
  if (ageSeconds <= RECENT_OBSERVATION_MAX_SECONDS) {
    freshnessTier = "recent";
  } else if (ageSeconds <= STALE_OBSERVATION_MAX_SECONDS) {
    freshnessTier = "stale";
  } else {
    freshnessTier = "outdated";
  }

  return {
    freshnessTier,
    observationAgeSeconds: ageSeconds,
    isStale: freshnessTier === "stale" || freshnessTier === "outdated",
    staleAgeMinutes: ageMinutes,
  };
}

/**
 * Evaluates observation staleness strictly from RailRadar's `lastUpdatedAt` timestamp.
 */
export function getStalenessInfo(
  lastUpdatedAt: string | null | undefined,
  status: JourneyRunStatus,
  nowMs = Date.now()
): ObservationFreshnessInfo {
  return getObservationFreshness(lastUpdatedAt, status, nowMs);
}

/**
 * Formats an observation age in seconds into compact human-readable phrasing (`45s ago`, `4m ago`, `2h 10m ago`).
 */
export function formatRelativeAge(ageSeconds: number | null): string | null {
  if (ageSeconds === null || !Number.isFinite(ageSeconds) || ageSeconds < 0) {
    return null;
  }

  if (ageSeconds < 60) {
    return `${Math.round(ageSeconds)}s ago`;
  }

  const totalMinutes = Math.floor(ageSeconds / 60);
  if (totalMinutes < 60) {
    return `${totalMinutes}m ago`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m ago` : `${hours}h ago`;
}

/**
 * Returns a concise UI label for telemetry freshness tiers.
 */
export function formatFreshnessLabel(tier: ObservationFreshnessTier): string {
  switch (tier) {
    case "recent":
      return "Recent";
    case "stale":
      return "Stale";
    case "outdated":
      return "Outdated";
    case "unknown":
      return "Freshness unknown";
  }
}

/**
 * Finds valid nearby IST origin departure dates matching a train's `runDays`.
 */
export function findCandidateIstDates(
  runDays: readonly string[],
  centerDateStr: string,
  count = 4
): string[] {
  if (!isValidCalendarDate(centerDateStr)) {
    return [];
  }

  const allowed = new Set(runDays.map((d) => d.toLowerCase()));
  if (allowed.size === 0) {
    return [shiftIsoDate(centerDateStr, -1), centerDateStr, shiftIsoDate(centerDateStr, 1)];
  }

  const offsets = [-1, 0, 1, -2, 2, 3, 4, 5, 6];
  const matches: string[] = [];

  for (const offset of offsets) {
    const candidate = shiftIsoDate(centerDateStr, offset);
    if (allowed.has(getIstWeekdayCode(candidate))) {
      matches.push(candidate);
      if (matches.length >= count) {
        break;
      }
    }
  }

  return matches.sort();
}
