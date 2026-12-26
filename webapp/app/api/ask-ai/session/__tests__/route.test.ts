import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ASK_AI_GUEST_COOKIE, carryGuestMessagesToWallet, readAskGuestId, readClientIp, recordGuestOrigin } from "../route-utils"

const mutation = vi.fn()
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    mutation = mutation
  },
}))
const signing = vi.hoisted(() => ({ error: null as Error | null }))
vi.mock("@/app/lib/siwe/jwt", () => ({
  mintAskGuestJwt: (id: string) => {
    if (signing.error) throw signing.error
    return `jwt-for-${id}`
  },
  resolveIssuer: (origin: string) => origin,
}))
vi.mock("../../../_lib/bot-check", () => ({ rejectBots: async () => null }))

const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)

describe("Ask AI guest session without a usable signing key", () => {
  it("answers 503 and logs a fixed line, never the parse error that can quote the key", async () => {
    signing.error = new SyntaxError(`Unexpected token 'x', "{"d":"KEY-PART-x"}" is not valid JSON`)
    logged.mockClear()
    try {
      const { POST } = await import("../route")
      const response = await POST(new Request("https://app.avana.cc/api/ask-ai/session", { method: "POST" }))
      expect(response.status).toBe(503)
      const line = logged.mock.calls.find((args) => String(args[0]).includes("guest sessions not configured"))
      expect(line).toEqual(["[ask-ai] guest sessions not configured: cannot sign the guest token"])
      expect(JSON.stringify(logged.mock.calls)).not.toContain("KEY-PART")
    } finally {
      signing.error = null
    }
  })
})

describe("Ask AI durable guest identity", () => {
  it("reuses a valid durable guest cookie", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000"
    expect(readAskGuestId(`theme=dark; ${ASK_AI_GUEST_COOKIE}=${id}; locale=en`, null)).toBe(id)
  })

  it.each([
    null,
    "",
    `${ASK_AI_GUEST_COOKIE}=not-a-uuid`,
    `${ASK_AI_GUEST_COOKIE}=123e4567-e89b-12d3-a456-426614174000`,
  ])("rejects an absent or invalid guest cookie: %s", (cookie) => expect(readAskGuestId(cookie, null)).toBeNull())
})

describe("Ask AI guest sessions: no per-IP limit", () => {
  const keys = ["NODE_ENV", "VERCEL", "NEXT_PUBLIC_CONVEX_URL", "CONVEX_RATE_LIMIT_SECRET"] as const
  let saved: Record<string, string | undefined> = {}
  beforeEach(() => {
    saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
    mutation.mockReset()
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://staging.convex.cloud"
    process.env.CONVEX_RATE_LIMIT_SECRET = "test-secret"
  })
  afterEach(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })

  it("files a new guest under its network for the bot guard", async () => {
    mutation.mockResolvedValue({ ok: true, retryAfterMs: 0 })
    await recordGuestOrigin("203.0.113.7", "ask-guest:abc")
    expect(mutation).toHaveBeenCalledWith(expect.anything(), {
      ip: "203.0.113.7",
      secret: "test-secret",
      guestSubject: "ask-guest:abc",
    })
  })

  it("records nothing without the backend URL or secret, and never throws", async () => {
    delete process.env.CONVEX_RATE_LIMIT_SECRET
    await expect(recordGuestOrigin("203.0.113.7", "ask-guest:abc")).resolves.toBeUndefined()
    expect(mutation).not.toHaveBeenCalled()
    process.env.CONVEX_RATE_LIMIT_SECRET = "test-secret"
    mutation.mockRejectedValue(new Error("Convex down"))
    await expect(recordGuestOrigin("203.0.113.7", "ask-guest:abc")).resolves.toBeUndefined()
  })

  it("gives every new session from one network a guest session, even when recording fails", async () => {
    process.env.NODE_ENV = "production"
    process.env.VERCEL = "1"
    mutation.mockRejectedValue(new Error("Convex down"))
    const { POST } = await import("../route")
    for (let i = 0; i < 1_000; i++) {
      const response = await POST(
        new Request("https://app.avana.cc/api/ask-ai/session", {
          method: "POST",
          headers: { "x-vercel-forwarded-for": "203.0.113.7" },
        }),
      )
      expect(response.status).toBe(200)
    }
  })
})

describe("Ask AI guest device: clearing cookies keeps the day's 50", () => {
  const keys = ["NEXT_PUBLIC_CONVEX_URL", "CONVEX_RATE_LIMIT_SECRET"] as const
  let saved: Record<string, string | undefined> = {}
  beforeEach(() => {
    saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
    mutation.mockReset()
    mutation.mockResolvedValue({ ok: true, retryAfterMs: 0 })
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://staging.convex.cloud"
    process.env.CONVEX_RATE_LIMIT_SECRET = "test-secret"
  })
  afterEach(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })

  it("files a new session with its browser and language, which Convex keeps only as a salted hash", async () => {
    const { POST } = await import("../route")
    const response = await POST(
      new Request("https://app.avana.cc/api/ask-ai/session", {
        method: "POST",
        headers: { "x-vercel-forwarded-for": "203.0.113.7", "user-agent": "Chrome/143", "accept-language": "fr-FR,fr;q=0.9" },
      }),
    )
    expect(response.status).toBe(200)
    expect(mutation).toHaveBeenCalledWith(expect.anything(), {
      ip: "203.0.113.7",
      secret: "test-secret",
      guestSubject: expect.stringMatching(/^ask-guest:/),
      userAgent: "Chrome/143",
      language: "fr-FR,fr;q=0.9",
    })
  })

  it("sends empty strings when the browser sends neither header", async () => {
    const { POST } = await import("../route")
    await POST(new Request("https://app.avana.cc/api/ask-ai/session", { method: "POST", headers: { "x-vercel-forwarded-for": "203.0.113.7" } }))
    expect(mutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userAgent: "", language: "" }))
  })
})

describe("Ask AI client IP", () => {
  it("reads the first client IP from x-forwarded-for", () => {
    const request = new Request("https://example.com", { headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" } })
    expect(readClientIp(request)).toBe("203.0.113.7")
  })

  it("falls back to x-real-ip then a sentinel", () => {
    expect(readClientIp(new Request("https://example.com", { headers: { "x-real-ip": "198.51.100.9" } }))).toBe(
      "198.51.100.9",
    )
    expect(readClientIp(new Request("https://example.com"))).toBe("unknown")
  })
})

describe("a guest's messages at sign-in", () => {
  const keys = ["NEXT_PUBLIC_CONVEX_URL", "CONVEX_RATE_LIMIT_SECRET"] as const
  let saved: Record<string, string | undefined> = {}
  beforeEach(() => {
    saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
    mutation.mockReset()
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://staging.convex.cloud"
    process.env.CONVEX_RATE_LIMIT_SECRET = "test-secret"
  })
  afterEach(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })

  it("count on the wallet's day, sent by the server with its secret", async () => {
    mutation.mockResolvedValue({ carried: 3 })
    await carryGuestMessagesToWallet("123e4567-e89b-42d3-a456-426614174000", "0xabc")
    expect(mutation).toHaveBeenCalledWith(expect.anything(), { secret: "test-secret", guestSubject: "ask-guest:123e4567-e89b-42d3-a456-426614174000", wallet: "0xabc" })
  })

  it("never fail a sign-in when the backend is down", async () => {
    mutation.mockRejectedValue(new Error("Convex down"))
    await expect(carryGuestMessagesToWallet("123e4567-e89b-42d3-a456-426614174000", "0xabc")).resolves.toBeUndefined()
  })
})
