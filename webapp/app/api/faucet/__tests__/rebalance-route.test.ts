import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const SECRET = "s".repeat(40)
const after = vi.fn()
vi.mock("next/server", () => ({ connection: async () => undefined, after }))
const rebalancePools = vi.fn(async (_options: unknown, settings: { dryRun: boolean }) => ({ chainId: 11155111, wallet: "0x1", dryRun: settings.dryRun, toleranceBps: 50, pools: [] }))
vi.mock("@/app/lib/faucet/rebalance", () => ({ REBALANCE_DEFAULTS: { toleranceBps: 50, maxUsdPerPool: 25_000, maxUsdTotal: 200_000, slippageBps: 100, sendForMs: 1, receiptWaitMs: 1 }, rebalancePools }))
let configured = true
const chainOptions = vi.fn(() => ({ chainId: 11155111 }))
const lane = { hold: vi.fn(), release: vi.fn() }
const rebalanceLane = vi.fn(() => lane)
const idle = vi.fn(async () => undefined)
vi.mock("@/app/lib/faucet/server", () => ({ faucetFromEnv: () => (configured ? { chainOptions, rebalanceLane, idle } : null) }))

const { POST } = await import("../rebalance/route")

const post = (body: unknown, authorization = `Bearer ${SECRET}`) =>
  new Request("http://localhost:3000/api/faucet/rebalance", { method: "POST", headers: { authorization }, body: JSON.stringify(body) })

describe("pool rebalance route", () => {
  beforeEach(() => {
    vi.stubEnv("CONVEX_FAUCET_SECRET", SECRET)
    configured = true
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
  })

  it("is off without the faucet's secret, and refuses a caller without it", async () => {
    vi.stubEnv("CONVEX_FAUCET_SECRET", "")
    expect((await POST(post({}))).status).toBe(503)
    vi.stubEnv("CONVEX_FAUCET_SECRET", SECRET)
    expect((await POST(post({}, "Bearer wrong")))).toHaveProperty("status", 401)
    expect((await POST(post({}, "")))).toHaveProperty("status", 401)
    expect(rebalancePools).not.toHaveBeenCalled()
  })

  it("takes its own secret once it is set, and then only that one", async () => {
    const own = "r".repeat(40)
    vi.stubEnv("FAUCET_REBALANCE_SECRET", own)
    expect((await POST(post({}, `Bearer ${own}`))).status).toBe(200)
    expect((await POST(post({}))).status).toBe(401)
    vi.stubEnv("FAUCET_REBALANCE_SECRET", "")
    expect((await POST(post({}))).status).toBe(200)
  })

  it("answers 404 where the deployment has no faucet", async () => {
    configured = false
    expect((await POST(post({}))).status).toBe(404)
  })

  it("only plans unless the body asks to send, and keeps the caps in bounds", async () => {
    const dry = await POST(post({ maxUsdPerPool: 10_000_000, toleranceBps: 1 }))
    expect(dry.status).toBe(200)
    expect(rebalancePools).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ dryRun: true, maxUsdPerPool: 100_000, toleranceBps: 10 }))
    expect(rebalancePools.mock.lastCall?.[1]).not.toHaveProperty("lane")
    expect(after).not.toHaveBeenCalled()
    await POST(post({ dryRun: false, only: ["uni-USDC-WETH-500", 7] }))
    // A real run holds the faucet wallet's grant lane, so no grant shares its nonce.
    expect(rebalancePools).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ dryRun: false, only: ["uni-USDC-WETH-500"], lane }))
    expect(rebalanceLane).toHaveBeenCalledWith("ethereum", { until: expect.any(Number) })
    // The grants it held back stop well inside the request's 300 s.
    const [, { until }] = rebalanceLane.mock.lastCall as unknown as [string, { until: number }]
    expect(until).toBeLessThanOrEqual(Date.now() + 240_000)
    // The grants that waited for the run go out after it, on this server.
    expect(after).toHaveBeenCalledTimes(1)
    await after.mock.calls[0]![0]()
    expect(idle).toHaveBeenCalled()
  })
})
