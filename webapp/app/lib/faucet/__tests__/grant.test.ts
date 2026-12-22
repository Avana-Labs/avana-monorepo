import { decodeFunctionData, parseUnits, toFunctionSelector, type Hex } from "viem"
import { describe, expect, it, vi } from "vitest"
import { REAL_ASSET_CHAIN_IDS } from "../chain"
import { failedLines, marketLpLine, marketLpRef, mergeSteps, runGrant, StepFailed, topUpGas, type GrantProgress, type GrantStep } from "../grant"
import { ABI, CHAIN_ID, grantOptions, manifest, NPM, POSM, STAKE_TOKEN, TOKEN, UNI_NPM, WALLET, world, WRAPPER, type Sent } from "./fixtures"

/** A grant against a mocked chain that estimates each send on its mined state, as a node does (fixtures.ts). */

const isPairMint = (tx: Sent) => Boolean(tx.data?.startsWith(toFunctionSelector("mint(address)")))
const failed = (steps: readonly GrantStep[]) => steps.filter((s) => s.failed)
const lps = (steps: readonly GrantStep[]) => steps.filter((s) => s.step.endsWith(" LP"))

describe("runGrant", () => {
  it("gives gas, half the tokens, half of every section's LPs and a stake, all received", async () => {
    const chain = world()
    const events: GrantProgress[] = []
    const steps = await runGrant(grantOptions(chain), WALLET, undefined, (e) => events.push(e))

    expect(failed(steps)).toEqual([])
    expect(steps[1]).toMatchObject({ step: "gas", detail: expect.stringMatching(/^topped up to 0\.005 ETH/) })
    const tokens = steps.filter((s) => s.step.startsWith("token "))
    expect(tokens.length).toBeGreaterThanOrEqual(7)
    expect(tokens.length).toBeLessThan(16)
    expect(tokens.find((s) => s.step === "token USDC")?.detail).toBe("10 USDC (10000000 units) sent")
    expect(lps(steps).length).toBeGreaterThan(28)
    for (const venue of ["Uniswap v2", "Uniswap v3", "Uniswap v4", "Uniswap v4 Loop"]) expect(lps(steps).some((s) => s.step.endsWith(`· ${venue} LP`))).toBe(true)

    // Every line is announced before anything is sent, then ends confirmed.
    const queued = events.filter((e) => e.phase === "queued").map((e) => e.line)
    expect(queued).toEqual(steps.slice(1).map((s) => s.step))
    expect(events.findIndex((e) => e.phase === "sending")).toBeGreaterThan(events.findLastIndex((e) => e.phase === "queued"))
    expect(new Set(events.filter((e) => e.phase === "confirmed").map((e) => e.line))).toEqual(new Set(queued))
    // Nonces run on from the faucet wallet's pending nonce, one per send.
    expect(chain.sent.map((tx) => tx.nonce)).toEqual(chain.sent.map((_, i) => 7 + i))
    expect(chain.sent[0]).toMatchObject({ to: WALLET, value: parseUnits("0.005", 18) })
  })

  // S7-03: a v2 pair refuses to mint before the tokens sent to it are mined ("UniswapV2: INSUFFICIENT_LIQUIDITY_MINTED"
  // on Sepolia), and the faucet sent both in one go: the v2 line failed at once on every first grant.
  it("mints a v2 LP only once its tokens are in the pair, and wraps it for the wallet", async () => {
    const chain = world()
    const steps = await runGrant(grantOptions(chain), WALLET)
    const v2 = steps.filter((s) => s.step.endsWith("Uniswap v2 LP"))
    expect(v2.length).toBeGreaterThanOrEqual(5)
    expect(v2.every((s) => !s.failed && s.txHash)).toBe(true)
    const wraps = chain.sent.filter((tx) => tx.to === WRAPPER).map((tx) => decodeFunctionData({ abi: ABI, data: tx.data! }))
    expect(wraps).toHaveLength(v2.length)
    expect(wraps.every((call) => call.functionName === "wrap" && call.args[2] === WALLET)).toBe(true)
  })

  it("goes on with every other line when some LPs are refused, stuck or revert, each with a plain reason", async () => {
    let v3 = 0
    let v4 = 0
    const stuck = new Set<number>()
    const chain = world({
      refuse: (tx) => (isPairMint(tx) ? new Error("execution reverted: UniswapV2: K https://node.example/secret-key") : tx.to === NPM && v3++ === 0 ? new Error("HTTP request failed. Status: 429") : null),
      stuck: (tx) => (tx.to === POSM && (stuck.has(tx.nonce) || v4++ === 0) ? Boolean(stuck.add(tx.nonce)) : false),
      reverts: (tx) => tx.to === NPM && tx.nonce % 2 === 0,
    })
    const log = vi.fn()
    const events: GrantProgress[] = []
    const steps = await runGrant(grantOptions(chain, { log }), WALLET, undefined, (e) => events.push(e))

    const of = (venue: string) => lps(steps).filter((s) => s.step.endsWith(`· ${venue} LP`))
    expect(of("Uniswap v2").every((s) => s.failed && s.detail === "The pool refused it")).toBe(true)
    expect(of("Uniswap v3").map((s) => s.detail)).toContain("Network is busy")
    expect(of("Uniswap v3").some((s) => !s.failed)).toBe(true)
    const waiting = lps(steps).filter((s) => s.detail === "Still waiting for a block")
    expect(waiting).toHaveLength(1)
    // Its transaction is kept, so a retry looks it up before it sends another.
    expect(waiting[0]!.txHash).toBeDefined()
    expect(lps(steps).filter((s) => !s.failed).length).toBeGreaterThan(10)
    // Gas and tokens are not touched by any of it, and the raw error reaches the server's log only.
    expect(failed(steps).every((s) => s.step.endsWith(" LP"))).toBe(true)
    expect(JSON.stringify([steps, events])).not.toMatch(/secret-key|INSUFFICIENT|429/)
    expect(events.filter((e) => e.phase === "failed").every((e) => e.reason)).toBe(true)
    expect(log).toHaveBeenCalled()
  })

  it("keeps the grant when a token reverts or its stock is short: that line alone fails", async () => {
    const weth = world({ reverts: (tx) => tx.to === TOKEN.USDC })
    const reverted = await runGrant(grantOptions(weth), WALLET)
    expect(reverted.find((s) => s.step === "token USDC")).toMatchObject({ failed: true })
    expect(reverted.filter((s) => s.step.startsWith("token ") && !s.failed).length).toBeGreaterThan(5)

    const short = await runGrant(grantOptions(world({ stock: { GHO: 5 } })), WALLET)
    expect(short.find((s) => s.step === "token GHO")).toMatchObject({ failed: true, detail: "Faucet is out of stock" })
    expect(short.find((s) => s.step === "token USDC")?.failed).toBeUndefined()
  })

  it("counts what earlier lines took from the stock, read once", async () => {
    // 10 USDC for the token line and 1,000 for each LP: a stock of 2,500 covers two USDC LPs.
    const steps = await runGrant(grantOptions(world({ stock: { USDC: 2_500 } }), { umbrella: [] }), WALLET)
    expect(steps.find((s) => s.step === "token USDC")?.failed).toBeUndefined()
    const usdc = lps(steps).filter((s) => /\bUSDC\b/.test(s.step))
    expect(usdc.filter((s) => !s.failed)).toHaveLength(2)
    expect(usdc.filter((s) => s.failed).every((s) => s.detail === "Faucet is out of stock")).toBe(true)
  })

  it("stops sending in time to write its record: what is left reads not sent yet", async () => {
    let at = 0
    const chain = world()
    const slow = { ...chain, minter: { ...chain.minter, send: async (tx: Parameters<typeof chain.minter.send>[0]) => ((at += 5_000), chain.minter.send(tx)) } }
    const steps = await runGrant(grantOptions(slow, { now: () => at, deadline: 140_000 }), WALLET)
    expect(steps.find((s) => s.step === "token USDC")?.failed).toBeUndefined()
    const left = failed(steps)
    expect(left.length).toBeGreaterThan(5)
    expect(left.every((s) => s.detail === "Not sent yet" && !s.txHash)).toBe(true)
    expect(chain.sent.length).toBeLessThanOrEqual(21)
  })

  it("shares one approval between the lines that need it", async () => {
    const chain = world({ approved: false })
    const steps = await runGrant(grantOptions(chain), WALLET)
    expect(failed(steps)).toEqual([])
    const approvals = chain.sent.filter((tx) => tx.data?.startsWith(toFunctionSelector("approve(address,uint256)"))).map((tx) => `${tx.to}${tx.data}`)
    expect(new Set(approvals).size).toBe(approvals.length)
  })

  it("stakes in the Umbrella with the wallet as receiver, never signing for it", async () => {
    const chain = world()
    const steps = await runGrant(grantOptions(chain), WALLET)
    const stake = steps.find((s) => s.step.startsWith("stake "))!
    expect(stake.step).toMatch(/^stake (GHO|USDC)$/)
    expect(stake.detail).toMatch(/^500 (GHO|USDC) \(\d+ units\) staked/)
    const deposits = chain.sent.filter((tx) => tx.to === STAKE_TOKEN).map((tx) => decodeFunctionData({ abi: ABI, data: tx.data! }))
    expect(deposits.map((call) => [call.functionName, call.args![1]])).toEqual([["deposit", WALLET]])
    expect((await runGrant(grantOptions(world(), { umbrella: [] }), WALLET)).some((s) => s.step.startsWith("stake "))).toBe(false)
  })

  it("sends no gas to a wallet that holds enough", async () => {
    const chain = world({ balance: parseUnits("1", 18) })
    const steps = await runGrant(grantOptions(chain), WALLET)
    expect(steps.find((s) => s.step === "gas")?.detail).toBe("0.005 ETH already held")
    expect(chain.sent.some((tx) => tx.value !== undefined)).toBe(false)
  })

  it("refuses a chain other than the app's, and a chain of real assets, before any send", async () => {
    for (const chainId of [CHAIN_ID + 1, ...REAL_ASSET_CHAIN_IDS]) {
      const chain = world({ chainId })
      const failure = await runGrant(grantOptions(chain, chainId === 1 ? { chainId: 1 } : {}), WALLET).catch((e: unknown) => e)
      expect(failure).toBeInstanceOf(StepFailed)
      expect((failure as StepFailed).step).toBe("check chain")
      expect(chain.sent).toEqual([])
    }
  })

  it("fails as a whole only before anything is sent: no deployment, or no gas to send", async () => {
    const none = await runGrant(grantOptions(world(), { manifest: async () => null }), WALLET).catch((e: unknown) => e)
    expect((none as StepFailed).step).toBe("manifest")
    const broke = world({ refuse: (tx) => (tx.value ? new Error("insufficient funds for gas") : null) })
    const gas = await runGrant(grantOptions(broke), WALLET).catch((e: unknown) => e)
    expect((gas as StepFailed).step).toBe("gas")
    expect(broke.sent).toEqual([])
  })
})

