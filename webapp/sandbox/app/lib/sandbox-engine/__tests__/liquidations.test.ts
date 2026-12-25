import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "../runtime/db"
import { SandboxEngine } from "../runtime/engine"
import { LIQUIDATION_PASS_PATH, planLiquidation, SANDBOX_LIQUIDATOR } from "../sandbox/liquidations"
import { getMultiplyMarketById } from "@sandbox/app/lib/multiply-system/catalog"
import { liquidationThresholdPctFromMaxLtvPct } from "@sandbox/app/lib/borrow-system/liquidation-threshold"

const NOW = Date.UTC(2026, 11, 4, 12)
const WALLET = "0x0000000000000000000000000000000000000a11"
const LP = 10n ** 18n
const usd6 = (usd: number) => String(Math.round(usd * 1_000_000))
const quote = (symbol: string, priceUsd: number) => ({
  symbol,
  priceUsd,
  source: "test",
  status: "fresh" as const,
  confidence: 1,
  updatedAt: NOW,
})

/** A WETH / USDC pool (max LTV 63.5%, liquidation threshold 73.5%) priced from its two tokens. */
const POOL = "weth-usdc"
const MAX_LTV_PCT = 63.5
const LT = liquidationThresholdPctFromMaxLtvPct(MAX_LTV_PCT) / 100
const lpPrice = (ethUsd: number) => 0.5 * ethUsd + 0.5 * 1

/** A wstETH / ETH loop as the catalog lists it. */
const LOOP = "wsteth-eth"

function emptyEngine() {
  const indexes: IndexMap = {}
  for (const [table, definition] of Object.entries(schema.tables)) {
    indexes[table] = (definition as { indexes: Record<string, string[]> }).indexes
  }
  const db = new MemoryDatabase(indexes)
  return { db, engine: new SandboxEngine(db, WALLET) }
}

/** 10 LP pledged in the pool at ETH $2,000 ($10,005) against `debtUsd` of USDC. */
function borrowWallet(debtUsd: number, ethUsd = 2_000) {
  const { db, engine } = emptyEngine()
  db.insertRaw("tokenPrices", quote("eth", ethUsd))
  db.insertRaw("tokenPrices", quote("weth", ethUsd))
  db.insertRaw("tokenPrices", quote("usdc", 1))
  db.insertRaw("markets", {
    scope: "pool",
    slug: POOL,
    symbol: "WETH/USDC",
    name: "WETH / USDC",
    chainId: 1,
    createdAt: 0,
    maxLtvPct: MAX_LTV_PCT,
    priceUsd: lpPrice(ethUsd),
    constituents: [
      { symbol: "WETH", weight: 0.5 },
      { symbol: "USDC", weight: 0.5 },
    ],
  })
  const collateralUsd = 10 * lpPrice(ethUsd)
  const positionId = db.insertRaw("positions", {
    wallet: WALLET,
    product: "borrow",
    marketSlug: POOL,
    status: "open",
    collateralValueUsd6: usd6(collateralUsd),
    debtValueUsd6: usd6(debtUsd),
    openedAt: NOW - 86_400_000,
    lastUpdatedAt: NOW - 86_400_000,
    revision: 3,
  })
  db.insertRaw("positionCollateral", {
    wallet: WALLET,
    positionId,
    marketSlug: POOL,
    collateralShares: String(10n * LP),
    principalTokenAmount: String(10n * LP),
    collateralEnabled: true,
    collateralValueUsd6: usd6(collateralUsd),
    updatedAt: 0,
  })
  db.insertRaw("positionDebt", {
    wallet: WALLET,
    positionId,
    assetId: "uni-v2:usdc",
    baseAssetId: "usdc",
    marketSlug: POOL,
    debtSharesUsd6: usd6(debtUsd),
    debtIndexRay: String(10n ** 27n),
    borrowRateWad: "0",
    principalBorrowedUsd6: usd6(debtUsd),
    updatedAt: 0,
  })
  db.insertRaw("walletBorrowBalances", {
    wallet: WALLET,
    marketId: POOL,
    poolId: POOL,
    symbol: "WETH/USDC LP",
    amount: 10,
    valueUsd: collateralUsd,
    state: "collateral",
    updatedAt: 0,
  })
  db.insertRaw("walletBorrowBalances", {
    wallet: WALLET,
    marketId: POOL,
    assetId: "usdc",
    symbol: "USDC",
    amount: debtUsd,
    valueUsd: debtUsd,
    state: "debt",
    updatedAt: 0,
  })
  return { db, engine, positionId }
}

