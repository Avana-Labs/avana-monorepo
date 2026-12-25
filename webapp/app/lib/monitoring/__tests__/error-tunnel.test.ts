import { afterEach, describe, expect, it, vi } from "vitest"
import { MAX_ENVELOPE_BYTES, forwardEnvelope } from "../error-tunnel"

const DSN = "https://publickey@s123.eu-nbg-2.betterstackdata.com/4567"

function envelope(dsn: unknown, rest = '{"type":"event"}\n{"message":"boom"}') {
  return `${JSON.stringify({ event_id: "abc", dsn })}\n${rest}`
}

function post(body: BodyInit, headers: Record<string, string> = {}) {
  return new Request("https://app.example/monitoring", { method: "POST", body, headers })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("error tunnel", () => {
  it("refuses an envelope naming another host or project", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    for (const other of [
      "https://publickey@evil.example/4567",
      "https://publickey@s123.eu-nbg-2.betterstackdata.com/9999",
    ]) {
      expect((await forwardEnvelope(post(envelope(other)), DSN)).status).toBe(403)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("caps the body size, declared or streamed", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const big = envelope(DSN, "x".repeat(MAX_ENVELOPE_BYTES))
    expect((await forwardEnvelope(post(big), DSN)).status).toBe(413)
    const declared = post("{}", { "content-length": String(MAX_ENVELOPE_BYTES + 1) })
    expect((await forwardEnvelope(declared, DSN)).status).toBe(413)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
