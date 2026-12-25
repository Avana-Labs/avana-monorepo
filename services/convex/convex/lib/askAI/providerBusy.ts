// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

/** Refusals that waiting does not change: the account's credit or spend limit (OpenAI's error-code guide). */
const NOT_A_WAIT = /billing|credit_balance|insufficient_quota|spend_limit|usage_limit|invalid_api_key/
const BUSY_CODE = /rate_limit|slow_down|overloaded|server_error|service_unavailable|too_many_requests/

type ErrorLike = {
  name?: unknown
  lastError?: unknown
  cause?: unknown
  error?: unknown
  statusCode?: unknown
  isRetryable?: unknown
  responseBody?: unknown
  code?: unknown
  type?: unknown
  response?: { error?: unknown }
}

/**
 * Whether the model's provider turned the request away for being busy (429, 5xx, or the same said inside the stream),
 * so the same request is worth sending later. A spent account or a bad key answers 429 or 401 too, and never is.
 */
export function isProviderBusy(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth > 4) return false
  const { name, lastError, cause, error: inner, statusCode, isRetryable, responseBody, code, type, response } = error as ErrorLike
  // Said by the SDK around the provider's own error, after its tries.
  if (lastError) return isProviderBusy(lastError, depth + 1)
  const codes = [code, type].filter((value): value is string => typeof value === "string").join(" ")
  const said = `${codes} ${typeof responseBody === "string" ? responseBody.slice(0, 2_000) : ""}`
  if (NOT_A_WAIT.test(said)) return false
  if (typeof statusCode === "number") return statusCode === 429 || statusCode === 408 || statusCode >= 500
  // No status: the connection never got an answer.
  if (name === "AI_APICallError") return isRetryable === true
  if (isProviderBusy(inner, depth + 1) || isProviderBusy(response?.error, depth + 1)) return true
  return BUSY_CODE.test(codes) || (cause !== undefined && isProviderBusy(cause, depth + 1))
}
