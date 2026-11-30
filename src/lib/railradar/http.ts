import net from "node:net";
import { NextResponse, type NextRequest } from "next/server";
import { resolveTrustedProxyPolicy, type TrustedProxyMode } from "../policy";
import { RailRadarServiceError } from "./client";
import type { TrainSearchErrorResponse } from "./types";

export interface HeaderLookup {
  get(name: string): string | null | undefined;
}

export interface ClientKeyExtractionOptions {
  readonly trustedProxyMode?: TrustedProxyMode;
  readonly malformedPolicy?: boolean;
  readonly isSsr?: boolean;
}

const UNTRUSTED_DIRECT_CLIENT_KEY = "untrusted:direct";
const UNTRUSTED_CONFLICTING_KEY = "untrusted:conflicting-headers";
const UNTRUSTED_MALFORMED_KEY = "untrusted:malformed-ip";

function normalizeCandidateIp(rawToken: string): string | null {
  let token = rawToken.trim();
  if (!token || token.length > 100) {
    return null;
  }

  // Handle RFC 7239 Forwarded quoted values and optional [ipv6]:port or ipv4:port
  if (token.startsWith("\"") && token.endsWith("\"") && token.length >= 2) {
    token = token.slice(1, -1).trim();
  }

  if (token.startsWith("[")) {
    const closeIdx = token.indexOf("]");
    if (closeIdx === -1) {
      return null;
    }
    const inner = token.slice(1, closeIdx);
    const trailing = token.slice(closeIdx + 1);
    if (trailing !== "" && !/^:\d{1,5}$/.test(trailing)) {
      return null;
    }
    token = inner;
  } else {
    const ipv4WithPortMatch = token.match(/^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/);
    if (ipv4WithPortMatch) {
      token = ipv4WithPortMatch[1]!;
    }
  }

  if (!net.isIP(token)) {
    return null;
  }

  return token.toLowerCase();
}

function parseForwardedHeaderIps(headerValue: string): {
  readonly ips: readonly string[];
  readonly malformed: boolean;
} {
  const entries = headerValue.split(",");
  const ips: string[] = [];

  for (const entry of entries) {
    const directives = entry.split(";");
    let foundFor = false;
    for (const directive of directives) {
      const trimmed = directive.trim();
      const lower = trimmed.toLowerCase();
      if (lower.startsWith("for=")) {
        foundFor = true;
        const rawVal = trimmed.slice(4).trim();
        const normalized = normalizeCandidateIp(rawVal);
        if (!normalized) {
          return { ips: [], malformed: true };
        }
        ips.push(normalized);
      }
    }
    if (!foundFor) {
      return { ips: [], malformed: true };
    }
  }

  return { ips, malformed: false };
}

function parseXForwardedForIps(headerValue: string): {
  readonly ips: readonly string[];
  readonly malformed: boolean;
} {
  const parts = headerValue.split(",");
  if (parts.length === 0) {
    return { ips: [], malformed: true };
  }
  const ips: string[] = [];
  for (const part of parts) {
    const normalized = normalizeCandidateIp(part);
    if (!normalized) {
      return { ips: [], malformed: true };
    }
    ips.push(normalized);
  }
  return { ips, malformed: false };
}

/**
 * Extracts a conservative client identity key from request headers under an explicit
 * deployment-aware reverse-proxy trust policy.
 *
 * Security rules:
 * - When `TRUSTED_PROXY_MODE` is `"none"` (default), missing, or unrecognized, ALL
 *   forwarding headers (`X-Forwarded-For`, `X-Real-IP`, `Forwarded`, etc.) are ignored
 *   and requests map to a single bounded conservative key (`untrusted:direct`).
 * - Even when a known platform proxy mode (`vercel`, `cloudflare`, `reverse-proxy`) is
 *   configured, malformed IPs or conflicting forwarding headers fail closed cleanly to
 *   conservative shared buckets rather than trusting spoofed client headers.
 * - Never invents an IP address and never returns an unlimited/exempt key.
 */
