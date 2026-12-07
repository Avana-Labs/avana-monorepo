import { afterEach, describe, expect, it, vi } from "vitest"

const enabled = vi.hoisted(() => ({ value: false }))
vi.mock("@/app/lib/monitoring/sentry-enabled", () => ({ isSentryEnabled: () => enabled.value }))

const DSN = "https://publickey@s123.eu-nbg-2.betterstackdata.com/4567"

function post(dsn: string) {
  return new Request("https://app.example/monitoring", {
    method: "POST",
    body: `${JSON.stringify({ dsn })}\n{"type":"event"}\n{}`,
  })
}

afterEach(() => {
  enabled.value = false
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("/monitoring tunnel route", () => {
  it("is off where error reporting is off", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN)
    const { POST } = await import("../route")
    expect((await POST(post(DSN))).status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("forwards our own DSN's envelopes where reporting is on", async () => {
    enabled.value = true
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN)
    const { POST } = await import("../route")
    expect((await POST(post(DSN))).status).toBe(200)
    expect((await POST(post("https://publickey@elsewhere.example/4567"))).status).toBe(403)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("is skipped by the CSP proxy", async () => {
    const { config } = await import("@/proxy")
    const matcher = new RegExp(`^${config.matcher[0].source}$`)
    expect(matcher.test("/monitoring")).toBe(false)
    expect(matcher.test("/portfolio")).toBe(true)
  })
})
