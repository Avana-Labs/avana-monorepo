import { ConvexError } from "convex/values"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "../route"

const mutation = vi.hoisted(() => vi.fn())
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    mutation = mutation
  },
}))

const FORM = { category: "account", topic: "login", message: "I cannot sign in with my wallet." }

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("https://app.example/api/support", {
      method: "POST",
      headers: { host: "app.example", origin: "https://app.example", "x-vercel-forwarded-for": "203.0.113.7", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  )
}

beforeEach(() => {
  mutation.mockReset().mockResolvedValue({ id: "request-1" })
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://quiet-otter-123.convex.cloud")
  vi.stubEnv("CONVEX_RATE_LIMIT_SECRET", "support-test-secret")
})
afterEach(() => vi.unstubAllEnvs())

describe("POST /api/support", () => {
  it("names the visitor by the platform's IP, whatever the form sends", async () => {
    const response = await post({ ...FORM, visitor: { ip: "198.51.100.1", secret: "x" }, wallet: "0xabc" })
    expect(await response.json()).toEqual({ id: "request-1" })
    const args = mutation.mock.calls[0]![1]
    expect(args).toMatchObject({ ...FORM, visitor: { ip: "203.0.113.7", secret: "support-test-secret" } })
    expect(args).not.toHaveProperty("wallet")
  })

  it("passes on the visitor's limit as a 429 with its code", async () => {
    mutation.mockRejectedValue(new ConvexError({ code: "RATE_LIMITED", message: "RATE_LIMITED: more than 5" }))
    const response = await post(FORM)
    expect(response.status).toBe(429)
    expect(await response.json()).toMatchObject({ code: "RATE_LIMITED" })
  })

  it("refuses another site, an unreadable body, and a server without its secret", async () => {
    expect((await post(FORM, { origin: "https://evil.example" })).status).toBe(403)
    expect((await post("{not json")).status).toBe(400)
    vi.stubEnv("CONVEX_RATE_LIMIT_SECRET", "")
    expect((await post(FORM)).status).toBe(503)
    expect(mutation).not.toHaveBeenCalled()
  })
})