/** 10 wstETH at `priceUsd` looped to `leverage` (the debt is what the collateral less the equity leaves). */
function loopWallet(priceUsd: number, leverage: number) {
  const { db, engine } = emptyEngine()
  db.insertRaw("tokenPrices", quote("wsteth", priceUsd))
  db.insertRaw("markets", {
    scope: "multiply",
    slug: LOOP,
    symbol: "wstETH",
    name: "wstETH / ETH",
    chainId: 1,
    category: "stable",
    createdAt: 0,
    priceUsd,
  })
  const collateralUsd = 10 * priceUsd
  const debtUsd = collateralUsd * (1 - 1 / leverage)
  const positionId = db.insertRaw("positions", {
    wallet: WALLET,
    product: "multiply",
    marketSlug: LOOP,
    status: "open",
    collateralAmount: 10,
    collateralValueUsd: collateralUsd,
    debtValueUsd: debtUsd,
    multiplier: leverage,
    openedAt: NOW - 86_400_000,
    lastUpdatedAt: NOW - 86_400_000,
    revision: 1,
  })
  for (const state of ["position", "collateral"]) {
    db.insertRaw("walletMultiplyBalances", {
      wallet: WALLET,
      marketId: LOOP,
      assetId: "wsteth",
      symbol: "WSTETH",
      amount: 10,
      valueUsd: collateralUsd,
      state,
      updatedAt: 0,
    })
  }
  db.insertRaw("walletMultiplyBalances", {
    wallet: WALLET,
    marketId: LOOP,
    assetId: "eth",
    symbol: "ETH",
    amount: debtUsd / 2_000,
    valueUsd: debtUsd,
    state: "debt",
    updatedAt: 0,
  })
  return { db, engine, positionId, debtUsd }
}

/** Moves a token's quote and reprices the pools from it, as a live price refresh does. */
async function movePrice(engine: SandboxEngine, symbol: string, priceUsd: number) {
  await engine.runMutation("prices:upsertPrices", { rows: [quote(symbol, priceUsd)] })
  await engine.runMutation("prices:refreshPoolLpPrices", {})
}

const pass = (engine: SandboxEngine) =>
  engine.runMutation(LIQUIDATION_PASS_PATH, { wallet: WALLET }) as Promise<{ liquidated: Array<{ product: string }> }>

const liquidations = async (engine: SandboxEngine) =>
  ((await engine.runQuery("sandbox/transactions:getSessionTransactions", { wallet: WALLET })) as Array<{
    kind: string
    product: string
    amountUsd: number
    status: string
  }>).filter((row) => row.kind === "liquidate")

const stored = (db: MemoryDatabase, table: string) => db.dumpTables([table]).tables[table] ?? []

