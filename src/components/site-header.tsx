import Link from "next/link";
import { BrandLogo } from "@/components/brand-logo";
import { SiteNavLinks } from "@/components/site-nav-links";

interface SiteHeaderProps {
  readonly wide?: boolean;
  readonly activeNav?: "home" | "saved" | "none";
}

/**
 * Top-level responsive navigation header for RailGaadi.
 */
export function SiteHeader({ wide = false, activeNav = "home" }: SiteHeaderProps) {
  const maxContainerClass = wide
    ? "max-w-[var(--journey-container-max)]"
    : "max-w-[var(--container-max)]";

  return (
    <header className="border-b border-line-subtle bg-canvas">
      <div
        className={`mx-auto flex h-14 w-full ${maxContainerClass} items-center justify-between gap-2 px-[var(--space-page-x)] sm:h-16`}
      >
        <Link
          href="/"
          className="group inline-flex min-h-10 items-center gap-2.5 rounded-control pr-2 text-ink transition-opacity duration-150 hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <BrandLogo />
        </Link>

        <SiteNavLinks activeNav={activeNav} />
      </div>
    </header>
  );
}
