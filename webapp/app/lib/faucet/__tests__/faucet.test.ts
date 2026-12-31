import { decodeFunctionData, getAddress, parseEther, toFunctionSelector, type Address } from "viem"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Faucet, type FaucetOptions, type GrantResult } from "../faucet"
import type { ChainGrantOptions, GrantProgress } from "../grant"
import type { FaucetQueue } from "../store"
import type { FaucetWallets } from "../wallets"
import { testQueue } from "./convex-queue"
import { CHAIN_ID, grantOptions, NPM, SIGNER, TOKEN, UNI_NPM, WALLET, world, type WorldOptions } from "./fixtures"

/** The faucet end to end: requests, the Convex queue and its workers, on a mocked chain that runs each batch whole. */

const OTHER = getAddress("0x0000000000000000000000000000000000000b0b")
const EACH = parseEther("0.005")
const person = (n: number) => getAddress(`0x${`c0ffee${n.toString(16).padStart(4, "0")}`.repeat(4)}`)

function setup(options: WorldOptions = {}, extra: Partial<ChainGrantOptions> = {}, settings: FaucetOptions = {}) {
  const chain = world(options)
  const { convex, queue } = testQueue()
  const log = vi.fn()
  const fast = { pollMs: 1, receiptMs: 1, sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 2))), log, ...settings }
  const start = (more: FaucetOptions = {}, through: FaucetQueue = queue) => new Faucet({ ethereum: grantOptions(chain, extra) }, through, { ...fast, ...more })
  return { chain, convex, queue, log, start, faucet: start() }
}
const stepsOf = (result: GrantResult) => (result.ok ? result.record.steps : [])
const failed = (result: GrantResult) => stepsOf(result).filter((s) => s.failed)
/** Positions of the v3, v2 and Umbrella lines name their wallet in the open; a v4 one inside its packed calldata. */
const positionsOf = (chain: ReturnType<typeof world>, wallet: Address) =>
  chain.state.made.filter((made) => made.to === wallet || made.call.data!.toLowerCase().includes(wallet.slice(2).toLowerCase())).length

/** A node that counts the faucet wallet's broadcast, unmined transactions in its pending nonce. `drop`: never mined. */
function pendingNode(chain: ReturnType<typeof world>, drop: (raw: string) => boolean = () => false) {
  const nonceOf = new Map<string, number>()
  const pending = new Set<number>()
  const signed: number[] = []
  const wallets: FaucetWallets = {
    ...chain.wallets,
    pendingNonce: async (lane) => {
      const mined = await chain.wallets.nonce(lane)
      return lane === 0 ? Math.max(mined, ...[...pending].filter((n) => n >= mined).map((n) => n + 1)) : mined
    },
    sign: async (lane, tx) => {
      const out = await chain.wallets.sign(lane, tx)
      if (lane === 0) {
        signed.push(tx.nonce)
        nonceOf.set(out.raw, tx.nonce)
      }
      return out
    },
    broadcast: async (raw) => {
      const nonce = nonceOf.get(raw)
      if (nonce !== undefined) pending.add(nonce)
      if (!drop(raw)) await chain.wallets.broadcast(raw)
    },
  }
  return { wallets, signed }
}

