import net from "node:net";

/**
 * Strict provider endpoint validation & redirect rejection helpers to mitigate SSRF
 * on server-to-provider HTTP requests.
 *
 * NOTE: Validation here enforces scheme, credentials, port, literal private/loopback IPs,
 * path shape, and explicit hostname allowlists. It intentionally does NOT claim that
 * upfront hostname/DNS checks prevent DNS rebinding against compromised resolvers.
 */

export class ProviderEndpointConfigError extends Error {
  readonly provider: string;

  constructor(provider: string, message = "Provider endpoint configuration is invalid.") {
    super(message);
    this.name = "ProviderEndpointConfigError";
    this.provider = provider;
  }
}

export interface ValidateProviderUrlOptions {
  readonly provider: string;
  readonly allowedHosts: readonly string[];
  readonly expectedPathPrefix?: string;
  readonly expectedExactPath?: string;
}

function isDisallowedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8 ("this host")
  if (a === 10) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 127) return true; // Loopback
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isDisallowedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
    return true;
  }
  if (lower.startsWith("::ffff:")) {
    const mappedV4 = lower.slice("::ffff:".length);
    if (net.isIPv4(mappedV4)) {
      return isDisallowedIpv4(mappedV4);
    }
    return true;
  }
  return true; // Reject all literal IPv6 addresses for external fixed HTTPS providers
}

function isPrivateOrDisallowedHostLiteral(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!clean || clean.length > 253) {
    return true;
  }

  // Strip IPv6 URL brackets if present
  const unwrapped =
    clean.startsWith("[") && clean.endsWith("]") ? clean.slice(1, -1) : clean;

  const ipVersion = net.isIP(unwrapped);
  if (ipVersion === 4) {
    return isDisallowedIpv4(unwrapped) || true; // Never allow raw IPv4 literals for external HTTPS providers
  }
  if (ipVersion === 6) {
    return isDisallowedIpv6(unwrapped);
  }

  if (
    clean === "localhost" ||
    clean.endsWith(".localhost") ||
    clean.endsWith(".local") ||
    clean.endsWith(".internal") ||
    clean === "metadata" ||
    !clean.includes(".")
  ) {
    return true;
  }

  // Reject single/decimal/hex IPv4 aliases like 2130706433 or 0x7f000001
  if (/^\d+$/.test(clean) || /^0x[0-9a-f]+$/i.test(clean)) {
    return true;
  }

  return false;
}

export function validateProviderEndpointUrl(
  rawUrl: string,
  options: ValidateProviderUrlOptions
): {
  readonly url: string;
  readonly hostname: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new ProviderEndpointConfigError(
      options.provider,
      `${options.provider} service URL configuration is empty.`
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ProviderEndpointConfigError(
      options.provider,
      `${options.provider} service URL configuration is invalid.`
    );
  }

  if (parsed.protocol !== "https:") {
    throw new ProviderEndpointConfigError(
      options.provider,
      `${options.provider} endpoint must use HTTPS.`
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new ProviderEndpointConfigError(
      options.provider,
      `${options.provider} endpoint must not embed URL credentials.`
    );
  }

  // Standard HTTPS port 443 normalizes to "" in WHATWG URL; any remaining non-empty port is non-standard.
  if (parsed.port !== "") {
    throw new ProviderEndpointConfigError(
      options.provider,
      `${options.provider} endpoint uses a non-standard port.`
    );
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    throw new ProviderEndpointConfigError(
      options.provider,
      `${options.provider} endpoint must not include query parameters or fragments.`
    );
  }

  const normalizedHost = parsed.hostname.trim().toLowerCase().replace(/\.$/, "");
  if (isPrivateOrDisallowedHostLiteral(normalizedHost)) {
    throw new ProviderEndpointConfigError(
      options.provider,
      `${options.provider} endpoint host is not permitted.`
    );
  }

  const normalizedAllowlist = options.allowedHosts
    .map((h) => h.trim().toLowerCase().replace(/\.$/, ""))
    .filter((h) => h.length > 0);

  if (!normalizedAllowlist.includes(normalizedHost)) {
    throw new ProviderEndpointConfigError(
      options.provider,
      `${options.provider} endpoint host is not on the verified allowlist.`
    );
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
  if (normalizedPath.includes("..")) {
    throw new ProviderEndpointConfigError(
      options.provider,
      `${options.provider} endpoint path is invalid.`
    );
  }

  if (options.expectedExactPath !== undefined) {
    const expectedClean = options.expectedExactPath.replace(/\/+$/, "") || "/";
    if (normalizedPath !== expectedClean) {
      throw new ProviderEndpointConfigError(
        options.provider,
        `${options.provider} endpoint path does not match expected path.`
      );
    }
  } else if (options.expectedPathPrefix !== undefined) {
    const prefixClean = options.expectedPathPrefix.replace(/\/+$/, "") || "/";
    if (
      prefixClean !== "/" &&
      normalizedPath !== prefixClean &&
      !normalizedPath.startsWith(`${prefixClean}/`)
    ) {
      throw new ProviderEndpointConfigError(
        options.provider,
        `${options.provider} endpoint path prefix is invalid.`
      );
    }
  }

  const finalUrl = `${parsed.origin}${normalizedPath === "/" ? "" : normalizedPath}`;
  return {
    url: finalUrl,
    hostname: normalizedHost,
  };
}

/**
 * Guards against redirects both via `redirect: "error"` and defensive checks
 * on mocked or custom `Response` objects.
 */
export function isRejectedRedirectResponse(response: Response): boolean {
  return (
    response.redirected === true ||
    (response.status >= 300 && response.status < 400)
  );
}
