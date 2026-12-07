import { getAddress, type Address } from "viem"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChainKey } from "@/app/lib/chains"
import type { ChainGrantOptions, GrantStep } from "../grant"

/**
 * The faucet's claim–run–finish cycle against an in-memory store with Convex's semantics (faucetGrants.ts): one grant
 * per (chain, wallet), one running grant per chain, a failed grant retried by the next claim.
 */

const runGrant = vi.fn<(options: ChainGrantOptions, wallet: Address) => Promise<GrantStep[]>>()
vi.mock("../grant", async (importOriginal) => ({ ...(await importOriginal<typeof import("../grant")>()), runGrant }))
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
})
