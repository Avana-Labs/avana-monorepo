// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { expect, it } from "vitest"
import { PROVIDER_RETRY_AFTER_MAX_MS, PROVIDER_WAIT_MAX_MS, providerRetryDelay, queueRetryDelay, retryAfterMsOf } from "../../convex/lib/askAI/queueBackoff"
it("spreads capacity retries and bounds persistent overload", () => {
  expect(queueRetryDelay(0, "a")).toBeGreaterThanOrEqual(2500)
  expect(queueRetryDelay(1, "a")).toBeGreaterThan(queueRetryDelay(0, "a"))
  expect(queueRetryDelay(50, "a")).toBeLessThanOrEqual(30_000)
  expect(queueRetryDelay(0, "a")).not.toBe(queueRetryDelay(0, "b"))
})

it("waits longer for a busy provider each time, up to a minute, however long it stays busy", () => {
  expect(providerRetryDelay(0, "a")).toBeGreaterThanOrEqual(2_500)
  for (let retries = 1; retries < 6; retries += 1) expect(providerRetryDelay(retries, "a")).toBeGreaterThan(providerRetryDelay(retries - 1, "a") * 1.5)
  for (const retries of [6, 50, 5_000]) {
    expect(providerRetryDelay(retries, "a")).toBeGreaterThanOrEqual(PROVIDER_WAIT_MAX_MS)
    expect(providerRetryDelay(retries, "a")).toBeLessThanOrEqual(PROVIDER_WAIT_MAX_MS * 1.2)
  }
  // Turns refused together come back apart.
  const waits = new Set(Array.from({ length: 200 }, (_, index) => providerRetryDelay(3, `turn-${index}`)))
  expect(waits.size).toBeGreaterThan(100)
})

it("never asks a busy provider again sooner than its Retry-After", () => {
  expect(providerRetryDelay(0, "a", 20_000)).toBeGreaterThanOrEqual(20_000)
  expect(providerRetryDelay(0, "a", 20_000)).toBeLessThanOrEqual(24_000)
  // A short one does not shorten our own wait, and an absurd one is not taken at its word.
  expect(providerRetryDelay(4, "a", 100)).toBe(providerRetryDelay(4, "a"))
  expect(providerRetryDelay(0, "a", 7 * 24 * 3_600_000)).toBeLessThanOrEqual(PROVIDER_RETRY_AFTER_MAX_MS * 1.2)
  expect(providerRetryDelay(0, "a", Number.NaN)).toBe(providerRetryDelay(0, "a"))
})

it("reads the wait a refusal asks for from its headers", () => {
  const now = Date.UTC(2026, 0, 1)
  expect(retryAfterMsOf({ responseHeaders: { "retry-after-ms": "750", "retry-after": "9" } }, now)).toBe(750)
  expect(retryAfterMsOf({ responseHeaders: { "Retry-After": "12" } }, now)).toBe(12_000)
  expect(retryAfterMsOf({ responseHeaders: { "retry-after": new Date(now + 30_000).toUTCString() } }, now)).toBe(30_000)
  expect(retryAfterMsOf({ name: "AI_RetryError", lastError: { responseHeaders: { "retry-after": "3" } } }, now)).toBe(3_000)
  expect(retryAfterMsOf({ responseHeaders: { "retry-after": "soon" } }, now)).toBeUndefined()
  expect(retryAfterMsOf(new Error("no headers"), now)).toBeUndefined()
  expect(retryAfterMsOf(undefined, now)).toBeUndefined()
})
