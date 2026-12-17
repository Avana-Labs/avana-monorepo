import { afterEach, describe, expect, it, vi } from "vitest"
import { MAX_ENVELOPE_BYTES, forwardEnvelope, ingestFor } from "../error-tunnel"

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
  it("forwards an envelope for our DSN to its host's envelope endpoint", async () => {
    const fetchMock = vi.fn(
      async () => new Response(null, { status: 200, headers: { "retry-after": "7", "x-other": "1" } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const body = envelope(DSN)
    const response = await forwardEnvelope(post(body), DSN)
    expect(response.status).toBe(200)
    expect(response.headers.get("retry-after")).toBe("7")
    expect(response.headers.get("x-other")).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://s123.eu-nbg-2.betterstackdata.com/api/4567/envelope/")
    expect(new TextDecoder().decode(init.body as Uint8Array)).toBe(body)
    // Better Stack refuses (401) an envelope without the DSN's key in the auth header.
    expect((init.headers as Record<string, string>)["x-sentry-auth"]).toContain("sentry_key=publickey")
  })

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

  it("rejects bodies that are not envelopes", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    for (const body of ["", "not json\n{}", envelope(42), envelope("not a url"), '{"event_id":"abc"}\n{}']) {
      expect((await forwardEnvelope(post(body), DSN)).status).toBe(400)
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

  it("is off without a usable https DSN, and reports an unreachable ingest as 502", async () => {
    expect((await forwardEnvelope(post(envelope(DSN)), undefined)).status).toBe(404)
    expect(ingestFor("http://publickey@s123.example/4567")).toBeNull()
    expect(ingestFor("https://s123.example/4567")).toBeNull()
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("down")
      }),
    )
    expect((await forwardEnvelope(post(envelope(DSN)), DSN)).status).toBe(502)
  })
})
