import { afterEach, describe, expect, it, vi } from "vitest"
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "../runtime/db"
import { SandboxEngine } from "../runtime/engine"
import { LP_MINT_TARGET_USD } from "../sandbox/transactions"
import { bootEngine, SANDBOX_WALLET } from "../runtime/boot"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"

const NOW = Date.UTC(2026, 11, 7, 12)
const WALLET = "0x0000000000000000000000000000000000000a11"

function engineWith(tables: Record<string, Record<string, unknown>[]>) {
  const indexes: IndexMap = {}
  for (const [table, definition] of Object.entries(schema.tables)) {
    indexes[table] = (definition as { indexes: Record<string, string[]> }).indexes
  }
  const db = new MemoryDatabase(indexes)
  for (const [table, rows] of Object.entries(tables)) for (const row of rows) db.insertRaw(table, row)
  return new SandboxEngine(db, WALLET)
}

const price = (symbol: string, priceUsd: number) => ({ symbol, priceUsd, status: "fresh", updatedAt: NOW, confidence: 1 })
const visual = (symbol: string) => ({ symbol, shortLabel: symbol[0], bgClassName: "", textClassName: "" })
const pool = (slug: string, symbols: [string, string], lpTokenPriceUsd: number) => ({
  slug,
  name: symbols.join(" / "),
  venue: "Uniswap v3",
  category: "v3",
  visuals: symbols.map(visual),
  maxLtvPct: 80,
  pairAprPct: 4,
  lpTokenPriceUsd,
})
const liquid = (assetId: string, symbol: string, amount: number, priceUsd: number) => ({
  wallet: WALLET,
  assetId,
  symbol,
  amount,
  valueUsd: amount * priceUsd,
  state: "available",
  updatedAt: 0,
})

type Balances = {
  liquid: Array<{ assetId: string; amount: number; valueUsd: number }>
  borrow: Array<{ marketId?: string; state: string; valueUsd: number; amount: number }>
}

