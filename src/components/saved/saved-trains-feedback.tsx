"use client";

import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import type {
  FavouriteTrainRecord,
  SavedTrainsStore,
} from "@/lib/storage/saved-trains";

/**
 * Shared local feedback/undo state hook for homepage and `/saved` favourite removal.
 */
export function useRemovedFavouriteUndo(store: SavedTrainsStore) {
  const [removedFavourite, setRemovedFavourite] = useState<FavouriteTrainRecord | null>(
    null
  );

  useEffect(() => {
    if (!removedFavourite) {
      return;
    }
    const timer = setTimeout(() => setRemovedFavourite(null), 6000);
    return () => clearTimeout(timer);
  }, [removedFavourite]);

  function handleRemoveFavourite(trainNumber: string) {
    const result = store.removeFavourite(trainNumber);
    if (result.ok && result.action === "removed") {
      setRemovedFavourite(result.record);
    }
  }

  function handleUndoFavourite() {
    if (!removedFavourite) {
      return;
    }
    const restored = store.addFavourite(removedFavourite, {
      savedAt: removedFavourite.savedAt,
    });
    if (restored.ok) {
      setRemovedFavourite(null);
    }
  }

  return {
    removedFavourite,
    handleRemoveFavourite,
    handleUndoFavourite,
  };
}

interface RemovedFavouriteBannerProps {
  readonly removedFavourite: FavouriteTrainRecord | null;
  readonly onUndo: () => void;
  readonly showTrainName?: boolean;
}

export function RemovedFavouriteBanner({
  removedFavourite,
  onUndo,
  showTrainName = false,
}: RemovedFavouriteBannerProps) {
  if (!removedFavourite) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-line-subtle bg-subtle px-3.5 py-2 text-xs text-ink-secondary"
    >
      <span className="truncate">
        Removed{" "}
        <span className="font-mono font-semibold text-ink">
          {removedFavourite.number}
        </span>
        {showTrainName ? ` (${removedFavourite.name})` : ""} from favourites
      </span>
      <button
        type="button"
        onClick={onUndo}
        className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-control border border-accent-border bg-accent-subtle px-2.5 py-1 text-xs font-medium text-accent transition-colors hover:bg-accent-border/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <RotateCcw className="h-3 w-3" aria-hidden="true" />
        <span>Undo</span>
      </button>
    </div>
  );
}

interface ClearHistoryControlProps {
  readonly onConfirmClear: () => void;
  readonly borderedRestingButton?: boolean;
}

export function ClearHistoryControl({
  onConfirmClear,
  borderedRestingButton = false,
}: ClearHistoryControlProps) {
  const [confirming, setConfirming] = useState(false);

  if (confirming) {
    return (
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            onConfirmClear();
            setConfirming(false);
          }}
          className="inline-flex min-h-8 items-center rounded-control border border-danger-border bg-danger-bg px-2.5 py-1 text-xs font-medium text-danger-text transition-colors duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Confirm clear
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="inline-flex min-h-8 items-center rounded-control px-2 py-1 text-xs font-medium text-ink-muted hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setConfirming(true)}
      className={
        borderedRestingButton
          ? "inline-flex min-h-8 items-center rounded-control border border-line-subtle bg-surface px-2.5 py-1 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-line hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          : "inline-flex min-h-8 items-center rounded-control px-2 py-1 text-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      }
    >
      Clear history
    </button>
  );
}
