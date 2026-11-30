import Link from "next/link";
import { Bookmark } from "lucide-react";

interface SiteNavLinksProps {
  readonly activeNav?: "home" | "saved" | "none";
}

/**
 * Primary header navigation links keeping active `aria-current="page"` strictly
 * aligned across Home (`/`), Saved trains (`/saved`), and journey routes.
 */
export function SiteNavLinks({ activeNav = "home" }: SiteNavLinksProps) {
  const isHome = activeNav === "home";
  const isSaved = activeNav === "saved";

  return (
    <nav aria-label="Primary" className="flex items-center gap-1 sm:gap-1.5">
      <Link
        href="/"
        aria-current={isHome ? "page" : undefined}
        className={`inline-flex min-h-10 items-center rounded-control px-3 py-1.5 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-sm ${
          isHome
            ? "bg-accent-subtle text-accent hover:bg-accent-border/40"
            : "text-ink-secondary hover:bg-subtle hover:text-ink"
        }`}
      >
        Home
      </Link>
      <Link
        href="/saved"
        aria-current={isSaved ? "page" : undefined}
        className={`inline-flex min-h-10 items-center gap-1.5 rounded-control px-3 py-1.5 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-sm ${
          isSaved
            ? "bg-accent-subtle text-accent hover:bg-accent-border/40"
            : "text-ink-secondary hover:bg-subtle hover:text-ink"
        }`}
      >
        <Bookmark
          className={`h-3.5 w-3.5 ${
            isSaved ? "fill-current text-accent" : "text-ink-muted"
          }`}
          aria-hidden="true"
        />
        <span>Saved trains</span>
      </Link>
    </nav>
  );
}