// C44 (Josue 7 Dec 2026): a wallet with no LP for a pool gets some in place from the Pledge card ("Get LP").
describe("Sandbox Get LP (recordLpMint)", () => {
  afterEach(() => vi.restoreAllMocks())

  const ETH = 2_000
  function wallet(extra: Record<string, Record<string, unknown>[]> = {}) {
    return engineWith({
      tokenPrices: [price("weth", ETH), price("usdc", 1), price("usdt", 1)],
      pools: [pool("weth-usdc", ["WETH", "USDC"], 500), pool("dai-usdc", ["DAI", "USDC"], 2)],
      walletLiquidBalances: [liquid("weth", "WETH", 10, ETH), liquid("usdc", "USDC", 20_000, 1), liquid("usdt", "USDT", 3_000, 1)],
      ...extra,
    })
  }
  const balances = async (engine: SandboxEngine) =>
    (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: WALLET })) as Balances
  const held = (rows: Balances, assetId: string) => rows.liquid.find((row) => row.assetId === assetId)?.amount ?? 0
  const lp = (rows: Balances, marketId: string) =>
    rows.borrow.filter((row) => row.marketId === marketId && row.state === "poolAvailable")

  it("spends half the target from each of the pool's two tokens and credits the same USD as unpledged LP", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = wallet()
    const result = (await engine.runMutation("sandbox/transactions:recordLpMint", {
      wallet: WALLET,
      intentId: "lp-1",
      marketSlug: "weth-usdc",
    })) as { amountUsd: number }
    expect(result.amountUsd).toBeCloseTo(LP_MINT_TARGET_USD)

    const rows = await balances(engine)
    expect(held(rows, "weth")).toBeCloseTo(10 - LP_MINT_TARGET_USD / 2 / ETH)
    expect(held(rows, "usdc")).toBeCloseTo(20_000 - LP_MINT_TARGET_USD / 2)
    expect(held(rows, "usdt")).toBeCloseTo(3_000)
    const [row] = lp(rows, "weth-usdc")
    expect(row?.valueUsd).toBeCloseTo(LP_MINT_TARGET_USD)
    // A real LP token count at the pool's LP price, never USD written into the amount.
    expect(row?.amount).toBeCloseTo(LP_MINT_TARGET_USD / 500)
  })

  it("funds a pool token the Sandbox wallet never holds (DAI) from USDC, then USDT, as a zap", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = wallet({
      walletLiquidBalances: [liquid("usdc", "USDC", 6_000, 1), liquid("usdt", "USDT", 3_000, 1)],
    })
    const result = (await engine.runMutation("sandbox/transactions:recordLpMint", {
      wallet: WALLET,
      intentId: "lp-2",
      marketSlug: "dai-usdc",
    })) as { amountUsd: number }
    // USDC is the pool's own token (half), then the fallback tops up from what USDC has left and USDT.
    expect(result.amountUsd).toBeCloseTo(9_000)
    const rows = await balances(engine)
    expect(held(rows, "usdc")).toBeCloseTo(0)
    expect(held(rows, "usdt")).toBeCloseTo(0)
    expect(lp(rows, "dai-usdc")[0]?.valueUsd).toBeCloseTo(9_000)
  })

  it("is idempotent per intent id: a replay mints nothing more", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = wallet()
    const args = { wallet: WALLET, intentId: "lp-3", marketSlug: "weth-usdc" }
    await engine.runMutation("sandbox/transactions:recordLpMint", args)
    const replay = (await engine.runMutation("sandbox/transactions:recordLpMint", args)) as { idempotent: boolean }
    expect(replay.idempotent).toBe(true)
    const rows = await balances(engine)
    expect(lp(rows, "weth-usdc")[0]?.valueUsd).toBeCloseTo(LP_MINT_TARGET_USD)
    expect(held(rows, "usdc")).toBeCloseTo(20_000 - LP_MINT_TARGET_USD / 2)
  })

  it("refuses a wallet with nothing to fund it, and an unknown pool, moving nothing", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const empty = wallet({ walletLiquidBalances: [] })
    await expect(
      empty.runMutation("sandbox/transactions:recordLpMint", { wallet: WALLET, intentId: "lp-4", marketSlug: "weth-usdc" }),
    ).rejects.toThrow(/INSUFFICIENT_BALANCE/)
    expect(lp(await balances(empty), "weth-usdc")).toHaveLength(0)

    const engine = wallet()
    await expect(
      engine.runMutation("sandbox/transactions:recordLpMint", { wallet: WALLET, intentId: "lp-5", marketSlug: "nope" }),
    ).rejects.toThrow(/INVALID_POOL/)
  })
})

// The Sandbox seeds its pools as "pool" markets, without `pools` rows (7 Dec 2026: Get LP said "Something went wrong"
// on WBTC / USDC because it looked for a `pools` row). Booted from the real seed, the starter wallet gets its LP.
describe("Sandbox Get LP on the real seed", () => {
  it("mints a pool the starter wallet holds no unpledged LP in, from its tokens", async () => {
    const engine = await bootEngine({ seed: seed as never, wallet: SANDBOX_WALLET })
    const slug = "uni-v3-bluechip-wbtc-usdc"
    const unpledged = async () =>
      ((await engine.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })) as Balances).borrow
        .filter((row) => row.marketId === slug && row.state === "poolAvailable")
        .reduce((sum, row) => sum + row.valueUsd, 0)
    expect(await unpledged()).toBe(0)
    const result = (await engine.runMutation("sandbox/transactions:recordLpMint", {
      wallet: SANDBOX_WALLET,
      intentId: "lp-seed",
      marketSlug: slug,
    })) as { amountUsd: number }
    expect(result.amountUsd).toBeCloseTo(LP_MINT_TARGET_USD)
    expect(await unpledged()).toBeCloseTo(LP_MINT_TARGET_USD)
  }, 60_000)
})
