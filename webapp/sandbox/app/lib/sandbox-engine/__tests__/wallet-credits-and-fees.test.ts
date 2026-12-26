import { afterEach, describe, expect, it, vi } from "vitest"
import { lpValueFeeToken } from "@/app/lib/fees/front-end-fee"
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "../runtime/db"
import { SandboxEngine } from "../runtime/engine"

const NOW = Date.UTC(2026, 11, 24, 12)
const YEAR_MS = 365 * 24 * 60 * 60 * 1000
const WALLET = "0x0000000000000000000000000000000000000a11"
const SLUG = "uni-v2-weth-usdt"
const LP_PRICE = 800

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
const usd6 = (usd: number) => String(Math.round(usd * 1_000_000))
const liquidRow = (assetId: string, amount: number, costUsd = 1) => ({
  wallet: WALLET,
  assetId,
  symbol: assetId.toUpperCase(),
  amount,
  valueUsd: amount * costUsd,
  state: "available",
  updatedAt: 0,
})
const lpRow = (state: "poolAvailable" | "collateral", amount: number, unit = LP_PRICE) => ({
  wallet: WALLET,
  marketId: SLUG,
  poolId: SLUG,
  symbol: "WETH/USDT",
  amount,
  valueUsd: amount * unit,
  state,
  updatedAt: 0,
})
const base = {
  tokenPrices: [price("weth", 2_000), price("usdt", 1), price("usdc", 1), price("gho", 1)],
  pools: [
    { slug: SLUG, name: "WETH / USDT", venue: "Uniswap v2", category: "v2", visuals: ["WETH", "USDT"].map(visual), maxLtvPct: 80, pairAprPct: 10, lpTokenPriceUsd: LP_PRICE },
  ],
  markets: [
    { scope: "pool", slug: SLUG, symbol: "WETH/USDT", name: "WETH / USDT", chainId: 1, createdAt: 0, priceUsd: LP_PRICE, supplyApyPct: 10, visuals: ["WETH", "USDT"].map(visual) },
  ],
}

type Balances = {
  liquid: Array<{ assetId: string; amount: number }>
  borrow: Array<{ state: string; amount: number; valueUsd: number }>
}
const balancesOf = async (engine: SandboxEngine) =>
  (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: WALLET })) as Balances
const held = async (engine: SandboxEngine, assetId: string) =>
  (await balancesOf(engine)).liquid.filter((row) => row.assetId === assetId).reduce((sum, row) => sum + row.amount, 0)
const record = (engine: SandboxEngine, args: Record<string, unknown>) =>
  engine.runMutation("sandbox/transactions:recordTransaction", { wallet: WALLET, simulated: true, ...args })
const lpLeg = (tokens: number) => ({
  marketSlug: SLUG,
  collateralShares: String(BigInt(Math.round(tokens * 1e6)) * 10n ** 12n),
  principalTokenAmount: String(BigInt(Math.round(tokens * 1e6)) * 10n ** 12n),
  collateralEnabled: true,
  collateralValueUsd6: usd6(tokens * LP_PRICE),
})
const moveLp = (intentId: string, kind: "deposit" | "withdraw", usd: number, pledged: number, expectedRevision?: number) => ({
  intentId,
  product: "borrow",
  kind,
  marketSlug: SLUG,
  requestedAmountUsd6: usd6(usd),
  executedAmountUsd6: usd6(usd),
  amountUsd: usd,
  ...(expectedRevision === undefined ? {} : { expectedRevision }),
  position: { status: "open", marketSlug: SLUG, spokeId: "uni-v2", collateralValueUsd6: usd6(pledged * LP_PRICE), debtValueUsd6: "0", collateral: [lpLeg(pledged)], debt: [] },
})

afterEach(() => vi.restoreAllMocks())

