/**
 * Typed environment variable accessors for RailGaadi.
 *
 * Server-only secrets must never use the `NEXT_PUBLIC_` prefix and are
 * guarded against accidental execution in browser bundles.
 */

export interface PublicEnv {
  readonly appUrl: string;
  readonly maptilerKey: string | undefined;
}

export interface ServerEnv {
  readonly nodeEnv: "development" | "production" | "test";
}

function readOptionalEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function assertValidHttpUrl(rawUrl: string, variableName: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL configured for environment variable ${variableName}.`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Environment variable ${variableName} must use http or https protocol.`
    );
  }

  return parsed.toString().replace(/\/$/, "");
}

/**
 * Returns public, client-safe environment configuration.
 */
export function getPublicEnv(): PublicEnv {
  const configuredAppUrl = readOptionalEnv(process.env.NEXT_PUBLIC_APP_URL);
  const maptilerKey = readOptionalEnv(process.env.NEXT_PUBLIC_MAPTILER_KEY);
  return {
    appUrl: configuredAppUrl
      ? assertValidHttpUrl(configuredAppUrl, "NEXT_PUBLIC_APP_URL")
      : "http://localhost:3000",
    maptilerKey,
  };
}

/**
 * Returns server-side runtime configuration.
 * Throws immediately if called from a browser context.
 */
export function getServerEnv(): ServerEnv {
  if (typeof window !== "undefined") {
    throw new Error("Server environment variables cannot be accessed in the browser.");
  }

  const rawNodeEnv = process.env.NODE_ENV;
  // Fail closed when NODE_ENV is unrecognized or missing rather than assuming development.
  const nodeEnv =
    rawNodeEnv === "development" || rawNodeEnv === "test" ? rawNodeEnv : "production";

  return { nodeEnv };
}

/**
 * Reads a required server-only environment variable by name without exposing
 * secret values in error messages.
 */
export function requireServerEnv(name: string): string {
  if (typeof window !== "undefined") {
    throw new Error("Server environment variables cannot be accessed in the browser.");
  }

  if (name.startsWith("NEXT_PUBLIC_")) {
    throw new Error(`Refusing to treat public variable ${name} as a server secret.`);
  }

  const value = readOptionalEnv(process.env[name]);
  if (!value) {
    throw new Error(`Missing required server environment variable: ${name}.`);
  }

  return value;
}
