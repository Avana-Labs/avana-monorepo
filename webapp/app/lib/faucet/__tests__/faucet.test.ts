import { getAddress, type Address } from "viem"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChainKey } from "@/app/lib/chains"
import type { ChainGrantOptions, GrantProgress, GrantRerun, GrantStep } from "../grant"

/**
 * The faucet's claim–run–finish cycle against an in-memory store with Convex's semantics (faucetGrants.ts): one grant
 * per (chain, wallet), one running grant per chain, a failed grant retried by the next claim.
 */

const runGrant = vi.fn<(options: ChainGrantOptions, wallet: Address, rerun?: GrantRerun, onProgress?: (event: GrantProgress) => void) => Promise<GrantStep[]>>()
const topUpGas = vi.fn<(options: ChainGrantOptions, wallet: Address, below: string, to: string) => Promise<GrantStep | null>>()
vi.mock("../grant", async (importOriginal) => ({ ...(await importOriginal<typeof import("../grant")>()), runGrant, topUpGas }))
const { StepFailed } = await import("../grant")
const { Faucet } = await import("../faucet")
type Store = import("../faucet").GrantStore
type Outcome = import("../faucet").GrantOutcome

const WALLET = getAddress("0x00000000000000000000000000000000000a11ce")
const OTHER = getAddress("0x0000000000000000000000000000000000000b0b")
const STEPS: GrantStep[] = [{ step: "check chain", detail: "chain 999" }]

type Row = { chain: string; status: "pending" | "done" | "failed"; claimId: string; grantedAt?: number; steps?: GrantStep[] }

function memoryStore() {
  const rows = new Map<string, Row>()
  const key = (chainId: number, wallet: string) => `${chainId}:${wallet.toLowerCase()}`
  const finished: Outcome[] = []
  const store: Store = {
    async claim(chainId, chain, wallet, claimId) {
      const row = rows.get(key(chainId, wallet))
      if (row?.status === "done") return { state: "done", record: { chainId, chain: row.chain, wallet: wallet.toLowerCase(), grantedAt: row.grantedAt!, steps: row.steps! } }
      if ([...rows.entries()].some(([k, r]) => k.startsWith(`${chainId}:`) && r.status === "pending")) return { state: "busy" }
      rows.set(key(chainId, wallet), { chain, status: "pending", claimId })
      return { state: "claimed" }
    },
    async finish(chainId, wallet, claimId, outcome) {
      finished.push(outcome)
      const row = rows.get(key(chainId, wallet))
      if (!row || row.claimId !== claimId) return
      rows.set(key(chainId, wallet), { ...row, status: outcome.status, grantedAt: 1_000, steps: [...outcome.steps] })
    },
    async recorded(wallet, chainId) {
      return [...rows.entries()]
        .filter(([k, r]) => r.status === "done" && k.endsWith(`:${wallet.toLowerCase()}`) && (chainId === undefined || k.startsWith(`${chainId}:`)))
        .map(([k, r]) => ({ chainId: Number(k.split(":")[0]), chain: r.chain, wallet: wallet.toLowerCase(), grantedAt: r.grantedAt!, steps: r.steps! }))
    },
  }
  return { store, rows, finished }
}

const chainOptions = (chainId: number) => ({ chainId }) as unknown as ChainGrantOptions
const CHAINS: Partial<Record<ChainKey, ChainGrantOptions>> = { ethereum: chainOptions(999), base: chainOptions(998) }
let ids = 0
const settings = { pollMs: 1, busyWaitMs: 1_000, sleep: () => new Promise<void>((r) => setTimeout(r, 1)), claimId: () => `00000000-0000-0000-0000-${String(++ids).padStart(12, "0")}`, log: () => undefined }

beforeEach(() => {
  runGrant.mockReset()
  runGrant.mockResolvedValue(STEPS)
})