describe("Collect fees pays the wallet", () => {
  const since = NOW - YEAR_MS / 10
  const id = `${WALLET}:fees:${SLUG}:lp:${since}`
  const engine = () =>
    engineWith({
      ...base,
      walletBorrowBalances: [lpRow("collateral", 10)],
      walletLiquidBalances: [liquidRow("usdt", 100)],
      positions: [{ wallet: WALLET, product: "borrow", marketSlug: SLUG, status: "open", openedAt: since, lastUpdatedAt: since, revision: 1 }],
    })
  const claim = (intentId: string, amountUsd: number, feeUsd?: number) => ({
    intentId,
    product: "borrow",
    kind: "claim",
    marketSlug: SLUG,
    requestedAmountUsd6: usd6(amountUsd),
    executedAmountUsd6: usd6(amountUsd),
    amountUsd,
    ...(feeUsd ? { feeUsd } : {}),
    rewardClaims: [{ rewardPositionId: id, remainingUsd6: "0" }],
  })

  it("in the pool's two tokens, net of the fee, and once", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const sandbox = engine()
    await record(sandbox, claim("claim-1", 80, 0.08))
    expect(await held(sandbox, "usdt")).toBeCloseTo(100 + 39.96, 6)
    expect(await held(sandbox, "weth")).toBeCloseTo(39.96 / 2_000, 9)
    // The same intent again, then a new one on the emptied position: nothing more.
    await record(sandbox, claim("claim-1", 80, 0.08))
    await record(sandbox, claim("claim-2", 80, 0.08))
    expect(await held(sandbox, "usdt")).toBeCloseTo(139.96, 6)
  })

  it("the same with no fee rate stored, as in the app, and other pools keep growing", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const sandbox = engineWith({
      ...base,
      markets: base.markets.map((row) => ({ ...row, supplyApyPct: undefined })),
      walletBorrowBalances: [lpRow("collateral", 10)],
      walletLiquidBalances: [liquidRow("usdt", 100)],
      positions: [{ wallet: WALLET, product: "borrow", marketSlug: SLUG, status: "open", openedAt: since, lastUpdatedAt: since, revision: 1 }],
    })
    const other = { rewardPositionId: `${WALLET}:fees:other-pool:lp:${since}`, remainingUsd6: "310000" }
    const both = (intentId: string) => ({ ...claim(intentId, 80, 0.08), rewardClaims: [other, { rewardPositionId: id, remainingUsd6: "0" }] })
    await record(sandbox, both("claim-a"))
    expect(await held(sandbox, "usdt")).toBeCloseTo(139.96, 6)
    await record(sandbox, both("claim-b"))
    expect(await held(sandbox, "usdt")).toBeCloseTo(139.96, 6)
  })

  it("never more than the position earned, whatever the client says", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const sandbox = engine()
    await record(sandbox, claim("claim-3", 1_000_000))
    const paid = (await held(sandbox, "usdt")) - 100 + (await held(sandbox, "weth")) * 2_000
    // $8,000 pledged at 10% (10.52% compounded) for a tenth of a year.
    expect(paid).toBeGreaterThan(79)
    expect(paid).toBeLessThan(86)
  })
})

