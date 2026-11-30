import type { SVGProps } from "react";

interface BrandMarkProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

/**
 * Original geometric railway mark combining converging rails and a forward signal node.
 */
export function BrandMark({ size = 28, className, ...props }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect width="28" height="28" rx="7" fill="currentColor" />
      <path
        d="M8.5 21.5L11.75 11.75M19.5 21.5L16.25 11.75"
        stroke="#FFFFFF"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M10.6 16H17.4M9.4 19.25H18.6"
        stroke="#FFFFFF"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeOpacity="0.85"
      />
      <circle cx="14" cy="7.75" r="2.25" fill="#FFFFFF" />
    </svg>
  );
}

/**
 * RailGaadi logo pairing the geometric railway emblem with the wordmark.
 */
export function BrandLogo() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandMark className="h-7 w-7 shrink-0 text-accent" />
      <span className="text-[16px] font-semibold tracking-[-0.02em] text-ink">
        RailGaadi
      </span>
    </span>
  );
}
