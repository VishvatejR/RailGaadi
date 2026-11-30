interface JourneyMapSkeletonProps {
  readonly variant?: "dashboard" | "fullscreen";
}

/**
 * Non-interactive dark loading shell displayed while the client MapLibre bundle initializes.
 */
export function JourneyMapSkeleton({
  variant = "dashboard",
}: JourneyMapSkeletonProps) {
  const containerClass =
    variant === "fullscreen"
      ? "relative h-dvh w-full bg-[#0B0F17]"
      : "relative h-[340px] w-full rounded-panel border border-line-subtle bg-[#0B0F17] sm:h-[430px] lg:h-[620px]";

  return (
    <div
      className={containerClass}
      role="status"
      aria-label="Loading interactive dark railway map"
    >
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="h-8 w-8 animate-pulse rounded-full border border-white/15 bg-white/10 motion-reduce:animate-none" />
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-200">
            Loading railway corridor map&hellip;
          </p>
          <p className="text-[11px] text-slate-400">
            Preparing MapTiler Dataviz Dark canvas and route geometry
          </p>
        </div>
      </div>
    </div>
  );
}