describe("re-running failed lines and refilling gas", () => {
  it("runs only the named lines, with no gas, and merges them into the record", async () => {
    const chain = world()
    const steps = await runGrant(grantOptions(chain), WALLET, { lines: ["token USDC"] })
    expect(steps.map((s) => s.step)).toEqual(["check chain", "token USDC"])
    expect(chain.sent).toHaveLength(1)
    const recorded = [
      { step: "check chain", detail: "chain 999" },
      { step: "token USDC", detail: "429", failed: true as const },
      { step: "Loop LP", detail: "429", failed: true as const },
    ]
    expect(failedLines(recorded)).toEqual(["token USDC", "Loop LP"])
    expect(failedLines([{ step: "stake GHO", failed: true }, { step: "gas", failed: true }, { step: "check chain", failed: true }])).toEqual(["stake GHO", "gas"])
    expect(mergeSteps(recorded, steps).map((s) => [s.step, s.failed ?? false])).toEqual([["check chain", false], ["token USDC", false], ["Loop LP", true]])
  })

  it("re-runs the lines of a record from before under their old names", async () => {
    const chain = world()
    const lines = ["Loop LP", "Loop univ4-loop-USDC-DAI LP", "Uniswap v2 LP"]
    const steps = await runGrant(grantOptions(chain), WALLET, { lines })
    expect(steps.slice(1).map((s) => [s.step, s.failed ?? false])).toEqual(lines.map((line) => [line, false]))
  })

  it("never sends again a line whose transaction landed after its grant gave up on it, or is still on its way", async () => {
    const hash = `0x${"ab".repeat(32)}` as Hex
    const line = "USDC / DAI · Uniswap v3 LP"
    const recorded: GrantStep[] = [{ step: line, detail: "Still waiting for a block", txHash: hash, failed: true }]
    const run = async (status: "success" | "pending" | "reverted" | "unknown") => {
      const chain = world()
      const steps = await runGrant(grantOptions({ ...chain, minter: { ...chain.minter, status: async () => status } }), WALLET, { lines: [line], recorded })
      return { step: steps.at(-1)!, sent: chain.sent.length }
    }
    expect(await run("success")).toEqual({ step: { step: line, detail: "sent", txHash: hash }, sent: 0 })
    expect(await run("pending")).toEqual({ step: recorded[0], sent: 0 })
    for (const status of ["reverted", "unknown"] as const) {
      const again = await run(status)
      expect(again.sent).toBe(1)
      expect(again.step.failed).toBeUndefined()
    }
  })

  it("mints the asked market's LP for Get LP: Full range for Full range, inside the band for a Custom one", async () => {
    const list = manifest.markets.filter((m) => m.name === "uni-USDC-DAI-100")
    for (const market of list) {
      const chain = world()
      const line = marketLpLine(`${market.integrationId}-${market.marketId}`)
      const steps = await runGrant(grantOptions(chain), WALLET, { lines: [line] })
      expect(steps.at(-1)).toMatchObject({ step: line, txHash: expect.any(String) })
      const { args } = decodeFunctionData({ abi: UNI_NPM, data: chain.sent.at(-1)!.data! })
      const exact = args[0].tickLower === market.bandLower && args[0].tickUpper === market.bandUpper
      expect(exact).toBe(market.kind === "full-range")
      expect(args[0].tickLower).toBeGreaterThanOrEqual(market.bandLower)
      expect(args[0].tickUpper).toBeLessThanOrEqual(market.bandUpper)
    }
    const unknown = await runGrant(grantOptions(world()), WALLET, { lines: ["Market 9-9 LP"] })
    expect(unknown.at(-1)).toMatchObject({ failed: true, detail: "Not available now" })
  })

  it("tops a wallet below the floor back up to the gas amount, and sends nothing above it", async () => {
    const low = world({ balance: 10n ** 15n })
    expect(await topUpGas(grantOptions(low), WALLET, "0.01", "0.05")).toMatchObject({ step: "gas refill" })
    expect(low.sent).toEqual([{ to: WALLET, value: 5n * 10n ** 16n - 10n ** 15n, nonce: 7 }])
    const high = world({ balance: 2n * 10n ** 16n })
    expect(await topUpGas(grantOptions(high), WALLET, "0.01", "0.05")).toBeNull()
    expect(high.sent).toEqual([])
  })
})

describe("marketLpRef", () => {
  it("reads the market of a one-market LP line and nothing else", () => {
    expect(marketLpRef(marketLpLine("3-105"))).toBe("3-105")
    expect(marketLpRef("Loop LP")).toBeNull()
    expect(marketLpRef("Market 3-105 LP; x")).toBeNull()
  })
})

