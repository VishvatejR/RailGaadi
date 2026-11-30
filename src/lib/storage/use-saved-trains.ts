"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  EMPTY_SAVED_TRAINS_SNAPSHOT,
  getSavedTrainsStore,
  type SavedTrainsScope,
  type SavedTrainsSnapshot,
  type SavedTrainsStore,
} from "./saved-trains";

const SERVER_SNAPSHOT_DEFAULT: SavedTrainsSnapshot = EMPTY_SAVED_TRAINS_SNAPSHOT;
const SERVER_SNAPSHOT_DEMO: SavedTrainsSnapshot = Object.freeze({
  favourites: [],
  recents: [],
  storageAvailable: false,
  scope: "demo",
});

/**
 * Detects explicit `?demo=saved` browser verification query ONLY when demo mode
 * is authorized by server policy, preventing unauthorized URL activation in production.
 */
export function useIsDemoSavedMode(demoAllowed: boolean): boolean {
  const [hasDemoSavedParam, setHasDemoSavedParam] = useState(false);

  useEffect(() => {
    const syncFromUrl = () => {
      try {
        setHasDemoSavedParam(
          new URLSearchParams(window.location.search).get("demo") === "saved"
        );
      } catch {
        setHasDemoSavedParam(false);
      }
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);

  return Boolean(demoAllowed && hasDemoSavedParam);
}

/**
 * Reports whether a user supplied a `?demo=...` parameter while demo mode is disabled
 * by deployment policy so views can surface an explicit unavailable notice.
 */
export function useHasRejectedDemoQuery(demoAllowed: boolean): boolean {
  const [hasAnyDemoParam, setHasAnyDemoParam] = useState(false);

  useEffect(() => {
    const syncFromUrl = () => {
      try {
        setHasAnyDemoParam(new URLSearchParams(window.location.search).has("demo"));
      } catch {
        setHasAnyDemoParam(false);
      }
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);

  return Boolean(!demoAllowed && hasAnyDemoParam);
}

/**
 * Hydrates cleanly with zero SSR mismatch and stays subscribed to both same-tab
 * mutations and cross-tab `storage` events.
 */
export function useSavedTrains(scope: SavedTrainsScope = "default"): {
  readonly snapshot: SavedTrainsSnapshot;
  readonly store: SavedTrainsStore;
} {
  const store = getSavedTrainsStore(scope);
  const serverSnapshot =
    scope === "demo" ? SERVER_SNAPSHOT_DEMO : SERVER_SNAPSHOT_DEFAULT;

  const snapshot = useSyncExternalStore(
    (onStoreChange) => store.subscribe(onStoreChange),
    () => store.getSnapshot(),
    () => serverSnapshot
  );

  return { snapshot, store };
}
