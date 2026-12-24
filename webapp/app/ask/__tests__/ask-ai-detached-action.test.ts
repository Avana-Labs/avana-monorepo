import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const http = vi.hoisted(() => ({ auth: vi.fn(), action: vi.fn() }))
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAuth = http.auth
    action = http.action
  },
}))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => null }))
const siwe = vi.hoisted(() => ({ session: null as object | null, token: null as string | null }))
vi.mock("@/app/lib/siwe/auth-store", () => ({
  getSiweSession: () => siwe.session,
  fetchSiweAccessToken: async () => siwe.token,
}))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useLiveSiweToken: () => null }))
const guest = vi.hoisted(() => ({ token: null as { jwt: string } | null, refreshed: null as string | null }))
vi.mock("@/app/lib/ask-ai/guest-auth-store", () => ({
  getAskAIGuestToken: () => guest.token,
  refreshAskAIGuestToken: async () => guest.refreshed,
  setAskAIGuestToken: () => {},
  useAskAIGuestToken: () => null,
}))

const action = "askAIVoice:transcribe" as never
const load = async () => (await import("../ask-ai-convex-boundary")).askAIDetachedAction

// Josue, 24 Dec 2026: the mic goes on while the person is on another page. There Ask AI's own connection is signed out
// (its provider is gone with the page), so what was said there was never written: the call signs itself in.
describe("Ask AI's calls made from another page", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
    http.action.mockResolvedValue({ text: "hello" })
    siwe.session = siwe.token = null
    guest.token = { jwt: "guest-jwt" }
    guest.refreshed = null
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
  })

  it("signs in as the guest with no Ask AI page mounted", async () => {
    expect(await (await load())(action, {})).toEqual({ text: "hello" })
    expect(http.auth).toHaveBeenCalledWith("guest-jwt")
  })

  it("signs in as the wallet when there is one", async () => {
    siwe.session = {}
    siwe.token = "wallet-jwt"
    await (await load())(action, {})
    expect(http.auth).toHaveBeenCalledWith("wallet-jwt")
  })

  it("mints the guest's session again when it has run out, and makes no call without one", async () => {
    guest.token = null
    guest.refreshed = "fresh-jwt"
    await (await load())(action, {})
    expect(http.auth).toHaveBeenCalledWith("fresh-jwt")
    http.action.mockClear()
    guest.refreshed = null
    expect(await (await load())(action, {})).toBeNull()
    expect(http.action).not.toHaveBeenCalled()
  })
})