/** Fast polls on a clock each wait moves on. */
const slowClock = (now: () => number, pass: (ms: number) => void): FaucetOptions => ({
  now,
  sleep: async (ms) => void pass(Math.max(ms, 500)),
  runMs: 270_000,
  workMs: 200_000,
  pollMs: 1,
  receiptMs: 1,
  log: vi.fn(),
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("Faucet", () => {
  it("holds the faucet wallet's lane for a pool rebalance, so no grant sends on its nonce meanwhile", async () => {
    const { faucet, queue, chain } = setup()
    const GRANT_LEASE = "00000000-0000-4000-8000-000000000001"
    await queue.join(CHAIN_ID, { chain: "ethereum", wallet: WALLET, lanes: 1, gas: true })
    const lane = faucet.rebalanceLane("ethereum")!
    await lane.hold()
    expect((await queue.lease(CHAIN_ID, 0, GRANT_LEASE, 1)).state).toBe("busy")
    expect(chain.ethOf(WALLET)).toBe(0n)
    // The grant waiting on the lane was never taken by the hold, and goes out once the run lets go.
    await lane.release()
    await faucet.idle()
    expect(chain.ethOf(WALLET)).toBe(EACH)
    expect((await queue.lease(CHAIN_ID, 0, GRANT_LEASE, 1)).state).toBe("leased")
    await expect(lane.hold()).rejects.toThrow(/grant is being sent/)
  })

  it("never sends a grant on the nonce of a faucet wallet swap still in flight", async () => {
    const chain = world({ stuck: (n) => n === 0 })
    // A rebalance swap broadcast on nonce 0 that no block has yet, its lane hold already lapsed.
    const swap = await chain.wallets.sign(0, { calls: [], nonce: 0, gas: 100_000n })
    await chain.wallets.broadcast(swap.raw)
    const landed = () => chain.sent.some((tx) => tx.hash === swap.hash)
    const signed: number[] = []
    const wallets: FaucetWallets = {
      ...chain.wallets,
      pendingNonce: async (lane) => (await chain.wallets.nonce(lane)) + (lane === 0 && !landed() ? 1 : 0),
      sign: async (lane, tx) => {
        if (lane === 0) signed.push(tx.nonce)
        return chain.wallets.sign(lane, tx)
      },
      // The swap lands before anything the grant sends.
      broadcast: async (raw) => {
        if (!landed()) chain.mineLate(swap.hash)
        return chain.wallets.broadcast(raw)
      },
    }
    const { queue } = testQueue()
    const fast = { pollMs: 1, receiptMs: 1, sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 2))), log: vi.fn() }
    const faucet = new Faucet({ ethereum: grantOptions({ rpc: chain.rpc, wallets }) }, queue, fast)
    expect(await faucet.grant("ethereum", WALLET)).toMatchObject({ ok: true })
    await faucet.idle()
    expect(signed.length).toBeGreaterThan(0)
    expect(signed.every((nonce) => nonce > 0)).toBe(true)
    expect(chain.ethOf(WALLET)).toBe(EACH)
  })

  it("ends a rebalance swap no block takes once its hold lapses, then sends the grants after it", async () => {
    let clock = Date.now()
    const spy = vi.spyOn(Date, "now").mockImplementation(() => clock)
    const chain = world()
    let swap: string | null = null
    const node = pendingNode(chain, (raw) => raw === swap)
    const faucet = new Faucet({ ethereum: grantOptions({ rpc: chain.rpc, wallets: node.wallets }) }, testQueue().queue, slowClock(() => clock, (ms) => (clock += ms)))
    await faucet.grant("ethereum", OTHER)
    await faucet.idle()
    // A run sends a swap no block takes, and stops with the lane still held.
    const nonce = await chain.wallets.nonce(0)
    const lane = faucet.rebalanceLane("ethereum")!
    await lane.hold()
    const signed = await node.wallets.sign(0, { calls: [{ to: OTHER, value: 1n }], nonce, gas: 100_000n })
    swap = signed.raw
    await lane.sent({ hash: signed.hash, nonce })
    await node.wallets.broadcast(signed.raw)
    clock += 100_000
    expect(await faucet.grant("ethereum", WALLET)).toMatchObject({ ok: true })
    await faucet.idle()
    expect(chain.ethOf(WALLET)).toBe(EACH)
    // An empty transaction at a higher fee took the swap's nonce; the grant went out after it.
    const ended = chain.sent.find((tx) => tx.lane === 0 && tx.nonce === nonce)!
    expect([ended.hash !== signed.hash, ended.calls]).toEqual([true, []])
    spy.mockRestore()
  }, 60_000)

  it("ends a setup transaction no block takes on its own nonce, and tops each lane up once", async () => {
    let clock = Date.now()
    const spy = vi.spyOn(Date, "now").mockImplementation(() => clock)
    const chain = world({ stuck: (n) => n === 0 })
    const node = pendingNode(chain)
    const faucet = new Faucet({ ethereum: grantOptions({ rpc: chain.rpc, wallets: node.wallets }) }, testQueue().queue, slowClock(() => clock, (ms) => (clock += ms)))
    expect(await faucet.grant("ethereum", WALLET)).toMatchObject({ ok: true })
    await faucet.idle()
    // The stuck setup, the empty transaction that ended it, then the setup again on the next nonce: never one stacked behind it.
    expect(node.signed.slice(0, 3)).toEqual([0, 0, 1])
    for (const lane of [1, 2, 3, 4]) expect(chain.ethOf(chain.wallets.address(lane))).toBe(parseEther("0.03"))
    expect(chain.ethOf(WALLET)).toBe(EACH)
    spy.mockRestore()
  }, 60_000)

  it("sends the grants a rebalance held back only until its request has to end", async () => {
    const { faucet, queue, chain } = setup()
    await queue.join(CHAIN_ID, { chain: "ethereum", wallet: WALLET, lanes: 1, gas: true })
    const lane = faucet.rebalanceLane("ethereum", { until: Date.now() - 1 })!
    await lane.hold()
    await lane.release()
    await faucet.idle()
    // Past the request's end nothing goes out from it: the grant waits for the next worker.
    expect(chain.ethOf(WALLET)).toBe(0n)
  })

  it("gives a wallet its ETH, tokens, LPs and stake, tells each line as it happens, and never twice", async () => {
    const { chain, faucet } = setup()
    const events: GrantProgress[] = []
    const result = await faucet.grant("ethereum", WALLET.toLowerCase(), (event) => events.push(event))
    expect(result).toMatchObject({ ok: true, existing: false, record: { chain: "ethereum", wallet: WALLET } })
    const steps = stepsOf(result)
    expect(failed(result)).toEqual([])
    expect(steps.every((s) => s.txHash)).toBe(true)
    expect(chain.ethOf(WALLET)).toBe(EACH)
    expect(chain.tokenOf("USDC", WALLET)).toBe(10_000_000n)
    const positions = steps.filter((s) => s.step.endsWith(" LP") || s.step.startsWith("stake "))
    expect(positions.length).toBeGreaterThan(28)
    expect(positionsOf(chain, WALLET)).toBe(positions.length)

    // Every line is named before any is sent, then ends confirmed with its transaction.
    const queued = events.filter((e) => e.phase === "queued").map((e) => e.line)
    expect(new Set(queued)).toEqual(new Set(steps.map((s) => s.step)))
    expect(events.findIndex((e) => e.phase === "confirmed")).toBeGreaterThan(events.findLastIndex((e) => e.phase === "queued"))
    expect(new Set(events.filter((e) => e.phase === "confirmed").map((e) => e.line))).toEqual(new Set(queued))

    await faucet.idle()
    const sent = chain.sent.length
    expect(await faucet.grant("ethereum", WALLET)).toMatchObject({ ok: true, existing: true })
    expect(chain.sent).toHaveLength(sent)
    expect(await faucet.lookup("ethereum", WALLET)).toMatchObject({ wallet: WALLET })
    expect(await faucet.lookup("ethereum", OTHER)).toBeNull()
  })

  it("serves a crowd that arrives at once side by side, each wallet exactly once", async () => {
    const { chain, start } = setup()
    const people = Array.from({ length: 30 }, (_, i) => person(i))
    // Requests land on several servers, and some people click twice.
    const servers = [start(), start(), start()]
    const results = await Promise.all([...people, ...people.slice(0, 5)].map((wallet, i) => servers[i % 3]!.grant("ethereum", wallet)))
    expect(results.every((r) => r.ok && failed(r).length === 0)).toBe(true)
    for (const [i, wallet] of people.entries()) {
      expect(chain.ethOf(wallet)).toBe(EACH)
      const steps = stepsOf(results[i]!)
      expect(positionsOf(chain, wallet)).toBe(steps.filter((s) => s.step.endsWith(" LP") || s.step.startsWith("stake ")).length)
      for (const s of steps.filter((x) => x.step.startsWith("token "))) {
        const symbol = s.step.slice("token ".length) as keyof typeof TOKEN
        expect(chain.tokenOf(symbol, wallet)).toBe(10n * 10n ** (["USDC", "USDT"].includes(symbol) ? 6n : 18n))
      }
    }
    // Many wallets share a transaction, and no lane ever had two on one nonce.
    const lines = results.slice(0, 30).reduce((sum, r) => sum + stepsOf(r).length, 0)
    expect(chain.sent.length).toBeLessThan(lines / 8)
    expect(new Set(chain.sent.map((tx) => `${tx.lane}:${tx.nonce}`)).size).toBe(chain.sent.length)
    expect(new Set(chain.sent.map((tx) => tx.lane)).size).toBe(5)
  }, 60_000)

  it("leaves out a line the chain refuses, with a plain reason, and gives everyone the rest", async () => {
    const { chain, faucet, log } = setup({ refuse: (call) => (call.to === NPM ? "Price slippage check https://node.example/secret-key" : null) })
    const results = await Promise.all([WALLET, OTHER].map((wallet) => faucet.grant("ethereum", wallet)))
    for (const result of results) {
      expect(failed(result).length).toBeGreaterThan(3)
      expect(failed(result).every((s) => s.step.endsWith("Uniswap v3 LP") && s.detail === "The pool refused it")).toBe(true)
      expect(stepsOf(result).filter((s) => !s.failed && s.step.endsWith(" LP")).length).toBeGreaterThan(15)
      expect(JSON.stringify(result)).not.toContain("secret-key")
    }
    expect(chain.ethOf(OTHER)).toBe(EACH)
    expect(log.mock.calls.flat().join(" ")).not.toContain("secret-key")
  })

  it("sends the lines that failed when the wallet asks again, and nothing it already has", async () => {
    let refusing = true
    const { chain, faucet, log } = setup({ refuse: (call) => (refusing && call.to === NPM ? "K" : null) })
    const first = await faucet.grant("ethereum", WALLET)
    const missing = failed(first).map((s) => s.step)
    expect(missing.length).toBeGreaterThan(3)
    // One quiet server line names what is missing; the app asks again in the background.
    const missingLogs = () => log.mock.calls.flat().filter((line) => String(line).includes("still missing"))
    expect(missingLogs()).toEqual([expect.stringContaining(`still missing ${missing.length} (`)])
    refusing = false
    const before = chain.state.made.length
    const events: GrantProgress[] = []
    const again = await faucet.grant("ethereum", WALLET, (event) => events.push(event))
    expect(again).toMatchObject({ ok: true, existing: true })
    expect(failed(again)).toEqual([])
    expect(chain.state.made.length - before).toBe(missing.length)
    expect(chain.ethOf(WALLET)).toBe(EACH)
    expect(events.filter((e) => e.phase === "queued").map((e) => e.line).sort()).toEqual([...missing].sort())
    expect(missingLogs()).toHaveLength(1)
  })

  it("gives no ETH to a wallet that holds enough, tops up one that holds less, and says when it has none", async () => {
    const { chain, faucet } = setup()
    chain.state.eth.set(WALLET, parseEther("1"))
    chain.state.eth.set(OTHER, parseEther("0.002"))
    const [rich, poor] = await Promise.all([WALLET, OTHER].map((wallet) => faucet.grant("ethereum", wallet)))
    const held = stepsOf(rich!).find((s) => s.step === "gas")!
    expect(held).toEqual({ step: "gas", detail: "0.005 ETH already held" })
    expect(chain.ethOf(WALLET)).toBe(parseEther("1"))
    expect(stepsOf(poor!).find((s) => s.step === "gas")?.txHash).toBeDefined()
    expect(chain.ethOf(OTHER)).toBe(EACH)

    const dry = setup({ eth: parseEther("0.121") })
    const broke = await dry.faucet.grant("ethereum", WALLET)
    expect(stepsOf(broke).find((s) => s.step === "gas")).toMatchObject({ failed: true, detail: "Faucet is out of stock" })
    expect(dry.chain.tokenOf("USDC", WALLET)).toBe(10_000_000n)
  })

  it("plans again a batch that reverts once mined, and keeps one whose send was answered with an error", async () => {
    const reverted = setup({ reverts: (n) => n === 2 || n === 4 })
    expect(failed(await reverted.faucet.grant("ethereum", WALLET))).toEqual([])
    expect(reverted.chain.ethOf(WALLET)).toBe(EACH)

    const lost = setup({ answer: (n) => (n % 2 === 1 ? new Error("HTTP request failed. Status: 503") : null) })
    const result = await lost.faucet.grant("ethereum", WALLET)
    expect(failed(result)).toEqual([])
    expect(positionsOf(lost.chain, WALLET)).toBe(stepsOf(result).filter((s) => s.step.endsWith(" LP") || s.step.startsWith("stake ")).length)
  })

  it("follows a transaction a stopped server left behind, and never pays twice for it", async () => {
    for (const lands of [true, false]) {
      let clock = Date.now()
      let stuck = false
      const { chain, start } = setup({ stuck: () => stuck })
      // The lanes are ready, then a server sends a batch no block takes, and stops.
      await start().grant("ethereum", OTHER)
      stuck = true
      const spy = vi.spyOn(Date, "now").mockImplementation(() => clock)
      const settings = { now: () => clock, sleep: async (ms: number) => void (clock += Math.max(ms, 500)), runMs: 5_000, workMs: 5_000 }
      const signs = vi.spyOn(chain.wallets, "sign")
      const gone = start(settings)
      expect(await gone.grant("ethereum", WALLET)).toMatchObject({ ok: false, status: 503 })
      await gone.idle()
      expect(chain.ethOf(WALLET)).toBe(0n)
      const hashes = (await Promise.all(signs.mock.results.map((r) => r.value as Promise<{ hash: string }>))).map((s) => s.hash)
      clock += 200_000
      stuck = false
      // One of them is mined after all, or none ever is.
      if (lands) for (const hash of hashes) chain.mineLate(hash)
      const result = await start({ ...settings, runMs: 270_000, workMs: 200_000 }).grant("ethereum", WALLET)
      expect(result.ok && failed(result)).toEqual([])
      expect(chain.ethOf(WALLET)).toBe(EACH)
      expect(positionsOf(chain, WALLET)).toBe(stepsOf(result).filter((s) => s.step.endsWith(" LP") || s.step.startsWith("stake ")).length)
      spy.mockRestore()
    }
  }, 60_000)

  it("never sends a batch's lines again when its nonce shows used before its receipt does", async () => {
    let clock = Date.now()
    const { chain, start } = setup({ receiptLag: 95 })
    const spy = vi.spyOn(Date, "now").mockImplementation(() => clock)
    const settings = { now: () => clock, sleep: async (ms: number) => void (clock += Math.max(ms, 500)), runMs: 270_000, workMs: 200_000 }
    // A look every 500ms: the full 45s wait sees no receipt, then the nonce is used and the receipt shows soon after.
    const result = await start(settings).grant("ethereum", WALLET)
    expect(result.ok && failed(result)).toEqual([])
    expect(chain.ethOf(WALLET)).toBe(EACH)
    expect(positionsOf(chain, WALLET)).toBe(stepsOf(result).filter((s) => s.step.endsWith(" LP") || s.step.startsWith("stake ")).length)
    spy.mockRestore()
  }, 60_000)

  it("mints one market's LP for a granted wallet (Get LP), and refuses a wallet with no grant", async () => {
    const { chain, faucet } = setup()
    expect(await faucet.grantLp("ethereum", WALLET, "1-1")).toMatchObject({ ok: false, status: 409 })
    await faucet.grant("ethereum", WALLET)
    const result = await faucet.grantLp("ethereum", WALLET, "1-1")
    expect(result).toMatchObject({ ok: true, txHash: expect.any(String) })
    const { call, to } = chain.state.made.at(-1)!
    expect([call.to, to]).toEqual([NPM, WALLET])
    expect(decodeFunctionData({ abi: UNI_NPM, data: call.data! }).args[0].recipient).toBe(WALLET)
    expect(await faucet.grantLp("ethereum", WALLET, "9-9")).toMatchObject({ ok: false, status: 500 })
    expect(await faucet.grantLp("ethereum", WALLET, "x")).toMatchObject({ ok: false, status: 400 })
  })

  it("sets its sending wallets up once: delegated, allowed to draw, with ETH for their fees", async () => {
    const { chain, faucet } = setup()
    await faucet.grant("ethereum", WALLET)
    await faucet.grant("ethereum", OTHER)
    const allowances = chain.sent.flatMap((tx) => (tx.lane === 0 ? tx.calls.filter((c) => c.data?.startsWith(toFunctionSelector("approve(address,uint256)"))) : []))
    expect(allowances).toHaveLength(4 * Object.keys(TOKEN).length)
    for (const lane of [1, 2, 3, 4]) expect(chain.ethOf(chain.wallets.address(lane))).toBe(parseEther("0.03"))
    expect(chain.wallets.address(0)).toBe(SIGNER)
  })

  it("refuses an unknown or unconfigured chain, a bad wallet, the wrong chain, and a chain with no deployment", async () => {
    const { faucet, chain } = setup()
    expect(await faucet.grant("polygon", WALLET)).toMatchObject({ ok: false, status: 400 })
    expect(await faucet.grant("base", WALLET)).toMatchObject({ ok: false, status: 400 })
    expect(await faucet.grant("ethereum", "0x1234")).toMatchObject({ ok: false, status: 400 })
    expect(await setup({ chainId: 1 }).faucet.grant("ethereum", WALLET)).toMatchObject({ ok: false, status: 409, failedStep: "check chain" })
    expect(await setup({}, { manifest: async () => null }).faucet.grant("ethereum", WALLET)).toMatchObject({ ok: false, status: 500, failedStep: "manifest" })
    expect(chain.sent).toEqual([])
  })

  it("answers 503 when the queue cannot be reached, and logs no RPC address", async () => {
    const { queue, start, log } = setup()
    const down: FaucetQueue = { ...queue, join: async () => Promise.reject(new Error("fetch https://node.example/key failed")) }
    expect(await start({}, down).grant("ethereum", WALLET)).toMatchObject({ ok: false, status: 503 })
    expect(log.mock.calls.flat().join(" ")).toContain("<rpc>")
    expect(log.mock.calls.flat().join(" ")).not.toContain("node.example")
  })

  it("tells a new wallet its network had today's funds, naming what refused it, and sends nothing", async () => {
    const { queue, start, chain } = setup()
    const join = vi.fn(async () => ({ state: "full" }) as const)
    expect(await start({}, { ...queue, join }).grant("ethereum", WALLET, undefined, "203.0.113.7")).toMatchObject({ ok: false, status: 429, failedStep: "network" })
    expect(join).toHaveBeenCalledWith(CHAIN_ID, expect.objectContaining({ network: "203.0.113.7", wallet: WALLET }))
    expect(chain.sent).toEqual([])
  })

  it("grants every configured chain in one call: 201, then 200; 500 names a failed chain", async () => {
    const { chain, queue, faucet } = setup()
    expect(await faucet.grantAll(WALLET)).toMatchObject({ status: 201, wallet: WALLET, grants: [{ chain: "ethereum" }], failed: [] })
    expect((await faucet.grantAll(WALLET)).status).toBe(200)
    expect((await faucet.lookupAll(WALLET)).map((g) => g.chain)).toEqual(["ethereum"])
    expect(await faucet.grantAll("nope")).toMatchObject({ status: 400 })
    const both = new Faucet({ ethereum: grantOptions(chain), base: grantOptions(world({ chainId: 1 }), { chainId: 998 }) }, queue, { log: () => undefined })
    expect(await both.grantAll(WALLET)).toMatchObject({ status: 500, grants: [{ chain: "ethereum" }], failed: [{ chain: "base", status: 409, failedStep: "check chain" }] })
  })

  it("answers a record from before as granted, sends nothing for it, and never shows its raw errors", async () => {
    const { chain, convex, faucet } = setup()
    const steps = [{ step: "check chain", detail: "chain 999" }, { step: "gas", detail: "topped up" }, { step: "Loop univ4-loop-USDC-DAI LP", detail: "minted" }]
    const row = { chainId: CHAIN_ID, chain: "ethereum", wallet: WALLET.toLowerCase(), status: "done" as const, claimId: "x", claimedAt: 1, lockedUntil: 1, grantedAt: 1_000, steps }
    const id = await convex.run((ctx) => ctx.db.insert("faucetGrants", row))
    expect(await faucet.grant("ethereum", WALLET)).toMatchObject({ ok: true, existing: true, record: { steps } })
    expect(chain.sent).toEqual([])
    await convex.run((ctx) => ctx.db.patch(id, { steps: [{ step: "Loop LP", detail: "HTTP request failed. Status: 429 URL: https://node.example/key", failed: true }] }))
    expect((await faucet.lookup("ethereum", WALLET))?.steps).toEqual([{ step: "Loop LP", detail: "Network is busy", failed: true }])
  })
})