describe("Part of a Max pledge removed", () => {
  it("returns LP at the pool's price, and rows stored at $1 a token are priced again", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const sandbox = engineWith({ ...base, walletBorrowBalances: [lpRow("poolAvailable", 10)] })
    const pledged = (await record(sandbox, moveLp("max", "deposit", 8_000, 10))) as { revision: number }
    await record(sandbox, moveLp("part", "withdraw", 3_200, 6, pledged.revision))
    const row = (state: string, rows: Balances["borrow"]) => rows.find((entry) => entry.state === state)!
    const after = (await balancesOf(sandbox)).borrow
    expect(row("poolAvailable", after)).toMatchObject({ amount: 4 })
    expect(row("poolAvailable", after).valueUsd).toBeCloseTo(3_200, 6)
    expect(row("collateral", after).valueUsd).toBeCloseTo(4_800, 6)
  })

  it("half of it reads the same pledged and in the wallet, after the price moved", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    // Held since the LP was worth 10% less than today's market price.
    const sandbox = engineWith({ ...base, walletBorrowBalances: [lpRow("poolAvailable", 10, LP_PRICE * 0.9)] })
    const pledged = (await record(sandbox, moveLp("max", "deposit", 8_000, 10))) as { revision: number }
    await record(sandbox, moveLp("half", "withdraw", 4_000, 5, pledged.revision))
    for (const entry of (await balancesOf(sandbox)).borrow) {
      expect(entry.amount).toBeCloseTo(5, 6)
      expect(entry.valueUsd).toBeCloseTo(4_000, 4)
    }
  })

  it("heals rows an earlier Remove stored at $1", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const sandbox = engineWith({
      ...base,
      walletBorrowBalances: [lpRow("poolAvailable", 4, 1), lpRow("collateral", 6, 1)],
      positions: [{ _id: "p1", wallet: WALLET, product: "borrow", marketSlug: SLUG, status: "open", openedAt: 1, lastUpdatedAt: 1, revision: 1 }],
      positionCollateral: [{ wallet: WALLET, positionId: "p1", ...lpLeg(6), updatedAt: 1 }],
    })
    await record(sandbox, moveLp("more", "withdraw", 800, 5, 1))
    const rows = (await balancesOf(sandbox)).borrow
    expect(rows.find((row) => row.state === "poolAvailable")).toMatchObject({ amount: 5, valueUsd: 4_000 })
    expect(rows.find((row) => row.state === "collateral")).toMatchObject({ amount: 5, valueUsd: 4_000 })
  })
})

describe("A pledge's fee", () => {
  it.each([
    // Bought at $1,000, worth $2,000: charged at today's price.
    ["weth", [liquidRow("weth", 1, 1_000), liquidRow("usdc", 50)]],
    // None of the pool's tokens, USDC or GHO covers it: another token does, never nothing.
    ["link", [liquidRow("usdc", 1), liquidRow("link", 40, 20)]],
  ])("leaves the wallet in %s, as the review shows", async (assetId, rows) => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const sandbox = engineWith({ ...base, walletBorrowBalances: [lpRow("poolAvailable", 10)], walletLiquidBalances: rows })
    const live = rows.map((row) => ({ ...row, valueUsd: row.amount * (row.assetId === "weth" ? 2_000 : row.assetId === "link" ? 20 : 1) }))
    const shown = lpValueFeeToken(live, 8, ["WETH", "USDT"])!
    expect(shown.symbol.toLowerCase()).toBe(assetId)
    await record(sandbox, { ...moveLp("pledge", "deposit", 8_000, 10), feeUsd: 8 })
    for (const row of rows) {
      expect(await held(sandbox, row.assetId)).toBeCloseTo(row.amount - (row.assetId === assetId ? shown.amount : 0), 9)
    }
  })
})

describe("A Sandbox swap's fee", () => {
  it("takes the redeemed discount off, in the quote and in the fill", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const sandbox = engineWith({
      ...base,
      walletLiquidBalances: [liquidRow("usdc", 1_000)],
      sandboxRewards: [{ wallet: WALLET, stateJson: JSON.stringify({ firstLoginAt: NOW - 1_000 }), updatedAt: NOW }],
      sandboxRedemptions: [
        { wallet: WALLET, points: 1_000, bps: 4, startsAt: NOW - 1_000, endsAt: NOW + 1_000 },
        { wallet: WALLET, points: 1_000, bps: 5, startsAt: NOW - 2_000, endsAt: NOW - 1_000 },
      ],
    })
    const quote = await sandbox.runQuery("sandbox/swap:getQuote", { wallet: WALLET, inputAssetId: "usdc", outputAssetId: "usdt", inputAmount: 1_000 })
    expect(quote).toMatchObject({ status: "valid", feeBps: 6 })
    expect(quote.feeAmount).toBeCloseTo(0.6, 9)
    await sandbox.runMutation("sandbox/transactions:recordSwap", {
      wallet: WALLET,
      intentId: "swap-1",
      inputAssetId: "usdc",
      outputAssetId: "usdt",
      inputSymbol: "USDC",
      outputSymbol: "USDT",
      inputAmount: 1_000,
      outputAmount: 1_000,
      amountUsd: 1_000,
      provider: "Sandbox",
      quoteId: "q",
    })
    expect(await held(sandbox, "usdt")).toBeCloseTo(quote.estimatedOutputAmount, 9)
  })
})

