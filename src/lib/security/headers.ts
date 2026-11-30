/**
 * Centralized HTTP security header configuration for RailGaadi.
 *
 * CSP Strategy (Next.js 16 App Router + Proxy Nonces + MapLibre GL JS):
 * - Page document navigations go through `src/proxy.ts`, which generates a fresh per-request
 *   cryptographic nonce and enforces `script-src 'self' 'nonce-...' 'strict-dynamic'` cleanly
 *   (no `'unsafe-inline'` scripts, no `'unsafe-eval'` in production, no `*` wildcards).
 * - `style-src` retains `'self' 'unsafe-inline'` strictly for React/chart dynamic inline widths
 *   and MapLibre GL JS marker/control element styles; stylesheets are served from `'self'`.
 * - Non-page routes (`/api/*`, static assets) receive enforced resource & framing protections
 *   via `next.config.ts` `headers()`.
 */

export interface SecurityHeaderEntry {
  readonly key: string;
  readonly value: string;
}

export interface BuildSecurityHeadersOptions {
  readonly nodeEnv?: string;
  readonly appUrl?: string;
  readonly maptilerConnectEnabled?: boolean;
  readonly nonce?: string;
  readonly includeReportOnly?: boolean;
}

function isTrueFlag(raw: string | undefined): boolean {
  const normalized = raw?.trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}

function resolveHttpsProductionDeployment(nodeEnv: string, appUrl: string | undefined): boolean {
  if (nodeEnv !== "production" || !appUrl) {
    return false;
  }
  try {
    const parsed = new URL(appUrl.trim());
    return (
      parsed.protocol === "https:" &&
      parsed.hostname !== "localhost" &&
      parsed.hostname !== "127.0.0.1"
    );
  } catch {
    return false;
  }
}

function resolveMapOriginSuffix(options: BuildSecurityHeadersOptions, nodeEnv: string): string {
  const isDev = nodeEnv === "development";
  const appDeploymentMode = process.env.APP_DEPLOYMENT_MODE?.trim().toLowerCase();
  const isPortfolioMode =
    appDeploymentMode === "portfolio" ||
    (appDeploymentMode !== "restricted-production" &&
      isTrueFlag(process.env.PORTFOLIO_MODE_ENABLED));

  const maptilerConnectEnabled =
    options.maptilerConnectEnabled ??
    (!isPortfolioMode &&
      Boolean(process.env.NEXT_PUBLIC_MAPTILER_KEY?.trim()) &&
      (isDev
        ? process.env.MAPTILER_ENABLED?.trim() !== "0" &&
          process.env.MAPTILER_ENABLED?.trim()?.toLowerCase() !== "false"
        : isTrueFlag(process.env.MAPTILER_ENABLED) &&
          isTrueFlag(process.env.MAPTILER_PRODUCTION_KEY_READY)));

  return maptilerConnectEnabled ? " https://api.maptiler.com" : "";
}

/**
 * Builds the enforced `Content-Security-Policy` directive string for document requests
 * with a per-request nonce (`script-src 'self' 'nonce-...' 'strict-dynamic'`), or resource
 * protections for non-HTML routes when omitted.
 */
export function buildEnforcedCspHeaderValue(
  options: BuildSecurityHeadersOptions = {}
): string {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? "production";
  const appUrl = options.appUrl ?? process.env.NEXT_PUBLIC_APP_URL;
  const isDev = nodeEnv === "development";
  const isHttpsProd = resolveHttpsProductionDeployment(nodeEnv, appUrl);
  const mapOrigin = resolveMapOriginSuffix(options, nodeEnv);

  const directives: string[] = [];
  if (options.nonce) {
    directives.push(
      "default-src 'self'",
      `script-src 'self' 'nonce-${options.nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'"
    );
  }

  directives.push(
    `img-src 'self' data: blob:${mapOrigin}`,
    `font-src 'self'${mapOrigin}`,
    `connect-src 'self'${mapOrigin}`,
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  );

  if (isHttpsProd) {
    directives.push("upgrade-insecure-requests");
  }

  return `${directives.join("; ")};`;
}

export function buildSecurityHeaders(
  options: BuildSecurityHeadersOptions = {}
): readonly SecurityHeaderEntry[] {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? "production";
  const appUrl = options.appUrl ?? process.env.NEXT_PUBLIC_APP_URL;
  const isDev = nodeEnv === "development";
  const isProd = nodeEnv === "production";
  const isHttpsProd = resolveHttpsProductionDeployment(nodeEnv, appUrl);
  const mapOrigin = resolveMapOriginSuffix(options, nodeEnv);

  const enforcedCsp = buildEnforcedCspHeaderValue(options);

  const headers: SecurityHeaderEntry[] = [
    {
      key: "X-Content-Type-Options",
      value: "nosniff",
    },
    {
      key: "Referrer-Policy",
      value: "strict-origin-when-cross-origin",
    },
    {
      key: "X-Frame-Options",
      value: "DENY",
    },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
    },
    {
      key: "Content-Security-Policy",
      value: enforcedCsp,
    },
  ];

  // Provide staged Report-Only check for strict `script-src` only when explicitly requested
  if (!options.nonce && options.includeReportOnly !== false) {
    headers.push({
      key: "Content-Security-Policy-Report-Only",
      value: [
        "default-src 'self'",
        `script-src 'self'${isDev ? " 'unsafe-eval'" : ""}`,
        "style-src 'self' 'unsafe-inline'",
        `img-src 'self' data: blob:${mapOrigin}`,
        `font-src 'self'${mapOrigin}`,
        `connect-src 'self'${mapOrigin}`,
        "worker-src 'self' blob:",
        "child-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; ") + ";",
    });
  }

  // Apply HSTS strictly for intended HTTPS production deployments (no includeSubDomains / preload).
  if (isProd && isHttpsProd) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=31536000",
    });
  }

  return headers;
}
