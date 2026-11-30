import type { ReactNode } from "react";

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  statusNote: string;
}

/**
 * Restrained empty-state container used for unpopulated search history and saved trains.
 */
export function EmptyState({ icon, title, description, statusNote }: EmptyStateProps) {
  return (
    <div className="flex flex-1 flex-col justify-between rounded-panel border border-line-subtle bg-subtle p-5 sm:p-6">
      <div>
        <div className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-line-subtle bg-surface text-ink-muted shadow-control">
          {icon}
        </div>
        <h3 className="mt-3.5 text-sm font-medium text-ink">{title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-ink-secondary">{description}</p>
      </div>

      <p className="mt-4 text-xs font-medium text-ink-muted">{statusNote}</p>
    </div>
  );
}
