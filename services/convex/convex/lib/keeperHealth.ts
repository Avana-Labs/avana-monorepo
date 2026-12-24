// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The keeper's health report (`POST /keeper/v1/health`, http.ts). The keeper signs each request with the shared secret
// `KEEPER_HEALTH_SECRET`: `x-avana-signature` is the hex HMAC-SHA256 of `<timestamp>.<raw body>`, where the timestamp
// is the `x-avana-timestamp` header in Unix seconds, so a captured request cannot be replayed with another time. A
// request more than 5 minutes from Convex's clock is refused. The body is
// `{ chainId, block, accounts: [{ spoke, proxy, healthFactorWad }] }`, every number of the accounts a decimal string. A
// report longer than one post comes in pages, each with the `range` of accounts it covers.

export const SIGNATURE_HEADER = "x-avana-signature";
export const TIMESTAMP_HEADER = "x-avana-timestamp";
/** How far a request's timestamp may be from the server's clock. */
export const MAX_SKEW_MS = 5 * 60 * 1000;
/** Largest body accepted, in bytes. */
export const MAX_BODY_BYTES = 512 * 1024;

const enc = new TextEncoder();

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compares two secrets in a time that does not depend on where they differ. */
export function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Checks the request's timestamp and signature over `<timestamp>.<body>`; returns the reason when refused. */
export async function verifyHealthRequest(
  secret: string,
  headers: { signature: string | null; timestamp: string | null },
  body: string,
  nowMs = Date.now(),
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!headers.signature || !headers.timestamp) return { ok: false, reason: "missing signature" };
  if (!/^\d{1,12}$/.test(headers.timestamp)) return { ok: false, reason: "bad timestamp" };
  if (Math.abs(nowMs - Number(headers.timestamp) * 1000) > MAX_SKEW_MS) return { ok: false, reason: "stale timestamp" };
  const expected = await hmacHex(secret, `${headers.timestamp}.${body}`);
  return sameText(expected, headers.signature.trim().toLowerCase()) ? { ok: true } : { ok: false, reason: "bad signature" };
}

/** An account's place in a report's order. */
export const healthAccountKey = (a: { spoke: string; proxy: string }): string => `${a.spoke}:${a.proxy}`;

/** The accounts a page speaks for: those after `after`, up to and with `through` (`healthAccountKey`); open where absent. */
export interface HealthRange {
  readonly after?: string;
  readonly through?: string;
}

export interface HealthReport {
  readonly chainId: number;
  readonly block: string;
  readonly accounts: { spoke: string; proxy: string; healthFactorWad: string }[];
  readonly range?: HealthRange;
}

const ACCOUNT_KEY = /^0x[0-9a-f]{40}:0x[0-9a-f]{40}$/;

/** The page's range, undefined for a whole report, or null when it is malformed or does not hold the page's accounts. */
function parseRange(raw: unknown, accounts: HealthReport["accounts"]): HealthRange | undefined | null {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object") return null;
  const { after, through } = raw as { after?: unknown; through?: unknown };
  for (const end of [after, through]) if (end !== undefined && (typeof end !== "string" || !ACCOUNT_KEY.test(end))) return null;
  const range = { ...(after ? { after: after as string } : {}), ...(through ? { through: through as string } : {}) };
  if (range.after && range.through && range.after >= range.through) return null;
  const outside = accounts.map(healthAccountKey).some((key) => (range.after !== undefined && key <= range.after) || (range.through !== undefined && key > range.through));
  return outside ? null : range;
}

/** The report in the body, or null when it is not one. */
export function parseHealthReport(body: string): HealthReport | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  const r = raw as { chainId?: unknown; block?: unknown; accounts?: unknown; range?: unknown };
  if (!r || typeof r !== "object" || !Number.isSafeInteger(r.chainId) || (r.chainId as number) <= 0) return null;
  const block = typeof r.block === "number" && Number.isSafeInteger(r.block) ? String(r.block) : r.block;
  if (typeof block !== "string" || !/^\d{1,20}$/.test(block) || !Array.isArray(r.accounts)) return null;
  const accounts: HealthReport["accounts"] = [];
  for (const a of r.accounts as unknown[]) {
    const x = a as { spoke?: unknown; proxy?: unknown; healthFactorWad?: unknown };
    if (!x || typeof x.spoke !== "string" || typeof x.proxy !== "string" || typeof x.healthFactorWad !== "string") return null;
    if (!/^0x[0-9a-fA-F]{40}$/.test(x.spoke) || !/^0x[0-9a-fA-F]{40}$/.test(x.proxy) || !/^\d{1,78}$/.test(x.healthFactorWad)) return null;
    accounts.push({ spoke: x.spoke.toLowerCase(), proxy: x.proxy.toLowerCase(), healthFactorWad: x.healthFactorWad });
  }
  const range = parseRange(r.range, accounts);
  if (range === null) return null;
  return { chainId: r.chainId as number, block, accounts, ...(range ? { range } : {}) };
}
