import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/lib/security/headers";

/**
 * Next.js configuration.
 * Note: `cacheComponents` / PPR static shells are intentionally omitted so per-request
 * cryptographic CSP nonces (`src/proxy.ts`) can enforce strict `script-src` protection
 * across all App Router pages cleanly without static-shell nonce mismatch.
 */
const nextConfig: NextConfig = {
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [...buildSecurityHeaders({ includeReportOnly: false })],
      },
    ];
  },
};

export default nextConfig;