describe("Sandbox liquidations", () => {
  beforeEach(() => vi.spyOn(Date, "now").mockReturnValue(NOW))
  afterEach(() => vi.restoreAllMocks())

  it("liquidates a Borrow position a price drop pushed below a health factor of 1.00", async () => {
    // $10,005 of LP (liquidation value $7,353.68) against $6,000: health 1.23.
    const { db, engine } = borrowWallet(6_000)
    expect((await pass(engine)).liquidated).toEqual([])

    // ETH $2,000 → $1,500: the LP is worth $7,505, health 0.92.
    await movePrice(engine, "eth", 1_500)
    const collateralUsd = 10 * lpPrice(1_500)
    expect((collateralUsd * LT) / 6_000).toBeLessThan(1)

    expect((await pass(engine)).liquidated).toEqual([{ product: "borrow", marketSlug: POOL }])

    const [debt] = stored(db, "positionDebt")
    const [leg] = stored(db, "positionCollateral")
    const debtLeftUsd = Number(debt!.debtSharesUsd6) / 1e6
    const lpLeft = Number(leg!.collateralShares) / 1e18
    const repaidUsd = 6_000 - debtLeftUsd
    const seizedUsd = (10 - lpLeft) * lpPrice(1_500)
    // Partly liquidated, back to the pool's target health factor (1 / max LTV, 1.57).
    expect(repaidUsd).toBeGreaterThan(0)
    expect(debtLeftUsd).toBeGreaterThan(0)
    expect((lpLeft * lpPrice(1_500) * LT) / debtLeftUsd).toBeCloseTo(1.57, 2)
    // The liquidator takes the repaid debt plus the bonus paid near 1.00 on a volatile pool: 7% x 50%.
    expect(seizedUsd / repaidUsd).toBeCloseTo(1.035, 4)

    const [action] = stored(db, "liquidationActions")
    expect(action).toMatchObject({ wallet: WALLET, liquidatorWallet: SANDBOX_LIQUIDATOR, liquidationBonusBps: 350 })
    expect(Number(action!.repaidUsd6) / 1e6).toBeCloseTo(repaidUsd, 2)
    expect(Number(action!.seizedCollateralUsd6) / 1e6).toBeCloseTo(seizedUsd, 2)

    // The wallet's pledged LP and debt rows keep what is left, and the position moved to a new revision.
    const rows = stored(db, "walletBorrowBalances")
    expect(rows.find((row) => row.state === "collateral")!.amount).toBeCloseTo(lpLeft, 6)
    expect(rows.find((row) => row.state === "debt")!.valueUsd).toBeCloseTo(debtLeftUsd, 2)
    expect(stored(db, "positions")[0]).toMatchObject({ status: "open", revision: 4 })

    const feed = (await engine.runQuery("wallet/notifications:list", { wallet: WALLET })) as Array<{
      kind: string
      title: string
      category: string
    }>
    expect(feed.filter((row) => row.kind === "liquidation")).toEqual([
      expect.objectContaining({ title: "Position liquidated", category: "positions" }),
    ])
  })

  it("liquidates a loop whose collateral price fell below a health factor of 1.00", async () => {
    const market = getMultiplyMarketById(LOOP)!
    const lt = market.risk.liquidationThreshold
    // 10 wstETH at $2,300 looped 8x: health 23,000 x LT / 20,125.
    const { db, engine, debtUsd } = loopWallet(2_300, 8)
    expect((23_000 * lt) / debtUsd).toBeGreaterThan(1)
    expect((await pass(engine)).liquidated).toEqual([])

    await engine.runMutation("prices:upsertPrices", { rows: [quote("wsteth", 2_100)] })
    expect((21_000 * lt) / debtUsd).toBeLessThan(1)
    expect((await pass(engine)).liquidated).toEqual([{ product: "multiply", marketSlug: LOOP }])

    const [position] = stored(db, "positions")
    const repaidUsd = debtUsd - position!.debtValueUsd
    const seizedUsd = (10 - position!.collateralAmount) * 2_100
    expect(repaidUsd).toBeGreaterThan(0)
    // A Stable loop's bonus near 1.00: 5% x 50%.
    expect(seizedUsd / repaidUsd).toBeCloseTo(1.025, 4)
    expect(position!.healthFactor).toBeCloseTo(market.risk.minHealthFactor, 4)
    expect(position).toMatchObject({ status: "open", revision: 2 })
    // At $2,100 the loop ran at 21,000 / (21,000 - debt): the liquidation leaves it far less leveraged.
    expect(position!.multiplier).toBeLessThan(21_000 / (21_000 - debtUsd))

    const balances = stored(db, "walletMultiplyBalances")
    expect(balances.find((row) => row.state === "collateral")!.amount).toBeCloseTo(position!.collateralAmount, 9)
    expect(balances.find((row) => row.state === "debt")!.valueUsd).toBeCloseTo(position!.debtValueUsd, 6)
    expect(await liquidations(engine)).toEqual([
      expect.objectContaining({ product: "multiply", status: "success", amountUsd: repaidUsd }),
    ])
  })

  it("leaves a position at a health factor of 1.0001 alone", async () => {
    const liquidationUsd = 10 * lpPrice(2_000) * LT
    const { db, engine } = borrowWallet(liquidationUsd / 1.0001)
    expect((await pass(engine)).liquidated).toEqual([])
    expect(stored(db, "liquidationActions")).toEqual([])
    expect(await liquidations(engine)).toEqual([])
    expect(stored(db, "positions")[0]).toMatchObject({ status: "open", revision: 3 })
  })

  it("liquidates once: a second pass finds the position healthy and history holds one event", async () => {
    const { db, engine } = borrowWallet(6_000)
    await movePrice(engine, "eth", 1_500)
    await pass(engine)
    const tables = ["positions", "positionCollateral", "positionDebt", "walletBorrowBalances"]
    const afterFirst = JSON.stringify(db.dumpTables(tables).tables)

    expect((await pass(engine)).liquidated).toEqual([])
    expect(JSON.stringify(db.dumpTables(tables).tables)).toBe(afterFirst)
    expect(await liquidations(engine)).toHaveLength(1)
    expect(stored(db, "liquidationActions")).toHaveLength(1)
    expect(stored(db, "walletEvents")).toEqual([expect.objectContaining({ kind: "liquidation", counterparty: SANDBOX_LIQUIDATOR })])
    const activity = (await engine.runQuery("sandbox/transactions:getActivity", { wallet: WALLET })) as Array<{ kind: string }>
    expect(activity.filter((row) => row.kind === "liquidate")).toHaveLength(1)
  })

  it("takes all the collateral and writes off the rest when it cannot cover the debt", async () => {
    const { db, engine } = borrowWallet(6_000)
    // ETH $2,000 → $800: $4,005 of LP against $6,000.
    await movePrice(engine, "eth", 800)
    await pass(engine)
    expect(stored(db, "positionCollateral")).toEqual([])
    expect(stored(db, "positionDebt")).toEqual([])
    expect(stored(db, "positions")[0]).toMatchObject({ status: "closed" })
    const [action] = stored(db, "liquidationActions")
    expect(Number(action!.seizedCollateralUsd6) / 1e6).toBeCloseTo(10 * lpPrice(800), 2)
  })
})

describe("planLiquidation", () => {
  it("repays the debt that restores the target health factor", () => {
    const plan = planLiquidation({ collateralUsd: 10_000, debtUsd: 8_000, liquidationThreshold: 0.75, targetHealthFactor: 1.25, bonus: 0.05 })!
    const collateralLeft = 10_000 - plan.seizeUsd
    const debtLeft = 8_000 - plan.repayUsd
    expect((collateralLeft * 0.75) / debtLeft).toBeCloseTo(1.25, 9)
    expect(plan.healthFactorAfter).toBeCloseTo(1.25, 9)
    expect(plan.bonusUsd).toBeCloseTo(plan.repayUsd * 0.05, 9)
  })

  it("is null at a health factor of 1.00 or above", () => {
    expect(planLiquidation({ collateralUsd: 10_000, debtUsd: 7_500, liquidationThreshold: 0.75, targetHealthFactor: 1.25, bonus: 0.05 })).toBeNull()
    expect(planLiquidation({ collateralUsd: 10_000, debtUsd: 0, liquidationThreshold: 0.75, targetHealthFactor: 1.25, bonus: 0.05 })).toBeNull()
  })
})