describe("Faucet", () => {
  it("grants once per wallet and chain; a repeat returns the record", async () => {
    const { store } = memoryStore()
    const faucet = new Faucet({ ethereum: CHAINS.ethereum }, store, settings)
    const first = await faucet.grant("ethereum", WALLET.toLowerCase())
    expect(first).toMatchObject({ ok: true, existing: false, record: { chain: "ethereum", wallet: WALLET, steps: STEPS } })
    const again = await faucet.grant("ethereum", WALLET)
    expect(again).toMatchObject({ ok: true, existing: true, record: { chain: "ethereum", wallet: WALLET, grantedAt: new Date(1_000).toISOString() } })
    expect(runGrant).toHaveBeenCalledTimes(1)
    expect(await faucet.lookup("ethereum", WALLET)).toMatchObject({ chain: "ethereum", wallet: WALLET })
    expect(await faucet.lookup("ethereum", OTHER)).toBeNull()
  })

  it("funds a wallet once when two requests race, and runs one grant per chain at a time", async () => {
    const { store } = memoryStore()
    let release!: () => void
    runGrant.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(STEPS))))
    const faucet = new Faucet({ ethereum: CHAINS.ethereum }, store, settings)
    const a = faucet.grant("ethereum", WALLET)
    const b = faucet.grant("ethereum", WALLET)
    const c = faucet.grant("ethereum", OTHER)
    await vi.waitFor(() => expect(runGrant).toHaveBeenCalledTimes(1))
    release()
    const [ra, rb, rc] = await Promise.all([a, b, c])
    expect([ra.ok && ra.existing, rb.ok && rb.existing]).toEqual([false, true])
    expect(rc).toMatchObject({ ok: true, existing: false })
    // The other wallet's grant ran only after the first one finished.
    expect(runGrant.mock.calls.map(([, wallet]) => wallet)).toEqual([WALLET, OTHER])
  })

  it("answers 503 when the chain stays busy past the wait", async () => {
    const { store, rows } = memoryStore()
    rows.set(`999:${OTHER.toLowerCase()}`, { chain: "ethereum", status: "pending", claimId: "x" })
    let now = 0
    const faucet = new Faucet({ ethereum: CHAINS.ethereum }, store, { ...settings, now: () => (now += 400) })
    expect(await faucet.grant("ethereum", WALLET)).toMatchObject({ ok: false, status: 503 })
    expect(runGrant).not.toHaveBeenCalled()
  })

  it("records a failed grant with its step (409 for the chain check) and retries it on the next call", async () => {
    const { store, finished } = memoryStore()
    const faucet = new Faucet({ ethereum: CHAINS.ethereum }, store, settings)
    runGrant.mockRejectedValueOnce(new StepFailed("check chain", [], new Error("wrong chain")))
    expect(await faucet.grant("ethereum", WALLET)).toEqual({ ok: false, status: 409, error: 'grant step "check chain" failed', failedStep: "check chain" })
    expect(finished.at(-1)).toMatchObject({ status: "failed", failedStep: "check chain" })
    runGrant.mockRejectedValueOnce(new StepFailed("token WETH", STEPS, new Error("reverted")))
    expect(await faucet.grant("ethereum", WALLET)).toMatchObject({ ok: false, status: 500, failedStep: "token WETH" })
    runGrant.mockRejectedValueOnce(new Error("boom"))
    expect(await faucet.grant("ethereum", WALLET)).toEqual({ ok: false, status: 500, error: "grant failed" })
    expect(await faucet.grant("ethereum", WALLET)).toMatchObject({ ok: true, existing: false })
    expect(runGrant).toHaveBeenCalledTimes(4)
  })

  it("answers 503 when the store cannot be reached, and keeps a sent grant when recording it needs a retry", async () => {
    const { store } = memoryStore()
    const down: Store = { ...store, claim: async () => Promise.reject(new Error("network")) }
    expect(await new Faucet({ ethereum: CHAINS.ethereum }, down, settings).grant("ethereum", WALLET)).toMatchObject({ ok: false, status: 503 })

    const finish = vi.fn(store.finish).mockRejectedValueOnce(new Error("blip"))
    const flaky: Store = { ...store, finish }
    const faucet = new Faucet({ ethereum: CHAINS.ethereum }, flaky, settings)
    expect(await faucet.grant("ethereum", WALLET)).toMatchObject({ ok: true, existing: false })
    expect(finish).toHaveBeenCalledTimes(2)
    expect(finish.mock.calls.every(([, , , outcome]) => outcome.status === "done")).toBe(true)
  })

  it("refuses an unknown or unconfigured chain and a bad wallet", async () => {
    const faucet = new Faucet({ ethereum: CHAINS.ethereum }, memoryStore().store, settings)
    expect(await faucet.grant("polygon", WALLET)).toMatchObject({ ok: false, status: 400 })
    expect(await faucet.grant("base", WALLET)).toMatchObject({ ok: false, status: 400 })
    expect(await faucet.grant("ethereum", "0x1234")).toMatchObject({ ok: false, status: 400 })
    expect(faucet.chains()).toEqual(["ethereum"])
  })

  it("grants every configured chain in one call: 201, then 200; 500 names a failed chain", async () => {
    const { store } = memoryStore()
    const faucet = new Faucet(CHAINS, store, settings)
    expect(faucet.chains()).toEqual(["ethereum", "base"])
    runGrant.mockImplementation(async (options) => {
      if (options.chainId === 998) throw new StepFailed("gas", [], new Error("no funds"))
      return STEPS
    })
    const partial = await faucet.grantAll(WALLET)
    expect(partial).toMatchObject({ status: 500, wallet: WALLET, grants: [{ chain: "ethereum" }], failed: [{ chain: "base", status: 500, failedStep: "gas" }] })
    runGrant.mockResolvedValue(STEPS)
    expect(await faucet.grantAll(WALLET)).toMatchObject({ status: 201, failed: [] })
    const all = await faucet.grantAll(WALLET)
    expect(all.status).toBe(200)
    expect(all.grants.map((g) => g.chain)).toEqual(["ethereum", "base"])
    expect((await faucet.lookupAll(WALLET)).map((g) => g.chain)).toEqual(["ethereum", "base"])
    expect(await faucet.grantAll("nope")).toMatchObject({ status: 400 })
  })

  it("re-runs only the failed lines of a recorded grant, keeps it granted, and merges the steps", async () => {
    const { store, rows } = memoryStore()
    const recorded: GrantStep[] = [...STEPS, { step: "token USDC", detail: "sent" }, { step: "Loop LP", detail: "429", failed: true }]
    rows.set(`999:${WALLET.toLowerCase()}`, { chain: "ethereum", status: "done", claimId: "x", grantedAt: 1_000, steps: recorded })
    const refinished: { steps: readonly GrantStep[]; gas: boolean }[] = []
    const withRerun: Store = {
      ...store,
      async reclaim(chainId, wallet, claimId, kind) {
        const row = rows.get(`${chainId}:${wallet.toLowerCase()}`)!
        if (kind === "lines" && !row.steps!.some((s) => s.failed)) return { state: "none" }
        rows.set(`${chainId}:${wallet.toLowerCase()}`, { ...row, status: "pending", claimId })
        return { state: "claimed", record: { chainId, chain: row.chain, wallet: wallet.toLowerCase(), grantedAt: row.grantedAt!, steps: row.steps! } }
      },
      async refinish(chainId, wallet, claimId, steps, gas) {
        refinished.push({ steps, gas })
        const row = rows.get(`${chainId}:${wallet.toLowerCase()}`)!
        if (row.claimId === claimId) rows.set(`${chainId}:${wallet.toLowerCase()}`, { ...row, status: "done", steps: [...steps] })
      },
    }
    const faucet = new Faucet({ ethereum: CHAINS.ethereum }, withRerun, settings)
    runGrant.mockResolvedValueOnce([...STEPS, { step: "Loop LP", detail: "minted", txHash: `0x${"cd".repeat(32)}` }])
    const events: GrantProgress[] = []
    const result = await faucet.grant("ethereum", WALLET, (e) => events.push(e))
    expect(runGrant.mock.calls[0]![2]).toMatchObject({ lines: ["Loop LP"] })
    // S7-05: the lines that had arrived are told first, so the card's list keeps them as received.
    expect(events).toEqual([{ line: "token USDC", phase: "confirmed" }])
    expect(result).toMatchObject({ ok: true, existing: true })
    expect(result.ok && result.record.steps.map((s) => [s.step, s.failed ?? false])).toEqual([
      ["check chain", false],
      ["token USDC", false],
      ["Loop LP", false],
    ])
    expect(refinished).toHaveLength(1)
    // Nothing failed any more: a repeat answers the record and runs nothing.
    await faucet.grant("ethereum", WALLET)
    expect(runGrant).toHaveBeenCalledTimes(1)

    // A re-run that fails as a whole keeps the record granted, its lines still failed.
    rows.set(`999:${OTHER.toLowerCase()}`, { chain: "ethereum", status: "done", claimId: "y", grantedAt: 1_000, steps: recorded })
    runGrant.mockRejectedValueOnce(new StepFailed("nonce", STEPS, new Error("429")))
    const kept = await faucet.grant("ethereum", OTHER)
    expect(kept).toMatchObject({ ok: true, existing: true })
    expect(rows.get(`999:${OTHER.toLowerCase()}`)).toMatchObject({ status: "done" })
    expect(kept.ok && kept.record.steps.find((s) => s.step === "Loop LP")?.failed).toBe(true)
  })

  it("answers a record from before as granted, sends nothing for it, and never shows its raw errors", async () => {
    const { store, rows } = memoryStore()
    const old: GrantStep[] = [...STEPS, { step: "gas", detail: "topped up" }, { step: "token USDC", detail: "sent" }, { step: "Loop univ4-loop-USDC-DAI LP", detail: "minted" }, { step: "Uniswap v3 LP", detail: "minted" }]
    rows.set(`999:${WALLET.toLowerCase()}`, { chain: "ethereum", status: "done", claimId: "x", grantedAt: 1_000, steps: old })
    const faucet = new Faucet({ ethereum: CHAINS.ethereum }, store, settings)
    expect(await faucet.grant("ethereum", WALLET)).toMatchObject({ ok: true, existing: true, record: { steps: old } })
    expect(runGrant).not.toHaveBeenCalled()

    rows.set(`999:${WALLET.toLowerCase()}`, { chain: "ethereum", status: "done", claimId: "x", grantedAt: 1_000, steps: [{ step: "Loop LP", detail: "HTTP request failed. Status: 429 URL: https://node.example/key", failed: true }] })
    const record = await faucet.lookup("ethereum", WALLET)
    expect(record?.steps).toEqual([{ step: "Loop LP", detail: "Network is busy", failed: true }])
  })

  it("gives a run what is left of the route's time after waiting for the chain, and logs no RPC address", async () => {
    const { store } = memoryStore()
    let now = 1_000
    const log = vi.fn()
    const faucet = new Faucet({ ethereum: CHAINS.ethereum }, store, { ...settings, now: () => now, runMs: 280_000, log })
    runGrant.mockImplementationOnce(async (options) => {
      options.log?.("LP failed: URL: https://node.example/key")
      return STEPS
    })
    now = 5_000
    await faucet.grant("ethereum", WALLET)
    expect(runGrant.mock.calls[0]![0].deadline).toBe(285_000)
    expect(log).toHaveBeenCalledWith("LP failed: URL: <rpc>")
  })

  it("mints one market's LP for a granted wallet with nothing failed (Get LP)", async () => {
    const { store, rows } = memoryStore()
    rows.set(`999:${WALLET.toLowerCase()}`, { chain: "ethereum", status: "done", claimId: "x", grantedAt: 1_000, steps: STEPS })
    const reclaim = vi.fn(async (chainId: number, wallet: string) => ({ state: "claimed" as const, record: { chainId, chain: "ethereum", wallet, grantedAt: 1_000, steps: STEPS } }))
    const refinish = vi.fn(async () => undefined)
    const faucet = new Faucet({ ethereum: CHAINS.ethereum }, { ...store, reclaim, refinish }, settings)
    runGrant.mockResolvedValueOnce([...STEPS, { step: "Market 3-105 LP", detail: "minted", txHash: "0xab" }])
    expect(await faucet.grantLp("ethereum", WALLET, "3-105")).toEqual({ ok: true, txHash: "0xab" })
    // "lp", not "lines": Convex answers "none" to "lines" when nothing failed, and Get LP then refused every such wallet.
    expect(reclaim.mock.calls[0]).toEqual([999, WALLET, expect.any(String), "lp", expect.any(Number)])
  })

  it("refills gas once for a granted wallet, and refuses one not granted or waiting", async () => {
    const { store, rows } = memoryStore()
    let refilledAt: number | null = null
    const gasStore: Store = {
      ...store,
      async reclaim(chainId, wallet, claimId, kind, everyMs) {
        const row = rows.get(`${chainId}:${wallet.toLowerCase()}`)
        if (!row || row.status !== "done") return { state: "none" }
        if (kind === "gas" && refilledAt !== null) return { state: "wait", until: refilledAt + everyMs }
        rows.set(`${chainId}:${wallet.toLowerCase()}`, { ...row, status: "pending", claimId })
        return { state: "claimed", record: { chainId, chain: row.chain, wallet: wallet.toLowerCase(), grantedAt: row.grantedAt!, steps: row.steps! } }
      },
      async refinish(chainId, wallet, _claimId, _steps, gas) {
        if (gas) refilledAt = 5_000
        rows.set(`${chainId}:${wallet.toLowerCase()}`, { ...rows.get(`${chainId}:${wallet.toLowerCase()}`)!, status: "done" })
      },
    }
    const faucet = new Faucet({ ethereum: { ...CHAINS.ethereum!, gasEth: "0.05" } }, gasStore, settings)
    expect(await faucet.refillGas("ethereum", WALLET)).toMatchObject({ ok: false, status: 409 })
    rows.set(`999:${WALLET.toLowerCase()}`, { chain: "ethereum", status: "done", claimId: "x", grantedAt: 1_000, steps: STEPS })
    // Enough ETH already: nothing sent, the refill kept.
    topUpGas.mockResolvedValueOnce(null)
    expect(await faucet.refillGas("ethereum", WALLET)).toEqual({ ok: true, refilled: false })
    topUpGas.mockResolvedValueOnce({ step: "gas refill", detail: "topped up", txHash: `0x${"ef".repeat(32)}` })
    expect(await faucet.refillGas("ethereum", WALLET)).toMatchObject({ ok: true, refilled: true })
    expect(topUpGas.mock.calls.at(-1)!.slice(2)).toEqual(["0.01", "0.05"])
    expect(await faucet.refillGas("ethereum", WALLET)).toMatchObject({ ok: false, status: 429, retryAt: new Date(5_000 + 86_400_000).toISOString() })
  })
})

it("tells a new wallet its network had today's funds, naming what refused it, and sends nothing", async () => {
  const { store } = memoryStore()
  const claim = vi.fn(async () => ({ state: "full" }) as const)
  const faucet = new Faucet({ ethereum: CHAINS.ethereum }, { ...store, claim }, settings)
  expect(await faucet.grant("ethereum", WALLET, undefined, "203.0.113.7")).toMatchObject({ ok: false, status: 429, failedStep: "network" })
  expect(claim).toHaveBeenCalledWith(999, "ethereum", expect.any(String), expect.any(String), "203.0.113.7")
  expect(runGrant).not.toHaveBeenCalled()
})
