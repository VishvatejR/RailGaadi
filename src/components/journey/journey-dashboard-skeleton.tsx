/**
 * Skeleton loading state matching the widened 2-column dashboard and station timeline layout.
 */
export function JourneyDashboardSkeleton() {
  return (
    <div
      className="space-y-5"
      role="status"
      aria-label="Loading train journey dashboard"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="h-9 w-32 animate-pulse rounded-control bg-muted motion-reduce:animate-none" />
        <div className="flex items-center gap-2">
          <div className="h-9 w-24 animate-pulse rounded-control bg-muted motion-reduce:animate-none" />
          <div className="h-9 w-24 animate-pulse rounded-control bg-muted motion-reduce:animate-none" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(360px,420px)_minmax(0,1fr)] lg:items-start">
        <div className="rounded-panel border border-line-subtle bg-surface p-5 shadow-control">
          <div className="flex flex-wrap items-center gap-2">
            <div className="h-5 w-16 animate-pulse rounded-control bg-muted motion-reduce:animate-none" />
            <div className="h-5 w-20 animate-pulse rounded-pill bg-muted motion-reduce:animate-none" />
          </div>
          <div className="mt-3 h-6 w-64 max-w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
          <div className="mt-2 h-4 w-48 max-w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
          <div className="mt-4 h-44 w-full animate-pulse rounded-control bg-muted motion-reduce:animate-none" />
          <div className="mt-4 h-2 w-full animate-pulse rounded-pill bg-muted motion-reduce:animate-none" />
        </div>

        <div className="h-[360px] animate-pulse rounded-panel border border-line-subtle bg-[#0B0F17] sm:h-[440px] lg:h-[620px] motion-reduce:animate-none" />
      </div>

      <div className="rounded-panel border border-line-subtle bg-surface p-5 shadow-control sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-4">
          <div className="h-5 w-36 animate-pulse rounded bg-muted motion-reduce:animate-none" />
          <div className="h-8 w-52 animate-pulse rounded-control bg-muted motion-reduce:animate-none" />
        </div>
        <div className="mt-4 space-y-4">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="flex items-start gap-3">
              <div className="mt-1 h-3 w-3 shrink-0 animate-pulse rounded-pill bg-muted motion-reduce:animate-none" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-4 w-48 max-w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
                <div className="h-3.5 w-64 max-w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
