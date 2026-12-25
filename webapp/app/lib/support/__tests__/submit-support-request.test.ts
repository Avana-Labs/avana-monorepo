import { getFunctionName } from "convex/server"
import { ConvexError } from "convex/values"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fetchSiweAccessToken, getSiweSession } from "@/app/lib/siwe/auth-store"
import { SupportUnavailableError, submitSupportRequest, supportErrorCode } from "../submit-support-request"

// Every Convex HTTP call the submitter makes, with the token it carried; `results` scripts the backend's answers.
const backend = vi.hoisted(() => ({
  calls: [] as Array<{ url: string; auth: string | null; fn: unknown; args: Record<string, unknown> }>,
  results: [] as Array<() => unknown>,
}))

vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    private auth: string | null = null
    constructor(private readonly url: string) {}
    setAuth(token: string) {
      this.auth = token
    }
    clearAuth() {
      this.auth = null
    }
    async mutation(fn: unknown, args: Record<string, unknown>) {
      backend.calls.push({ url: this.url, auth: this.auth, fn, args })
      const next = backend.results.shift()
      return next ? next() : { id: "request-1" }
    }
  },
}))

vi.mock("@/app/lib/siwe/auth-store", () => ({
  getSiweSession: vi.fn(() => null),
  fetchSiweAccessToken: vi.fn(async () => null),
}))

const CONVEX_URL = "https://quiet-otter-123.convex.cloud"
const WALLET = "0x00000000000000000000000000000000000000a1"
const PAYLOAD = {
  category: "core-concepts",
  categoryLabel: "Core Concepts",
  topic: "what-is-avana",
  topicLabel: "What is Avana?",
  message: "Please add support for the WETH/USDC pool on Uniswap V3 (Ethereum).",
}

function signIn(token: string | null) {
  vi.mocked(getSiweSession).mockReturnValue({ wallet: WALLET })
  vi.mocked(fetchSiweAccessToken).mockResolvedValue(token)
}

// /api/support, which carries requests without a wallet; 503 is a server with no secret (local development).
const visitorRoute = vi.fn<typeof fetch>()
const routeAnswers = (status: number, body: unknown) => visitorRoute.mockResolvedValue(Response.json(body, { status }))

beforeEach(() => {
  visitorRoute.mockReset()
  routeAnswers(503, { code: "not_configured" })
  vi.stubGlobal("fetch", visitorRoute)
  backend.calls.length = 0
  backend.results.length = 0
  vi.mocked(getSiweSession).mockReset().mockReturnValue(null)
  vi.mocked(fetchSiweAccessToken).mockReset().mockResolvedValue(null)
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", CONVEX_URL)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("submitSupportRequest", () => {
  it("refuses to send when the build has no Convex deployment, instead of pretending it sent", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "")
    await expect(submitSupportRequest(PAYLOAD)).rejects.toBeInstanceOf(SupportUnavailableError)
    expect(backend.calls).toEqual([])
  })

  it("sends to the build's Convex deployment without a wallet when nobody is signed in (a guest, or the Sandbox)", async () => {
    await expect(submitSupportRequest(PAYLOAD)).resolves.toEqual({ id: "request-1" })

    expect(fetchSiweAccessToken).not.toHaveBeenCalled()
    expect(backend.calls).toHaveLength(1)
    const [call] = backend.calls
    expect(getFunctionName(call!.fn as never)).toBe("support:submitSupportRequest")
    expect(call).toMatchObject({ url: CONVEX_URL, auth: null, args: expect.objectContaining(PAYLOAD) })
  })

  it("sends a visitor's request through /api/support, never straight to the backend", async () => {
    routeAnswers(200, { id: "request-7" })
    await expect(submitSupportRequest(PAYLOAD)).resolves.toEqual({ id: "request-7" })
    expect(visitorRoute).toHaveBeenCalledWith("/api/support", expect.objectContaining({ method: "POST" }))
    expect(JSON.parse(String(visitorRoute.mock.calls[0]![1]!.body))).toEqual(PAYLOAD)
    expect(backend.calls).toEqual([])
  })

  it("keeps the visitor's limit: a refused request is not sent again another way", async () => {
    routeAnswers(429, { code: "RATE_LIMITED", message: "RATE_LIMITED: more than 5 support requests in the last hour." })
    const error = await submitSupportRequest(PAYLOAD).catch((caught: unknown) => caught)
    expect(supportErrorCode(error)).toBe("RATE_LIMITED")
    expect(backend.calls).toEqual([])
  })

  it("sends with the wallet's session token when a wallet is signed in", async () => {
    signIn("wallet-jwt")
    await submitSupportRequest(PAYLOAD)
    expect(backend.calls.map((call) => call.auth)).toEqual(["wallet-jwt"])
  })

  it("sends without a wallet when the session token cannot be fetched", async () => {
    signIn(null)
    await submitSupportRequest(PAYLOAD)
    expect(backend.calls.map((call) => call.auth)).toEqual([null])
  })

  it("sends again without the wallet when the backend says the session ended", async () => {
    signIn("wallet-jwt")
    backend.results.push(() => {
      throw new ConvexError({ code: "SESSION_ENDED", message: "SESSION_ENDED: sign in again." })
    })

    await expect(submitSupportRequest(PAYLOAD)).resolves.toEqual({ id: "request-1" })
    expect(backend.calls.map((call) => call.auth)).toEqual(["wallet-jwt", null])
  })

  it("passes any other failure to the caller without sending again", async () => {
    signIn("wallet-jwt")
    backend.results.push(() => {
      throw new ConvexError({ code: "RATE_LIMITED", message: "RATE_LIMITED: more than 20 support requests in the last hour." })
    })

    const error = await submitSupportRequest(PAYLOAD).catch((caught: unknown) => caught)
    expect(supportErrorCode(error)).toBe("RATE_LIMITED")
    expect(backend.calls).toHaveLength(1)
  })
})

describe("supportErrorCode", () => {
  it("reads the code of a coded backend error, and nothing from any other error", () => {
    expect(supportErrorCode(new ConvexError({ code: "RATE_LIMITED", message: "RATE_LIMITED: slow down" }))).toBe(
      "RATE_LIMITED",
    )
    expect(supportErrorCode(new ConvexError("a plain message"))).toBeNull()
    expect(supportErrorCode(new Error("[CONVEX M(support:submitSupportRequest)] Server Error"))).toBeNull()
    expect(supportErrorCode(null)).toBeNull()
  })
})
