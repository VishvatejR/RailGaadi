"use client";

import { useEffect, useState } from "react";
import { Bookmark, Check, RotateCcw } from "lucide-react";
import type {
  FavouriteTrainRecord,
  SavedTrainInput,
  SavedTrainsScope,
} from "@/lib/storage/saved-trains";
import { useSavedTrains } from "@/lib/storage/use-saved-trains";

export interface FavouriteFeedbackState {
  readonly kind: "saved" | "removed" | "restored" | "error";
  readonly message: string;
  readonly removedRecord?: FavouriteTrainRecord;
}

interface FavouriteTrainButtonProps {
  readonly train: SavedTrainInput;
  readonly scope?: SavedTrainsScope;
  readonly variant?: "icon" | "pill" | "dark-pill";
  readonly inlineFeedback?: boolean;
  readonly onFeedback?: (feedback: FavouriteFeedbackState) => void;
}

/**
 * Accessible star/bookmark button synchronized across components via `useSavedTrains`.
 * Supports instant undo on removal and keeps demo fixture actions isolated from real storage.
 */
export function FavouriteTrainButton({
  train,
  scope = "default",
  variant = "pill",
  inlineFeedback = false,
  onFeedback,
}: FavouriteTrainButtonProps) {
  const { snapshot, store } = useSavedTrains(scope);
  const [feedback, setFeedback] = useState<FavouriteFeedbackState | null>(null);

  const normalizedNumber = train.number.trim();
  const isFavourite = snapshot.favourites.some(
    (item) => item.number === normalizedNumber
  );

  useEffect(() => {
    if (!feedback) {
      return;
    }
    const timer = setTimeout(() => setFeedback(null), 5000);
    return () => clearTimeout(timer);
  }, [feedback]);

  function emitFeedback(next: FavouriteFeedbackState) {
    if (inlineFeedback) {
      setFeedback(next);
    }
    onFeedback?.(next);
  }

  function handleToggle() {
    const result = store.toggleFavourite(train);
    if (!result.ok) {
      emitFeedback({
        kind: "error",
        message: result.message,
      });
      return;
    }

    if (result.action === "removed") {
      emitFeedback({
        kind: "removed",
        message:
          scope === "demo"
            ? `Removed ${result.record.number} (demo session)`
            : `Removed ${result.record.number} from favourites`,
        removedRecord: result.record,
      });
      return;
    }

    emitFeedback({
      kind: "saved",
      message:
        scope === "demo"
          ? `Bookmarked ${result.record.number} in demo session only`
          : !result.persistedToLocalStorage
            ? `Saved ${result.record.number} for this session`
            : `Saved ${result.record.number} to favourites`,
    });
  }

  function handleUndoRemove() {
    if (!feedback?.removedRecord) {
      return;
    }
    const restored = store.addFavourite(feedback.removedRecord, {
      savedAt: feedback.removedRecord.savedAt,
    });
    if (restored.ok) {
      emitFeedback({
        kind: "restored",
        message: `Restored ${restored.record.number} to favourites`,
      });
    } else {
      emitFeedback({
        kind: "error",
        message: restored.message,
      });
    }
  }

  const labelText = isFavourite ? "Saved" : "Save";
  const ariaLabel = isFavourite
    ? `Remove train ${train.number} (${train.name}) from favourite trains`
    : `Save train ${train.number} (${train.name}) to favourite trains`;

  const buttonClasses =
    variant === "icon"
      ? `inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:h-9 sm:w-9 ${
          isFavourite
            ? "border-accent-border bg-accent-subtle text-accent hover:bg-accent-border/40"
            : "border-line-subtle bg-surface text-ink-muted hover:border-line hover:bg-subtle hover:text-ink"
        }`
      : variant === "dark-pill"
        ? `inline-flex min-h-11 items-center gap-1.5 rounded border px-3 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-8 sm:px-2.5 sm:text-[11px] ${
            isFavourite
              ? "border-blue-400/50 bg-blue-500/20 text-blue-200 hover:bg-blue-500/30"
              : "border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"
          }`
        : `inline-flex min-h-11 items-center gap-1.5 rounded-control border px-3 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9 ${
            isFavourite
              ? "border-accent-border bg-accent-subtle text-accent hover:bg-accent-border/40"
              : "border-line-subtle bg-surface text-ink-secondary hover:border-line hover:bg-subtle hover:text-ink"
          }`;

  return (
    <div className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={handleToggle}
        aria-pressed={isFavourite}
        aria-label={ariaLabel}
        title={
          scope === "demo"
            ? `${ariaLabel} (demo storage only)`
            : ariaLabel
        }
        className={buttonClasses}
      >
        <Bookmark
          className={`h-3.5 w-3.5 shrink-0 ${
            isFavourite ? "fill-current" : ""
          }`}
          aria-hidden="true"
        />
        {variant === "icon" ? null : <span>{labelText}</span>}
      </button>

      {inlineFeedback && feedback ? (
        <span
          role="status"
          aria-live="polite"
          className={`inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-0.5 text-[11px] font-medium ${
            variant === "dark-pill"
              ? feedback.kind === "error"
                ? "border-amber-400/35 bg-amber-500/15 text-amber-200"
                : "border-white/15 bg-white/10 text-slate-200"
              : feedback.kind === "error"
                ? "border-warning-border bg-warning-bg text-warning-text"
                : "border-line-subtle bg-subtle text-ink-secondary"
          }`}
        >
          {feedback.kind === "saved" || feedback.kind === "restored" ? (
            <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : null}
          <span>{feedback.message}</span>
          {feedback.kind === "removed" && feedback.removedRecord ? (
            <button
              type="button"
              onClick={handleUndoRemove}
              className={`inline-flex items-center gap-1 font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                variant === "dark-pill" ? "text-blue-300" : "text-accent"
              }`}
            >
              <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
              <span>Undo</span>
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}
