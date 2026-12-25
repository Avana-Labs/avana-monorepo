// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** Bounded deterministic jitter keeps subjects from retrying on the same tick. */
export function queueRetryDelay(attempt: number, key: string): number {
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  const base = Math.min(25_000, 2_500 * 2 ** Math.min(Math.max(0, attempt), 4))
  return Math.round(base * (1 + (hash % 201) / 1000))
}

/** The longest wait between two tries of a provider that stays busy. */
export const PROVIDER_WAIT_MAX_MS = 60_000
/** The longest wait a provider's own Retry-After is taken at its word for. */
export const PROVIDER_RETRY_AFTER_MAX_MS = 10 * 60_000

/**
 * How long a turn waits before the busy provider is asked again: doubling from 2.5 s to a minute, never sooner than
 * the provider's own Retry-After, and spread by up to a fifth per turn so the refused ones do not come back together.
 */
export function providerRetryDelay(retries: number, key: string, retryAfterMs?: number): number {
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  const doubled = Math.min(PROVIDER_WAIT_MAX_MS, 2_500 * 2 ** Math.min(Math.max(0, retries), 5))
  const asked = retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? Math.min(retryAfterMs, PROVIDER_RETRY_AFTER_MAX_MS) : 0
  // The spread differs from try to try as well, so two turns refused together drift apart.
  const spread = ((hash + retries * 7_919) % 201) / 1000
  return Math.round(Math.max(doubled, asked) * (1 + spread))
}

/**
 * The wait a refusal itself asks for, from its headers: `retry-after-ms`, or `retry-after` in seconds or as a date.
 * Undefined when it names none.
 */
export function retryAfterMsOf(error: unknown, now = Date.now(), depth = 0): number | undefined {
  if (!error || typeof error !== "object" || depth > 4) return undefined
  const { responseHeaders, lastError, cause } = error as { responseHeaders?: unknown; lastError?: unknown; cause?: unknown }
  if (responseHeaders && typeof responseHeaders === "object") {
    const headers = Object.fromEntries(Object.entries(responseHeaders as Record<string, unknown>).map(([name, value]) => [name.toLowerCase(), String(value)]))
    const ms = Number(headers["retry-after-ms"])
    if (headers["retry-after-ms"] !== undefined && Number.isFinite(ms) && ms >= 0) return ms
    const after = headers["retry-after"]
    if (after !== undefined && after.trim() !== "") {
      const seconds = Number(after)
      if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000
      const date = Date.parse(after)
      if (Number.isFinite(date)) return Math.max(0, date - now)
    }
  }
  return retryAfterMsOf(lastError, now, depth + 1) ?? retryAfterMsOf(cause, now, depth + 1)
}
