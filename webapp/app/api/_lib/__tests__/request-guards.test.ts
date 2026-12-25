import { describe, expect, it, vi } from "vitest"
import { assertSameOrigin, assertSameOriginRead, clientNetwork, rateLimitShared } from "../request-guards"

function req(headers: Record<string, string>) {
  return new Request("https://avana.cc/api/siwe/verify", { method: "POST", headers })
}

function getReq(headers: Record<string, string>) {
  return new Request("https://avana.cc/api/fx-rates", { method: "GET", headers })
}

describe("assertSameOrigin — fail closed (P3-6)", () => {
  it("allows a matching origin/host", () => {
    expect(assertSameOrigin(req({ origin: "https://avana.cc", host: "avana.cc" }))).toBe(true)
  })

  it("rejects a cross-origin request", () => {
    expect(assertSameOrigin(req({ origin: "https://evil.example", host: "avana.cc" }))).toBe(false)
  })

  it("fails closed when the Origin header is absent", () => {
    expect(assertSameOrigin(req({ host: "avana.cc" }))).toBe(false)
  })

  it("fails closed when the Host header is absent", () => {
    // Request() may synthesize a Host, so exercise the guard directly with a bare headers bag.
    const bare = {
      headers: { get: (name: string) => (name === "origin" ? "https://avana.cc" : null) },
    } as unknown as Request
    expect(assertSameOrigin(bare)).toBe(false)
  })

  it("fails closed on a malformed Origin", () => {
    expect(assertSameOrigin(req({ origin: "not-a-url", host: "avana.cc" }))).toBe(false)
  })
})

describe("assertSameOriginRead — GET-tuned (fx-rates)", () => {
  it("allows a same-origin GET with no Origin header (the browser's real behavior)", () => {
    // This is exactly the request the app makes: same-origin GET → no Origin,
    // Sec-Fetch-Site: same-origin. assertSameOrigin would (wrongly) 403 this.
    expect(assertSameOriginRead(getReq({ host: "avana.cc", "sec-fetch-site": "same-origin" }))).toBe(true)
  })

  it("allows same-site and direct-navigation (none) fetches", () => {
    expect(assertSameOriginRead(getReq({ "sec-fetch-site": "same-site" }))).toBe(true)
    expect(assertSameOriginRead(getReq({ "sec-fetch-site": "none" }))).toBe(true)
  })

  it("blocks a cross-site fetch via Sec-Fetch-Site", () => {
    expect(assertSameOriginRead(getReq({ host: "avana.cc", "sec-fetch-site": "cross-site" }))).toBe(false)
  })

  it("falls back to Origin/Host comparison when Sec-Fetch-Site is absent", () => {
    expect(assertSameOriginRead(getReq({ origin: "https://avana.cc", host: "avana.cc" }))).toBe(true)
    expect(assertSameOriginRead(getReq({ origin: "https://evil.example", host: "avana.cc" }))).toBe(false)
  })

  it("allows when there is no cross-origin signal at all (server-side fetch)", () => {
    const bare = {
      headers: { get: () => null },
    } as unknown as Request
    expect(assertSameOriginRead(bare)).toBe(true)
  })
})

describe("shared rate-limit production boundary", () => {
  it("falls back to the in-memory limiter in production when the shared store URL is missing", async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", undefined)
    vi.stubEnv("CONVEX_URL", undefined)
    try {
      await expect(rateLimitShared("siwe-nonce:no-store", 30, 60_000)).resolves.toBe(true)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("falls back to the in-memory limiter when Convex is configured without the shared secret", async () => {
    const previousNodeEnv = process.env.NODE_ENV
    const previousUrl = process.env.NEXT_PUBLIC_CONVEX_URL
    const previousSecret = process.env.CONVEX_RATE_LIMIT_SECRET
    process.env.NODE_ENV = "production"
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://staging.convex.cloud"
    delete process.env.CONVEX_RATE_LIMIT_SECRET
    await expect(rateLimitShared("siwe-nonce:test", 30, 60_000)).resolves.toBe(true)
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousNodeEnv
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL
    else process.env.NEXT_PUBLIC_CONVEX_URL = previousUrl
    if (previousSecret === undefined) delete process.env.CONVEX_RATE_LIMIT_SECRET
    else process.env.CONVEX_RATE_LIMIT_SECRET = previousSecret
  })
})

describe("clientNetwork", () => {
  const from = (ip?: string) => clientNetwork(getReq(ip ? { "x-forwarded-for": ip } : {}))
  it("is the address itself on IPv4, however it is written", () => {
    expect(from("203.0.113.7")).toBe("203.0.113.7")
    expect(from("::ffff:203.0.113.7")).toBe("203.0.113.7")
  })
  it("is one home's range on IPv6, whichever of its addresses asks", () => {
    const home = "2001:db8:1:2"
    for (const ip of ["2001:db8:1:2:3:4:5:6", "2001:0DB8:0001:0002::9", "2001:db8:1:2::"]) expect(from(ip)).toBe(home)
    expect(from("2001:db8:1:3::1")).not.toBe(home)
    expect(from("2001:db8::1")).toBe("2001:db8:0:0")
  })
  it("is nothing when the address is not known: such callers never share one limit", () => {
    expect(from()).toBeUndefined()
  })
})
