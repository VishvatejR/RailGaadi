interface SiteFooterProps {
  readonly wide?: boolean;
}

/**
 * Minimal footer with RailGaadi branding and an independent service disclaimer.
 */
export function SiteFooter({ wide = false }: SiteFooterProps) {
  const maxContainerClass = wide
    ? "max-w-[var(--journey-container-max)]"
    : "max-w-[var(--container-max)]";

  return (
    <footer className="mt-auto border-t border-line-subtle bg-canvas">
      <div
        className={`mx-auto flex w-full ${maxContainerClass} flex-col gap-2 px-[var(--space-page-x)] py-6 sm:flex-row sm:items-center sm:justify-between sm:gap-6`}
      >
        <p className="text-xs font-medium text-ink">
          RailGaadi{" "}
          <span className="font-normal text-ink-muted">
            &middot; Every journey, in sight.
          </span>
        </p>

        <p className="text-xs leading-relaxed text-ink-muted">
          Independent railway journey tracking service. Not affiliated with or endorsed by
          Indian Railways or IRCTC.
        </p>
      </div>
    </footer>
  );
}
