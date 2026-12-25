// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Which refusals of the model's provider are worth waiting for, in every shape they arrive in.
import { expect, test } from "vitest"
import { isProviderBusy } from "../../convex/lib/askAI/providerBusy"

const refused = (statusCode: number, code: string) => ({ name: "AI_APICallError", statusCode, isRetryable: true, responseBody: JSON.stringify({ error: { message: "no", type: code, code } }) })

test.each([
  ["a rate limit", refused(429, "rate_limit_exceeded")],
  ["traffic that rose too fast", refused(429, "slow_down")],
  ["an overloaded server", refused(503, "server_is_overloaded")],
  ["the SDK's own error after its tries", { name: "AI_RetryError", lastError: refused(500, "server_error"), errors: [] }],
  ["a connection that never answered", { name: "AI_APICallError", isRetryable: true }],
  ["an error event in the stream", { type: "error", error: { type: "server_error", code: "rate_limit_exceeded" } }],
  ["a failed response", { type: "response.failed", response: { error: { code: "server_error", message: "no" } } }],
])("waits for %s", (_name, error) => expect(isProviderBusy(error)).toBe(true))

test.each([
  ["a spent account", refused(429, "insufficient_quota")],
  ["a project's spend limit", { name: "AI_RetryError", lastError: refused(429, "project_spend_limit_exceeded") }],
  ["a bad request", refused(400, "invalid_request_error")],
  ["a wrong key", refused(401, "invalid_api_key")],
  ["our own error", new Error("Ask AI did not persist an assistant response")],
  ["nothing", undefined],
])("does not wait for %s", (_name, error) => expect(isProviderBusy(error)).toBe(false))
