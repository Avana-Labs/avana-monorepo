import { expect, it } from "vitest"
import { redactSentryEvent } from "../sentry-redaction"

it("keeps useful route diagnostics without sending request details or wallet identifiers", () => {
  const event = redactSentryEvent({
    message: "Request failed",
    request: {
      method: "POST",
      url: "https://name:secret@app.avana.cc/api/siwe/verify?token=sensitive#private",
      headers: { authorization: "sensitive" },
      data: { signature: "sensitive" },
      cookies: { avana_siwe: "sensitive" },
    },
    user: { id: "sensitive" },
    extra: { details: "sensitive" },
    breadcrumbs: [
      { category: "fetch", data: { url: "/api/faucet/grant?wallet=sensitive", method: "GET", status_code: 502, body: "sensitive" } },
      { category: "navigation", data: { from: "/borrow", to: "/dashboard?wallet=sensitive" } },
      { category: "console", message: "sensitive" },
    ],
  })
  expect(event).toMatchObject({
    message: "Request failed",
    request: { method: "POST", url: "https://app.avana.cc/api/siwe/verify" },
    breadcrumbs: [
      { category: "fetch", data: { url: "/api/faucet/grant", method: "GET", status_code: 502 } },
      { category: "navigation", data: { from: "/borrow", to: "/dashboard" } },
    ],
  })
  expect(JSON.stringify(event)).not.toMatch(/sensitive|private|secret/)
})
