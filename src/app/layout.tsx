import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

export const metadata: Metadata = {
  title: "RailGaadi — Indian Railway Journey Tracker",
  description:
    "Every journey, in sight. Search Indian Railways trains by number or name to track running status, station timelines, and journey progress.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Read `x-nonce` injected by `src/proxy.ts` so Next.js dynamically renders with the
  // request-specific CSP nonce attached to hydrated framework and bundle scripts.
  await headers();

  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className="h-full bg-canvas antialiased"
    >
      <body className="min-h-full bg-canvas text-ink selection:bg-accent selection:text-white">
        {children}
      </body>
    </html>
  );
}