describe("A Max borrow", () => {
  // The Sandbox lists no `pools` row: the market's own factor (85%, liquidated at 95%) says what its LP can owe.
  const debtLeg = (debtUsd: number) => [{ assetId: "usdc", baseAssetId: "usdc", debtSharesUsd6: usd6(debtUsd), debtIndexRay: String(10n ** 27n), borrowRateWad: "0", principalBorrowedUsd6: usd6(debtUsd) }]
  let sandbox: SandboxEngine
  const borrow = async (debtUsd: number) => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    sandbox = engineWith({
      ...base,
      pools: [],
      markets: base.markets.map((row) => ({ ...row, maxLtvPct: 85 })),
      walletBorrowBalances: [lpRow("poolAvailable", 10)],
    })
    await record(sandbox, moveLp("pledge", "deposit", 8_000, 10))
    return record(sandbox, {
      intentId: "borrow-max",
      product: "borrow",
      kind: "borrow",
      marketSlug: SLUG,
      requestedAmountUsd6: usd6(debtUsd),
      executedAmountUsd6: usd6(debtUsd),
      amountUsd: debtUsd,
      expectedRevision: 0,
      position: {
        status: "open",
        marketSlug: SLUG,
        spokeId: "uni-v2",
        collateralValueUsd6: usd6(8_000),
        debtValueUsd6: usd6(debtUsd),
        collateral: [lpLeg(10)],
        debt: debtLeg(debtUsd),
      },
    })
  }

  // Max LTV at an 85% factor is 77.2%: $6,176 of the $8,000 pledge, the form's Max.
  it("goes through up to the market's Max LTV", async () => {
    await expect(borrow(6_170)).resolves.toBeTruthy()
  })

  it("is refused past Max LTV with the client's reason, though the health factor stays above 1", async () => {
    await expect(borrow(6_300)).rejects.toThrow(/does not have enough available credit/)
  })

  it("is refused past the liquidation threshold", async () => {
    await expect(borrow(7_700)).rejects.toThrow(/undercollateralized/)
  })

  // The client refuses a removal only at a health factor of 1: 9 LP ($7,200) still back $6,170 at 95% (HF 1.11).
  it("leaves a withdraw past Max LTV to the health factor, as the client does", async () => {
    await borrow(6_170)
    const positions = (await sandbox.runQuery("sandbox/transactions:getPositions", { wallet: WALLET })) as Array<{ marketSlug: string; revision?: number }>
    const revision = positions.find((row) => row.marketSlug === SLUG)?.revision ?? 0
    await expect(
      record(sandbox, {
        intentId: "remove-past-max",
        product: "borrow",
        kind: "withdraw",
        marketSlug: SLUG,
        requestedAmountUsd6: usd6(800),
        executedAmountUsd6: usd6(800),
        amountUsd: 800,
        expectedRevision: revision,
        position: { status: "open", marketSlug: SLUG, spokeId: "uni-v2", collateralValueUsd6: usd6(7_200), debtValueUsd6: usd6(6_170), collateral: [lpLeg(9)], debt: debtLeg(6_170) },
      }),
    ).resolves.toBeTruthy()
  })
})