export function extractClientKeyFromHeaders(
  headers: HeaderLookup,
  options: ClientKeyExtractionOptions = {}
): string {
  let proxyMode = options.trustedProxyMode;
  let malformedPolicy = Boolean(options.malformedPolicy);

  if (proxyMode === undefined) {
    const resolved = resolveTrustedProxyPolicy();
    proxyMode = resolved.mode;
    malformedPolicy = malformedPolicy || resolved.malformed;
  }

  if (proxyMode === "none" || malformedPolicy) {
    return options.isSsr ? "untrusted:ssr-direct" : UNTRUSTED_DIRECT_CLIENT_KEY;
  }

  const candidateIps: string[] = [];

  const rawXff = headers.get("x-forwarded-for");
  if (rawXff && rawXff.trim() !== "") {
    const parsedXff = parseXForwardedForIps(rawXff);
    if (parsedXff.malformed || parsedXff.ips.length === 0) {
      return UNTRUSTED_MALFORMED_KEY;
    }
    const uniqueXff = new Set(parsedXff.ips);
    if (uniqueXff.size > 1) {
      return UNTRUSTED_CONFLICTING_KEY;
    }
    candidateIps.push(parsedXff.ips[0]!);
  }

  const rawRealIp = headers.get("x-real-ip");
  if (rawRealIp && rawRealIp.trim() !== "") {
    const normalized = normalizeCandidateIp(rawRealIp);
    if (!normalized) {
      return UNTRUSTED_MALFORMED_KEY;
    }
    candidateIps.push(normalized);
  }

  const rawForwarded = headers.get("forwarded");
  if (rawForwarded && rawForwarded.trim() !== "") {
    const parsedFwd = parseForwardedHeaderIps(rawForwarded);
    if (parsedFwd.malformed || parsedFwd.ips.length === 0) {
      return UNTRUSTED_MALFORMED_KEY;
    }
    const uniqueFwd = new Set(parsedFwd.ips);
    if (uniqueFwd.size > 1) {
      return UNTRUSTED_CONFLICTING_KEY;
    }
    candidateIps.push(parsedFwd.ips[0]!);
  }

  if (proxyMode === "cloudflare") {
    const rawCf = headers.get("cf-connecting-ip");
    if (rawCf && rawCf.trim() !== "") {
      const normalized = normalizeCandidateIp(rawCf);
      if (!normalized) {
        return UNTRUSTED_MALFORMED_KEY;
      }
      candidateIps.push(normalized);
    }
  }

  if (proxyMode === "vercel") {
    const rawVercel = headers.get("x-vercel-forwarded-for");
    if (rawVercel && rawVercel.trim() !== "") {
      const parsedVercel = parseXForwardedForIps(rawVercel);
      if (parsedVercel.malformed || parsedVercel.ips.length === 0) {
        return UNTRUSTED_MALFORMED_KEY;
      }
      const uniqueVercel = new Set(parsedVercel.ips);
      if (uniqueVercel.size > 1) {
        return UNTRUSTED_CONFLICTING_KEY;
      }
      candidateIps.push(parsedVercel.ips[0]!);
    }
  }

  if (candidateIps.length === 0) {
    return options.isSsr ? "untrusted:ssr-direct" : UNTRUSTED_DIRECT_CLIENT_KEY;
  }

  const uniqueAll = new Set(candidateIps);
  if (uniqueAll.size > 1) {
    return UNTRUSTED_CONFLICTING_KEY;
  }

  return `trusted:${candidateIps[0]!}`;
}

export function extractClientKey(
  request: NextRequest,
  options: ClientKeyExtractionOptions = {}
): string {
  return extractClientKeyFromHeaders(request.headers, options);
}

export function createNoStoreHeaders(extra?: Record<string, string>): HeadersInit {
  return {
    "Cache-Control": "private, no-store",
    ...extra,
  };
}

export function buildRailRadarErrorResponse(
  error: unknown,
  fallbackMessage: string
): NextResponse {
  if (error instanceof RailRadarServiceError) {
    const body: TrainSearchErrorResponse = {
      error: {
        code: error.code,
        message: error.message,
        ...(error.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: error.retryAfterSeconds }
          : {}),
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    };

    const extraHeaders =
      error.retryAfterSeconds !== undefined
        ? { "Retry-After": String(error.retryAfterSeconds) }
        : undefined;

    return NextResponse.json(body, {
      status: error.httpStatus,
      headers: createNoStoreHeaders(extraHeaders),
    });
  }

  const fallbackBody: TrainSearchErrorResponse = {
    error: {
      code: "UPSTREAM_ERROR",
      message: fallbackMessage,
    },
  };

  return NextResponse.json(fallbackBody, {
    status: 502,
    headers: createNoStoreHeaders(),
  });
}
