import { isValidCalendarDate } from "../railradar/dates";
import { isSupportedDemoJourneyTrainNumber } from "../capabilities";

export const SAVED_TRAINS_SCHEMA_VERSION = 1;
export const MAX_FAVOURITE_TRAINS = 50;
export const MAX_RECENT_SEARCHES = 10;
export const MAX_CANONICAL_TRAIN_NUMBER_LENGTH = 20;

/**
 * Canonical train identity contract (distinct from free-text search queries):
 * - Preserves string representation & leading zeros (`"02951"`, `"12951"`).
 * - Permits single internal spaces (e.g. `"7-SPL 1"`) matching `validateTrainNumber()`.
 * - Requires at least one ASCII digit (`0-9`) so plain station/train words cannot be saved.
 * - Excludes control characters, repeated whitespace, `/`, `\`, `..`, `?`, `#`.
 */
export const CANONICAL_SAVED_TRAIN_NUMBER_REGEX = /^(?=.*\d)(?!.*\s{2})[0-9A-Za-z _-]{1,20}$/;

export function normalizeCanonicalSavedTrainNumber(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_CANONICAL_TRAIN_NUMBER_LENGTH ||
    trimmed.includes("..") ||
    !CANONICAL_SAVED_TRAIN_NUMBER_REGEX.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

export function isValidCanonicalSavedTrainNumber(raw: unknown): raw is string {
  return normalizeCanonicalSavedTrainNumber(raw) !== null;
}

export function buildSavedTrainJourneyHref(
  trainNumber: string,
  departureDate: string,
  options?: { readonly demoScenario?: string | null }
): string | null {
  const canonical = normalizeCanonicalSavedTrainNumber(trainNumber);
  if (!canonical || !isValidCalendarDate(departureDate)) {
    return null;
  }
  const basePath = `/journey/${encodeURIComponent(canonical)}/${encodeURIComponent(departureDate)}`;
  if (options?.demoScenario && isSupportedDemoJourneyTrainNumber(canonical)) {
    return `${basePath}?demo=${encodeURIComponent(options.demoScenario)}`;
  }
  return basePath;
}

export const SAVED_TRAINS_STORAGE_KEYS = {
  default: {
    favourites: "railgaadi:saved:favourites:v1",
    recents: "railgaadi:saved:recents:v1",
  },
  demo: {
    favourites: "railgaadi:demo:favourites:v1",
    recents: "railgaadi:demo:recents:v1",
  },
} as const;

export type SavedTrainsScope = keyof typeof SAVED_TRAINS_STORAGE_KEYS;

/**
 * Minimal normalized train metadata permitted in browser storage.
 * Excludes live telemetry, complete upstream payloads, and railway geometry.
 */
export interface SavedTrainMetadata {
  readonly number: string;
  readonly name: string;
  readonly originCode: string | null;
  readonly originName: string | null;
  readonly destinationCode: string | null;
  readonly destinationName: string | null;
  readonly runDays: readonly string[] | null;
}

export interface FavouriteTrainRecord extends SavedTrainMetadata {
  readonly savedAt: string;
}

export interface RecentSearchRecord extends SavedTrainMetadata {
  readonly lastDepartureDate: string;
  readonly lastOpenedAt: string;
}

export interface SavedTrainInput {
  readonly number: string;
  readonly name: string;
  readonly originCode?: string | null;
  readonly originName?: string | null;
  readonly destinationCode?: string | null;
  readonly destinationName?: string | null;
  readonly runDays?: readonly string[] | null;
}

export interface SavedTrainsSnapshot {
  readonly favourites: readonly FavouriteTrainRecord[];
  readonly recents: readonly RecentSearchRecord[];
  readonly storageAvailable: boolean;
  readonly scope: SavedTrainsScope;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StorageEventLike {
  readonly key: string | null;
  readonly storageArea?: unknown;
}

export interface EventTargetLike {
  addEventListener(type: string, listener: (event: StorageEventLike) => void): void;
  removeEventListener(type: string, listener: (event: StorageEventLike) => void): void;
}

export type FavouriteMutationResult =
  | {
      readonly ok: true;
      readonly action: "added" | "updated" | "removed" | "restored";
      readonly record: FavouriteTrainRecord;
      readonly persistedToLocalStorage: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: "invalid_train" | "limit_exceeded" | "not_found";
      readonly max?: number;
      readonly message: string;
    };

export type RecentMutationResult =
  | {
      readonly ok: true;
      readonly record: RecentSearchRecord;
      readonly persistedToLocalStorage: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: "invalid_train" | "invalid_date";
      readonly message: string;
    };

interface VersionedEnvelope<T> {
  readonly version: number;
  readonly items: readonly T[];
}

function normalizeOptionalString(value: unknown, maxLength = 120): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) {
    return null;
  }
  return trimmed.slice(0, maxLength);
}

