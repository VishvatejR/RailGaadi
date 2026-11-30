import { NextResponse, type NextRequest } from "next/server";
import { buildSecurityHeaders } from "./lib/security/headers";

function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * Generates a fresh cryptographic per-request CSP nonce for every HTML document request,
 * attaching `x-nonce` and enforced `Content-Security-Policy` headers so Next.js 16 SSR
 * embeds valid nonces on framework & chunk scripts while blocking unauthorized inline scripts.
 */
export function proxy(request: NextRequest) {
  const nonce = generateCspNonce();
  const securityHeaders = buildSecurityHeaders({ nonce });
  const cspHeader =
    securityHeaders.find((h) => h.key === "Content-Security-Policy")?.value ?? "";

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", cspHeader);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  for (const h of securityHeaders) {
    response.headers.set(h.key, h.value);
  }

  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|maplibre|.*\\.json$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
