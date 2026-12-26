import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { BOTID_PROTECTED_ROUTES } from "@/lib/botid-protected-routes"

// Vercel BotID on the guest Ask AI session, wallet sign-in and the faucet: a bot gets a 403, a person goes on.
const checkBotId = vi.fn(async () => ({ isBot: false }))
vi.mock("botid/server", () => ({ checkBotId }))

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, delete: () => undefined }) }))
const rateLimitShared = vi.fn(async () => true)
vi.mock("../request-guards", () => ({
  assertSameOrigin: () => true,
  assertSameOriginRead: () => true,
  clientKey: () => "203.0.113.7",
  rateLimitShared,
}))
vi.mock("@/app/lib/siwe/verify-message", () => ({ checkSiweMessage: vi.fn() }))
vi.mock("@/app/lib/siwe/jwt", () => ({ mintSiweSession: vi.fn(), mintAskGuestJwt: vi.fn(), resolveIssuer: vi.fn() }))
const readActiveSiweSession = vi.fn(async (_cookie: string | undefined): Promise<{ wallet: string } | null> => null)
vi.mock("@/app/lib/siwe/session-store", () => ({
  allowsStorelessSession: vi.fn(),
  consumeSiweNonce: vi.fn(),
  openSiweSession: vi.fn(),
  sessionIdOf: vi.fn(),
  readActiveSiweSession,
}))
vi.mock("@/app/lib/siwe/signature", () => ({ verifySiweSignature: vi.fn() }))
vi.mock("@/app/lib/web3/target-chain", () => ({ APP_CHAIN_IDS: [11155111] }))
vi.mock("@/app/lib/faucet/server", () => ({ faucetFromEnv: () => null }))
vi.spyOn(console, "error").mockImplementation(() => undefined)

const { rejectBots } = await import("../bot-check")
const session = await import("../../ask-ai/session/route")
const verify = await import("../../siwe/verify/route")
const faucet = await import("../../faucet/grant/route")

const post = (path: string, body = "{") =>
  new Request(`https://app.avana.cc${path}`, { method: "POST", body, headers: { "content-type": "application/json" } })

const ROUTES = [
  { path: "/api/ask-ai/session", POST: session.POST, file: "ask-ai/session/route.ts" },
  { path: "/api/siwe/verify", POST: verify.POST, file: "siwe/verify/route.ts" },
  { path: "/api/faucet/grant", POST: faucet.POST, file: "faucet/grant/route.ts" },
] as const

const keys = ["VERCEL", "NODE_ENV", "NEXT_PUBLIC_CONVEX_URL", "CONVEX_RATE_LIMIT_SECRET", "ASK_AI_GUEST_SECRET"] as const
let saved: Record<string, string | undefined> = {}

describe("BotID on the guarded routes", () => {
  beforeEach(() => {
    saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
    process.env.VERCEL = "1"
    vi.clearAllMocks()
    checkBotId.mockResolvedValue({ isBot: false })
  })
  afterEach(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })

  it("guards exactly the routes the browser attaches BotID to (path and method)", () => {
    expect(BOTID_PROTECTED_ROUTES.map((route) => `${route.method} ${route.path}`).sort()).toEqual(
      ROUTES.map((route) => `POST ${route.path}`).sort(),
    )
    for (const route of ROUTES) {
      const source = readFileSync(join(__dirname, "../..", route.file), "utf8")
      // The POST handler asks BotID with its own path, so the list and the server checks cannot drift apart.
      expect(source).toMatch(new RegExp(`rejectBots\\("${route.path}"[,)]`))
    }
  })

  it.each(ROUTES)("$path answers 403 to a bot before doing anything", async (route) => {
    checkBotId.mockResolvedValue({ isBot: true })
    const response = await route.POST(post(route.path))
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: "bot_detected" })
    expect(rateLimitShared).not.toHaveBeenCalled()
  })

  it.each(ROUTES)("$path lets a person through to its own checks", async (route) => {
    const response = await route.POST(post(route.path))
    expect(checkBotId).toHaveBeenCalledTimes(1)
    expect(response.status).not.toBe(403)
  })

  it("never asks BotID off Vercel (next dev, a local build, tests)", async () => {
    delete process.env.VERCEL
    checkBotId.mockResolvedValue({ isBot: true })
    await expect(rejectBots("/api/siwe/verify")).resolves.toBeNull()
    expect(checkBotId).not.toHaveBeenCalled()
  })

  it("lets the request through when BotID cannot be reached", async () => {
    checkBotId.mockRejectedValue(new Error("VERCEL_OIDC_TOKEN is not set"))
    await expect(rejectBots("/api/faucet/grant")).resolves.toBeNull()
  })

  describe("a guest Ask AI session", () => {
    const GUEST = "123e4567-e89b-42d3-a456-426614174000"
    const withCookie = (cookie: string) =>
      new Request("https://app.avana.cc/api/ask-ai/session", { method: "POST", headers: { cookie } })
    beforeEach(() => {
      delete process.env.ASK_AI_GUEST_SECRET
      delete process.env.CONVEX_RATE_LIMIT_SECRET
      readActiveSiweSession.mockResolvedValue(null)
    })

    it("is refused with a retry when BotID cannot answer and it would be a new guest", async () => {
      checkBotId.mockRejectedValue(new Error("BotID is down"))
      const response = await session.POST(post("/api/ask-ai/session"))
      expect(response.status).toBe(503)
      expect(await response.json()).toMatchObject({ code: "bot_check_unavailable", error: "Ask AI is temporarily unavailable. Try again in a moment." })
    })

    it("an existing guest still gets its token when BotID cannot answer: no new day is minted", async () => {
      checkBotId.mockRejectedValue(new Error("BotID is down"))
      const response = await session.POST(withCookie(`avana_ask_guest=${GUEST}`))
      expect(response.status).not.toBe(503)
      expect(response.status).not.toBe(403)
    })

    it("is never minted while a wallet is signed in", async () => {
      readActiveSiweSession.mockResolvedValue({ wallet: "0x00000000000000000000000000000000000000a1" })
      const response = await session.POST(withCookie("avana_siwe=session-token"))
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: "signed_in" })
      expect(readActiveSiweSession).toHaveBeenCalledWith("session-token")
    })

    it("a sign-in cookie that is no longer live leaves the guest session as it was", async () => {
      const response = await session.POST(withCookie("avana_siwe=expired-token"))
      expect(response.status).not.toBe(409)
    })
  })
})
