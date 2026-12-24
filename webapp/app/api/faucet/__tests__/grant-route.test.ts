import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const WALLET = "0x00000000000000000000000000000000000A11cE"
let session: string | undefined = "session-jwt"
let allowed = true
const NETWORK = "203.0.113.7"

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (session ? { value: session } : undefined) }) }))
vi.mock("@/app/lib/siwe/session-store", () => ({ readActiveSiweSession: async (t?: string) => (t === "session-jwt" ? { wallet: WALLET } : null) }))
const rateLimitShared = vi.fn(async () => allowed)
vi.mock("../../_lib/request-guards", () => ({
  assertSameOrigin: () => true,
  assertSameOriginRead: () => true,
  clientKey: () => "203.0.113.7",
  clientNetwork: () => NETWORK,
  rateLimitShared,
}))

const record = { chain: "ethereum", wallet: WALLET, grantedAt: "2026-12-07T00:00:00.000Z", steps: [] }
const faucet = {
  chains: vi.fn(() => ["ethereum"]),
  grant: vi.fn(async () => ({ ok: true, record, existing: false }) as unknown),
  grantAll: vi.fn(async () => ({ status: 201, wallet: WALLET, grants: [record], failed: [] }) as unknown),
  lookup: vi.fn(async () => record as unknown),
  lookupAll: vi.fn(async () => [record]),
  refillGas: vi.fn(async () => ({ ok: true, refilled: true, txHash: "0xab" }) as unknown),
}
let configured = true
vi.mock("@/app/lib/faucet/server", () => ({ faucetFromEnv: () => (configured ? faucet : null) }))

const { GET, POST } = await import("../grant/route")

const post = (body: unknown) => new Request("http://localhost:3000/api/faucet/grant", { method: "POST", body: JSON.stringify(body) })
const get = (query = "") => new Request(`http://localhost:3000/api/faucet/grant${query}`)

describe("faucet grant route", () => {
  beforeEach(() => {
    session = "session-jwt"
    allowed = true
    configured = true
    vi.clearAllMocks()
  })
  afterEach(() => vi.unstubAllEnvs())

  it("grants the session's wallet, never one the browser names", async () => {
    const res = await POST(post({ chain: "ethereum", wallet: "0x0000000000000000000000000000000000000bad" }))
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual(record)
    expect(faucet.grant).toHaveBeenCalledWith("ethereum", WALLET, undefined, NETWORK)
    expect(res.headers.get("cache-control")).toBe("no-store")
  })

  it("refills the session wallet's gas on { gas: true }, and passes a used refill's wait on", async () => {
    const res = await POST(post({ chain: "ethereum", gas: true }))
    expect(res.status).toBe(201)
    expect(faucet.refillGas).toHaveBeenCalledWith("ethereum", WALLET)
    expect(faucet.grant).not.toHaveBeenCalled()
    faucet.refillGas.mockResolvedValueOnce({ ok: false, status: 429, error: "one gas refill a day", retryAt: "2026-12-09T00:00:00.000Z" })
    const wait = await POST(post({ chain: "ethereum", gas: true }))
    expect(wait.status).toBe(429)
    expect(await wait.json()).toEqual({ error: "one gas refill a day", retryAt: "2026-12-09T00:00:00.000Z" })
  })

  it("grants every chain the faucet serves when no chain is named (the onboarding button)", async () => {
    const res = await POST(post({}))
    expect(res.status).toBe(201)
    expect(faucet.grantAll).toHaveBeenCalledWith(WALLET, NETWORK)
    // An empty body is the same request.
    await POST(new Request("http://localhost:3000/api/faucet/grant", { method: "POST" }))
    expect(faucet.grantAll).toHaveBeenCalledTimes(2)
  })

  it("answers with the grant's status and body: already granted, one chain failed, a failed step", async () => {
    const granted = { status: 200, wallet: WALLET, grants: [record], failed: [] }
    faucet.grantAll.mockResolvedValueOnce(granted)
    const again = await POST(post({}))
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual(granted)

    const partial = { status: 500, wallet: WALLET, grants: [], failed: [{ chain: "ethereum", status: 500, error: "grant failed" }] }
    faucet.grantAll.mockResolvedValueOnce(partial)
    const failed = await POST(post({}))
    expect(failed.status).toBe(500)
    expect(await failed.json()).toEqual(partial)

    faucet.grant.mockResolvedValueOnce({ ok: true, record, existing: true })
    expect((await POST(post({ chain: "ethereum" }))).status).toBe(200)
    faucet.grant.mockResolvedValueOnce({ ok: false, status: 500, error: 'grant step "gas" failed', failedStep: "gas" })
    const step = await POST(post({ chain: "ethereum" }))
    expect(step.status).toBe(500)
    expect(await step.json()).toEqual({ error: 'grant step "gas" failed', failedStep: "gas" })
  })

  it("reads every recorded grant, or one chain's", async () => {
    const all = await GET(get())
    expect(await all.json()).toEqual({ wallet: WALLET, grants: [record] })
    expect(faucet.lookupAll).toHaveBeenCalledWith(WALLET)
    expect((await GET(get("?chain=ethereum"))).status).toBe(200)
    expect(faucet.lookup).toHaveBeenCalledWith("ethereum", WALLET)
    faucet.lookup.mockResolvedValueOnce(null)
    expect((await GET(get("?chain=ethereum"))).status).toBe(404)
    faucet.lookup.mockRejectedValueOnce(new Error("down"))
    expect((await GET(get("?chain=ethereum"))).status).toBe(503)
  })

  it("refuses without a session, an unserved chain, or a deployment with no faucet", async () => {
    expect((await POST(post({ chain: "polygon" }))).status).toBe(400)
    expect((await POST(post({ chain: "base" }))).status).toBe(400)
    expect((await GET(get("?chain=base"))).status).toBe(400)
    session = undefined
    expect((await POST(post({ chain: "ethereum" }))).status).toBe(401)
    expect((await GET(get())).status).toBe(401)
    configured = false
    expect((await POST(post({ chain: "ethereum" }))).status).toBe(404)
    expect((await GET(get())).status).toBe(404)
    expect(faucet.grant).not.toHaveBeenCalled()
    expect(faucet.grantAll).not.toHaveBeenCalled()
  })

  it("advertises the chains the faucet serves, none without a faucet", async () => {
    expect(await (await GET(get("?chains"))).json()).toEqual({ chains: ["ethereum"] })
    configured = false
    expect(await (await GET(get("?chains"))).json()).toEqual({ chains: [] })
  })

  it("rate-limits grants by client and by wallet, and reads by client", async () => {
    await POST(post({}))
    expect(rateLimitShared).toHaveBeenCalledWith("faucet-grant:203.0.113.7", 10, 60_000)
    expect(rateLimitShared).toHaveBeenCalledWith(`faucet-grant-wallet:${WALLET.toLowerCase()}`, 5, 60_000)
    await GET(get())
    expect(rateLimitShared).toHaveBeenCalledWith("faucet-read:203.0.113.7", 60, 60_000)
    allowed = false
    expect((await POST(post({}))).status).toBe(429)
    expect((await GET(get())).status).toBe(429)
    expect(faucet.grantAll).toHaveBeenCalledTimes(1)
  })

  it("refuses a body over 4 KiB", async () => {
    expect((await POST(post({ chain: "ethereum", pad: "x".repeat(5_000) }))).status).toBe(413)
    expect(faucet.grant).not.toHaveBeenCalled()
  })
})