function normalizeRunDays(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const normalized = value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => /^(mon|tue|wed|thu|fri|sat|sun)$/.test(entry));

  if (normalized.length === 0) {
    return null;
  }
  return Array.from(new Set(normalized));
}

function normalizeIsoTimestamp(value: unknown, fallbackIso: string): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return fallbackIso;
}

/**
 * Normalizes minimal train metadata while preserving leading-zero train numbers as strings.
 */
export function normalizeSavedTrainMetadata(
  input: SavedTrainInput | null | undefined
): SavedTrainMetadata | null {
  if (!input || typeof input !== "object") {
    return null;
  }
  const rawNumber = normalizeCanonicalSavedTrainNumber(input.number);
  const rawName = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ") : "";

  if (!rawNumber || !rawName) {
    return null;
  }

  return {
    number: rawNumber,
    name: rawName.slice(0, 140),
    originCode: normalizeOptionalString(input.originCode, 16),
    originName: normalizeOptionalString(input.originName, 100),
    destinationCode: normalizeOptionalString(input.destinationCode, 16),
    destinationName: normalizeOptionalString(input.destinationName, 100),
    runDays: normalizeRunDays(input.runDays),
  };
}

function parseVersionedRecords<T>(
  rawJson: string | null,
  parseItem: (candidate: unknown) => T | null,
  maxItems: number
): readonly T[] {
  if (!rawJson) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (typeof parsed !== "object" || parsed === null) {
      return [];
    }
    const record = parsed as Record<string, unknown>;
    if (record.version !== SAVED_TRAINS_SCHEMA_VERSION || !Array.isArray(record.items)) {
      return [];
    }

    const valid: T[] = [];
    const seenNumbers = new Set<string>();
    for (const item of record.items) {
      const normalized = parseItem(item);
      if (!normalized) {
        continue;
      }
      const trainNumber = (normalized as { number?: string }).number;
      if (!trainNumber || seenNumbers.has(trainNumber)) {
        continue;
      }
      seenNumbers.add(trainNumber);
      valid.push(normalized);
      if (valid.length >= maxItems) {
        break;
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function parseFavouriteRecord(candidate: unknown): FavouriteTrainRecord | null {
  if (typeof candidate !== "object" || candidate === null) {
    return null;
  }
  const record = candidate as Record<string, unknown>;
  const base = normalizeSavedTrainMetadata({
    number: typeof record.number === "string" ? record.number : "",
    name: typeof record.name === "string" ? record.name : "",
    originCode: typeof record.originCode === "string" ? record.originCode : null,
    originName: typeof record.originName === "string" ? record.originName : null,
    destinationCode: typeof record.destinationCode === "string" ? record.destinationCode : null,
    destinationName: typeof record.destinationName === "string" ? record.destinationName : null,
    runDays: Array.isArray(record.runDays) ? (record.runDays as string[]) : null,
  });
  if (!base) {
    return null;
  }
  const savedAt = normalizeIsoTimestamp(record.savedAt, "1970-01-01T00:00:00.000Z");
  return { ...base, savedAt };
}

function parseRecentRecord(candidate: unknown): RecentSearchRecord | null {
  if (typeof candidate !== "object" || candidate === null) {
    return null;
  }
  const record = candidate as Record<string, unknown>;
  const base = normalizeSavedTrainMetadata({
    number: typeof record.number === "string" ? record.number : "",
    name: typeof record.name === "string" ? record.name : "",
    originCode: typeof record.originCode === "string" ? record.originCode : null,
    originName: typeof record.originName === "string" ? record.originName : null,
    destinationCode: typeof record.destinationCode === "string" ? record.destinationCode : null,
    destinationName: typeof record.destinationName === "string" ? record.destinationName : null,
    runDays: Array.isArray(record.runDays) ? (record.runDays as string[]) : null,
  });
  if (!base) {
    return null;
  }
  const lastDepartureDate =
    typeof record.lastDepartureDate === "string" ? record.lastDepartureDate.trim() : "";
  if (!isValidCalendarDate(lastDepartureDate)) {
    return null;
  }
  const lastOpenedAt = normalizeIsoTimestamp(
    record.lastOpenedAt,
    "1970-01-01T00:00:00.000Z"
  );
  return {
    ...base,
    lastDepartureDate,
    lastOpenedAt,
  };
}

function resolveBrowserStorage(): StorageLike | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const storage = window.localStorage;
    if (
      !storage ||
      typeof storage.getItem !== "function" ||
      typeof storage.setItem !== "function" ||
      typeof storage.removeItem !== "function"
    ) {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

export interface CreateSavedTrainsStoreOptions {
  readonly scope?: SavedTrainsScope;
  readonly storage?: StorageLike | null;
  readonly eventTarget?: EventTargetLike | null;
  readonly now?: () => number;
}

export interface SavedTrainsStore {
  readonly scope: SavedTrainsScope;
  getSnapshot(): SavedTrainsSnapshot;
  subscribe(listener: () => void): () => void;
  reloadFromStorage(): SavedTrainsSnapshot;
  isFavourite(trainNumber: string): boolean;
  addFavourite(
    input: SavedTrainInput,
    options?: { readonly savedAt?: string }
  ): FavouriteMutationResult;
  toggleFavourite(input: SavedTrainInput): FavouriteMutationResult;
  removeFavourite(trainNumber: string): FavouriteMutationResult;
  recordRecent(
    input: SavedTrainInput & { readonly departureDate: string },
    options?: { readonly openedAt?: string }
  ): RecentMutationResult;
  removeRecent(trainNumber: string): boolean;
  clearRecents(): boolean;
  dispose(): void;
}

export const EMPTY_SAVED_TRAINS_SNAPSHOT: SavedTrainsSnapshot = Object.freeze({
  favourites: [],
  recents: [],
  storageAvailable: false,
  scope: "default",
});

/**
 * Creates a dependency-free localStorage + in-memory fallback store for favourite
 * trains and recent searches with schema validation, quota protection, and cross-tab sync.
 */
export function createSavedTrainsStore(
  options: CreateSavedTrainsStoreOptions = {}
): SavedTrainsStore {
  const scope: SavedTrainsScope = options.scope ?? "default";
  const keys = SAVED_TRAINS_STORAGE_KEYS[scope];
  const now = options.now ?? Date.now;
  const hasExplicitStorage = Object.prototype.hasOwnProperty.call(options, "storage");
  const hasExplicitTarget = Object.prototype.hasOwnProperty.call(options, "eventTarget");

  const listeners = new Set<() => void>();
  let memoryFavourites: readonly FavouriteTrainRecord[] = [];
  let memoryRecents: readonly RecentSearchRecord[] = [];
  let storageHealthy = true;

  function getStorage(): StorageLike | null {
    return hasExplicitStorage ? (options.storage ?? null) : resolveBrowserStorage();
  }

  function getEventTarget(): EventTargetLike | null {
    if (hasExplicitTarget) {
      return options.eventTarget ?? null;
    }
    return typeof window !== "undefined" ? (window as unknown as EventTargetLike) : null;
  }

  function readList<T>(
    key: string,
    parseItem: (candidate: unknown) => T | null,
    maxItems: number,
    fallback: readonly T[]
  ): { items: readonly T[]; available: boolean } {
    const storage = getStorage();
    if (!storage) {
      return { items: fallback, available: false };
    }
    try {
      const raw = storage.getItem(key);
      return {
        items: parseVersionedRecords(raw, parseItem, maxItems),
        available: true,
      };
    } catch {
      return { items: fallback, available: false };
    }
  }

  function writeList<T>(key: string, items: readonly T[]): boolean {
    const storage = getStorage();
    if (!storage) {
      storageHealthy = false;
      return false;
    }
    const payload: VersionedEnvelope<T> = {
      version: SAVED_TRAINS_SCHEMA_VERSION,
      items,
    };
    try {
      storage.setItem(key, JSON.stringify(payload));
      storageHealthy = true;
      return true;
    } catch {
      // Fall back safely to in-memory copy on quota exhaustion or SecurityError.
      storageHealthy = false;
      return false;
    }
  }

  function buildInitialSnapshot(): SavedTrainsSnapshot {
    const favRead = readList(
      keys.favourites,
      parseFavouriteRecord,
      MAX_FAVOURITE_TRAINS,
      []
    );
    const recRead = readList(
      keys.recents,
      parseRecentRecord,
      MAX_RECENT_SEARCHES,
      []
    );
    memoryFavourites = favRead.items;
    memoryRecents = recRead.items;
    storageHealthy = favRead.available && recRead.available;
    return {
      favourites: memoryFavourites,
      recents: memoryRecents,
      storageAvailable: storageHealthy,
      scope,
    };
  }

  let snapshot: SavedTrainsSnapshot = buildInitialSnapshot();

  function commit(
    nextFavourites: readonly FavouriteTrainRecord[],
    nextRecents: readonly RecentSearchRecord[],
    available: boolean
  ) {
    memoryFavourites = nextFavourites;
    memoryRecents = nextRecents;
    storageHealthy = available;
    snapshot = {
      favourites: nextFavourites,
      recents: nextRecents,
      storageAvailable: available,
      scope,
    };
    for (const listener of listeners) {
      listener();
    }
  }

  function reloadFromStorage(): SavedTrainsSnapshot {
    const favRead = readList(
      keys.favourites,
      parseFavouriteRecord,
      MAX_FAVOURITE_TRAINS,
      memoryFavourites
    );
    const recRead = readList(
      keys.recents,
      parseRecentRecord,
      MAX_RECENT_SEARCHES,
      memoryRecents
    );
    commit(favRead.items, recRead.items, favRead.available && recRead.available);
    return snapshot;
  }

  const handleStorageEvent = (event: StorageEventLike) => {
    const storage = getStorage();
    if (event.storageArea && storage && event.storageArea !== storage) {
      return;
    }
    if (
      event.key !== null &&
      event.key !== keys.favourites &&
      event.key !== keys.recents
    ) {
      return;
    }
    reloadFromStorage();
  };

  const target = getEventTarget();
  let attached = false;
  if (target) {
    target.addEventListener("storage", handleStorageEvent);
    attached = true;
  }

  return {
    scope,
    getSnapshot() {
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reloadFromStorage,
    isFavourite(trainNumber) {
      const normalized = trainNumber.trim();
      if (!normalized) {
        return false;
      }
      return snapshot.favourites.some((item) => item.number === normalized);
    },
    addFavourite(input, addOptions) {
      const metadata = normalizeSavedTrainMetadata(input);
      if (!metadata) {
        return {
          ok: false,
          reason: "invalid_train",
          message: "Invalid train details cannot be saved.",
        };
      }

      const existingIndex = snapshot.favourites.findIndex(
        (item) => item.number === metadata.number
      );
      const isRestore = Boolean(addOptions?.savedAt);
      const timestamp = normalizeIsoTimestamp(
        addOptions?.savedAt,
        new Date(now()).toISOString()
      );

      if (existingIndex === -1 && snapshot.favourites.length >= MAX_FAVOURITE_TRAINS) {
        return {
          ok: false,
          reason: "limit_exceeded",
          max: MAX_FAVOURITE_TRAINS,
          message: `You can save up to ${MAX_FAVOURITE_TRAINS} favourite trains. Remove one to add another.`,
        };
      }

      const nextRecord: FavouriteTrainRecord = {
        ...metadata,
        savedAt:
          existingIndex !== -1 && !isRestore
            ? snapshot.favourites[existingIndex]!.savedAt
            : timestamp,
      };

      const nextFavourites =
        existingIndex !== -1
          ? snapshot.favourites.map((item, idx) =>
              idx === existingIndex ? nextRecord : item
            )
          : [nextRecord, ...snapshot.favourites];

      const persisted = writeList(keys.favourites, nextFavourites);
      commit(nextFavourites, snapshot.recents, persisted);

      return {
        ok: true,
        action: existingIndex !== -1 ? "updated" : isRestore ? "restored" : "added",
        record: nextRecord,
        persistedToLocalStorage: persisted,
      };
    },
    toggleFavourite(input) {
      const metadata = normalizeSavedTrainMetadata(input);
      if (!metadata) {
        return {
          ok: false,
          reason: "invalid_train",
          message: "Invalid train details cannot be bookmarked.",
        };
      }

      const existing = snapshot.favourites.find(
        (item) => item.number === metadata.number
      );
      if (existing) {
        const nextFavourites = snapshot.favourites.filter(
          (item) => item.number !== metadata.number
        );
        const persisted = writeList(keys.favourites, nextFavourites);
        commit(nextFavourites, snapshot.recents, persisted);
        return {
          ok: true,
          action: "removed",
          record: existing,
          persistedToLocalStorage: persisted,
        };
      }

      return this.addFavourite(metadata);
    },
    removeFavourite(trainNumber) {
      const normalized = trainNumber.trim();
      const existing = snapshot.favourites.find((item) => item.number === normalized);
      if (!existing) {
        return {
          ok: false,
          reason: "not_found",
          message: "Train is not in favourites.",
        };
      }
      const nextFavourites = snapshot.favourites.filter(
        (item) => item.number !== normalized
      );
      const persisted = writeList(keys.favourites, nextFavourites);
      commit(nextFavourites, snapshot.recents, persisted);
      return {
        ok: true,
        action: "removed",
        record: existing,
        persistedToLocalStorage: persisted,
      };
    },
    recordRecent(input, recOptions) {
      const metadata = normalizeSavedTrainMetadata(input);
      if (!metadata) {
        return {
          ok: false,
          reason: "invalid_train",
          message: "Invalid train details cannot be recorded.",
        };
      }
      const departureDate = input.departureDate?.trim() ?? "";
      if (!isValidCalendarDate(departureDate)) {
        return {
          ok: false,
          reason: "invalid_date",
          message: "Valid IST origin departure date is required.",
        };
      }

      const openedAt = normalizeIsoTimestamp(
        recOptions?.openedAt,
        new Date(now()).toISOString()
      );
      const nextRecord: RecentSearchRecord = {
        ...metadata,
        lastDepartureDate: departureDate,
        lastOpenedAt: openedAt,
      };

      const filtered = snapshot.recents.filter(
        (item) => item.number !== metadata.number
      );
      const nextRecents = [nextRecord, ...filtered].slice(0, MAX_RECENT_SEARCHES);
      const persisted = writeList(keys.recents, nextRecents);
      commit(snapshot.favourites, nextRecents, persisted);

      return {
        ok: true,
        record: nextRecord,
        persistedToLocalStorage: persisted,
      };
    },
    removeRecent(trainNumber) {
      const normalized = trainNumber.trim();
      const nextRecents = snapshot.recents.filter(
        (item) => item.number !== normalized
      );
      if (nextRecents.length === snapshot.recents.length) {
        return false;
      }
      const persisted = writeList(keys.recents, nextRecents);
      commit(snapshot.favourites, nextRecents, persisted);
      return true;
    },
    clearRecents() {
      const nextRecents: readonly RecentSearchRecord[] = [];
      const storage = getStorage();
      let ok = false;
      if (storage) {
        try {
          storage.removeItem(keys.recents);
          ok = true;
        } catch {
          ok = writeList(keys.recents, nextRecents);
        }
      }
      commit(snapshot.favourites, nextRecents, ok);
      return true;
    },
    dispose() {
      listeners.clear();
      if (attached && target) {
        target.removeEventListener("storage", handleStorageEvent);
        attached = false;
      }
    },
  };
}

const singletonStores: Partial<Record<SavedTrainsScope, SavedTrainsStore>> = {};

/**
 * Returns the browser-session store singleton for the requested scope (`default` vs isolated `demo`).
 */
export function getSavedTrainsStore(scope: SavedTrainsScope = "default"): SavedTrainsStore {
  if (typeof window === "undefined") {
    return createSavedTrainsStore({ scope, storage: null, eventTarget: null });
  }
  const existing = singletonStores[scope];
  if (existing) {
    return existing;
  }
  const created = createSavedTrainsStore({ scope });
  singletonStores[scope] = created;
  return created;
}
