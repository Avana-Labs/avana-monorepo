import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const WALLET = "0x1111111111111111111111111111111111111111"
const state = vi.hoisted(() => ({
  session: undefined as { wallet: string; exp: number; jti?: string } | undefined,
  active: true as boolean | "throws",
  storeless: false,
}))

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "avana_siwe" ? { value: "cookie" } : undefined) }),
}))
vi.mock("@/app/lib/siwe/jwt", () => ({
  verifySiweSessionJwt: () => state.session ?? null,
  mintConvexJwt: (wallet: string, _issuer: string, sid?: string) => `${wallet}:${sid ?? "no-sid"}`,
  mintDevConvexJwt: (wallet: string) => `${wallet}:dev`,
  resolveIssuer: (origin: string) => origin,
}))
vi.mock("@/app/lib/siwe/session-store", () => ({
  allowsStorelessSession: () => state.storeless,
  sessionIdOf: (jti: string) => `sid-${jti}`,
  sessionIsActive: async () => {
    if (state.active === "throws") throw new Error("store down")
    return state.active
  },
}))
vi.mock("../../../_lib/request-guards", () => ({ assertSameOrigin: () => true }))

const post = async () => {
  const { POST } = await import("../route")
  return POST(new Request("https://app.avana.cc/api/siwe/token", { method: "POST" }))
}

describe("SIWE token route", () => {
  const previous = process.env.NODE_ENV
  beforeEach(() => {
    state.session = { wallet: WALLET, exp: 0, jti: "j" }
    state.active = true
    state.storeless = false
  })
  afterEach(() => {
    ;(process.env as Record<string, string | undefined>).NODE_ENV = previous
  })
  const setEnv = (env: string) => {
    ;(process.env as Record<string, string | undefined>).NODE_ENV = env
  }

  it("mints a Convex token bound to an open session", async () => {
    setEnv("production")
    const res = await post()
    expect(res.status).toBe(200)
    expect((await res.json()).token).toBe(`${WALLET}:sid-j`)
  })

  it("refuses a revoked session in production", async () => {
    setEnv("production")
    state.active = false
    const res = await post()
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe("session ended")
  })

  it("answers 503 when the session store is unreachable", async () => {
    setEnv("production")
    state.active = "throws"
    const res = await post()
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe("session store unavailable")
  })

  it("refuses a session cookie without a JWT ID in production, since logout could not revoke it", async () => {
    setEnv("production")
    state.session = { wallet: WALLET, exp: 0 }
    const res = await post()
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe("session ended")
  })

  it("lets a session without a JWT ID or session store through in development, without a sid", async () => {
    setEnv("development")
    state.storeless = true
    state.session = { wallet: WALLET, exp: 0 }
    expect((await (await post()).json()).token).toBe(`${WALLET}:dev`)
  })

  it("does not issue a storeless token for a revoked session when the store is configured", async () => {
    setEnv("development")
    state.session = { wallet: WALLET, exp: 0, jti: "j" }
    state.active = false
    expect((await post()).status).toBe(401)
  })

  it("refuses a missing or invalid session cookie", async () => {
    setEnv("production")
    state.session = undefined
    const res = await post()
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe("session expired")
  })
})
