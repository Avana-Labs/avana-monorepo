import { beforeEach, describe, expect, it, vi } from "vitest"

const WALLET = "0x00000000000000000000000000000000000000a1"
const GUEST = "123e4567-e89b-42d3-a456-426614174000"

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "nonce-1" }), delete: vi.fn(), set: vi.fn() }) }))
vi.mock("../../../_lib/bot-check", () => ({ rejectBots: async () => null }))
vi.mock("../../../_lib/request-guards", () => ({ assertSameOrigin: () => true }))
vi.mock("@/app/lib/siwe/verify-message", () => ({ checkSiweMessage: () => ({ ok: true, address: WALLET, chainId: 11155111 }) }))
vi.mock("@/app/lib/siwe/signature", () => ({ verifySiweSignature: async () => true }))
vi.mock("@/app/lib/siwe/jwt", () => ({ mintSiweSession: () => ({ token: "session", jti: "jti" }), resolveIssuer: (origin: string) => origin }))
vi.mock("@/app/lib/siwe/session-store", () => ({
  allowsStorelessSession: () => true,
  consumeSiweNonce: async () => true,
  openSiweSession: async () => true,
  sessionIdOf: (jti: string) => jti,
}))
vi.mock("@/app/lib/web3/target-chain", () => ({ APP_CHAIN_IDS: [11155111] }))
const carryGuestMessagesToWallet = vi.fn(async () => undefined)
vi.mock("../../../ask-ai/session/route-utils", async (actual) => ({
  ...(await actual<typeof import("../../../ask-ai/session/route-utils")>()),
  carryGuestMessagesToWallet,
}))

const { POST } = await import("../route")

const signIn = (cookie?: string) =>
  POST(
    new Request("https://app.avana.cc/api/siwe/verify", {
      method: "POST",
      headers: { host: "app.avana.cc", "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ message: "signed", signature: "0x01" }),
    }),
  )

describe("signing in with a guest's messages today", () => {
  beforeEach(() => {
    carryGuestMessagesToWallet.mockClear()
    delete process.env.ASK_AI_GUEST_SECRET
    delete process.env.CONVEX_RATE_LIMIT_SECRET
  })

  it("counts them on the wallet's day on the server, whatever the page does next", async () => {
    const response = await signIn(`avana_ask_guest=${GUEST}`)
    expect(response.status).toBe(200)
    expect(carryGuestMessagesToWallet).toHaveBeenCalledWith(GUEST, WALLET)
  })

  it("a browser that never asked as a guest has nothing to carry", async () => {
    expect((await signIn()).status).toBe(200)
    expect(carryGuestMessagesToWallet).not.toHaveBeenCalled()
  })
})
