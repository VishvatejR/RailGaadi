import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SavedTrainsView } from "@/components/saved/saved-trains-view";
import { RESTRICTED_DEFAULT_CAPABILITIES } from "@/lib/capabilities";
import { getPublicFeatureCapabilities } from "@/lib/policy";

export const metadata: Metadata = {
  title: "Saved trains — RailGaadi",
  description:
    "View your bookmarked favourite Indian Railways trains and recent lookups stored locally in your browser.",
};

async function SavedTrainsContent() {
  await connection();
  const capabilities = getPublicFeatureCapabilities();
  return <SavedTrainsView capabilities={capabilities} />;
}

export default function SavedTrainsPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <SiteHeader activeNav="saved" />

      <main className="mx-auto w-full max-w-[var(--container-max)] flex-1 px-[var(--space-page-x)] py-[var(--space-section-y)]">
        <Suspense fallback={<SavedTrainsView capabilities={RESTRICTED_DEFAULT_CAPABILITIES} />}>
          <SavedTrainsContent />
        </Suspense>
      </main>

      <SiteFooter />
    </div>
  );
}
