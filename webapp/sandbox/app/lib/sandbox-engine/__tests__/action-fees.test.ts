import { afterEach, describe, expect, it, vi } from "vitest"
import { lendDepositMax } from "@/app/lib/action-system/adapters/lend-preview-mapper"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "../runtime/db"
import { SandboxEngine } from "../runtime/engine"

/**
 * F2: the Sandbox ledger takes the Avana fee each review shows. Before, an Earn deposit of 1,000 USDC (review: "You
 * send 1,001 USDC") moved the wallet −1,000.00, a withdrawal of 400 ("You receive 399.6") +400.00, an Umbrella stake
 * and a Loop open took no fee at all.
 */
const NOW = Date.UTC(2026, 11, 22, 12)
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
const usd6 = (usd: number) => String(Math.round(usd * 1_000_000))
const liquidRow = (assetId: string, amount: number, priceUsd = 1) => ({
  wallet: WALLET,
  assetId,
  symbol: assetId.toUpperCase(),
  amount,
  valueUsd: amount * priceUsd,
  state: "available",
  updatedAt: 0,
})

type Balances = { liquid: Array<{ assetId: string; amount: number }> }
const held = async (engine: SandboxEngine, assetId: string) => {
  const balances = (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: WALLET })) as Balances
  return balances.liquid.filter((row) => row.assetId === assetId).reduce((sum, row) => sum + row.amount, 0)
}

describe("F2: Earn deposit and withdraw pay the fee the review shows", () => {
  afterEach(() => vi.restoreAllMocks())

  const lendArgs = (intentId: string, kind: "deposit" | "withdraw", amount: number, suppliedAfter: number) => ({
    wallet: WALLET,
    intentId,
    product: "lend",
    kind,
    marketSlug: "usdc",
    requestedAmountUsd6: usd6(amount),
    executedAmountUsd6: usd6(amount),
    amountUsd: amount,
    tokenAmount: amount,
    feeUsd: amount * 0.001,
    simulated: true,
    position: { status: suppliedAfter > 0 ? "open" : "closed", marketSlug: "usdc", suppliedUsd6: usd6(suppliedAfter), earnedUsd6: "0", supplyApyPct: 0 },
  })

  it("a 1,000 USDC deposit takes 1,001 USDC; a 400 USDC withdrawal returns 399.6", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = engineWith({ tokenPrices: [price("usdc", 1)], walletLiquidBalances: [liquidRow("usdc", 25_000)] })
    const deposited = await engine.runMutation("sandbox/transactions:recordTransaction", lendArgs("dep-1", "deposit", 1_000, 1_000))
    expect(await held(engine, "usdc")).toBeCloseTo(23_999, 6)

    await engine.runMutation("sandbox/transactions:recordTransaction", {
      ...lendArgs("wd-1", "withdraw", 400, 600),
      expectedRevision: deposited.revision,
    })
    expect(await held(engine, "usdc")).toBeCloseTo(24_398.6, 6)
  })

  it("a Max deposit leaves nothing of the token", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const balance = 5_000.123456
    const engine = engineWith({ tokenPrices: [price("usdc", 1)], walletLiquidBalances: [liquidRow("usdc", balance)] })
    const max = lendDepositMax(balance, 1)
    await engine.runMutation("sandbox/transactions:recordTransaction", {
      ...lendArgs("dep-max", "deposit", max, max),
      feeUsd: frontendFeeUsd("supply", max),
    })
    expect(await held(engine, "usdc")).toBe(0)
  })

  it("refuses a deposit the wallet cannot pay the fee on", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = engineWith({ tokenPrices: [price("usdc", 1)], walletLiquidBalances: [liquidRow("usdc", 1_000)] })
    await expect(
      engine.runMutation("sandbox/transactions:recordTransaction", lendArgs("dep-2", "deposit", 1_000, 1_000)),
    ).rejects.toThrow(/INSUFFICIENT_BALANCE/)
  })
})

describe("F2, F4, F14: a Loop open takes the collateral sent and its fee, once", () => {
  afterEach(() => vi.restoreAllMocks())

  const ETH = 2_000
  // $1,000 looped to 3x: the engine borrows $1,992.03 and its swaps add $1,988.04, so the equity lands at $996.01.
  const openArgs = (feeUsd?: number) => ({
    wallet: WALLET,
    intentId: "open-1",
    product: "multiply",
    kind: "multiply",
    marketSlug: "eth-usdt",
    requestedAmountUsd6: usd6(1_000),
    executedAmountUsd6: usd6(1_000),
    amountUsd: 1_000,
    ...(feeUsd ? { feeUsd } : {}),
    simulated: true,
    position: {
      status: "open",
      marketSlug: "eth-usdt",
      assetId: "eth",
      collateralAmount: 2_988.04 / ETH,
      collateralValueUsd: 2_988.04,
      debtValueUsd: 1_992.03,
      multiplier: 2_988.04 / 996.01,
      ltv: 1_992.03 / 2_988.04,
      healthFactor: 1.4,
      liquidationPrice: 1_500,
      netApyPct: 16.3,
    },
  })
  const ethWallet = () =>
    engineWith({
      tokenPrices: [price("eth", ETH), price("usdt", 1)],
      markets: [{ scope: "multiply", slug: "eth-usdt", symbol: "ETH", name: "ETH / USDT", chainId: 1, createdAt: 0, priceUsd: ETH }],
      walletLiquidBalances: [liquidRow("eth", 12.5, ETH)],
    })

  it("debits the $1,000 of ETH the loop sends, not the $996.01 of equity it lands", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = ethWallet()
    await engine.runMutation("sandbox/transactions:recordTransaction", openArgs())
    expect((await held(engine, "eth")) * ETH).toBeCloseTo(25_000 - 1_000, 4)
  })

  it("and the $1.99 fee the review shows, in the same ETH", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = ethWallet()
    await engine.runMutation("sandbox/transactions:recordTransaction", openArgs(1.99))
    expect((await held(engine, "eth")) * ETH).toBeCloseTo(25_000 - 1_000 - 1.99, 4)
  })

  it("takes the fee in another token when the loop spends all of its own, never nothing", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    for (const [assetId, amount, unit] of [["usdt", 50, 1], ["link", 40, 20]] as const) {
      const engine = engineWith({
        tokenPrices: [price("eth", ETH), price("usdt", 1), price("link", 20)],
        markets: [{ scope: "multiply", slug: "eth-usdt", symbol: "ETH", name: "ETH / USDT", chainId: 1, createdAt: 0, priceUsd: ETH }],
        walletLiquidBalances: [liquidRow("eth", 0.5, ETH), liquidRow(assetId, amount, unit)],
      })
      await engine.runMutation("sandbox/transactions:recordTransaction", openArgs(1.99))
      expect(await held(engine, "eth")).toBeCloseTo(0, 9)
      expect(await held(engine, assetId)).toBeCloseTo(amount - 1.99 / unit, 9)
    }
  })

  it("keeps a forged fee within the routers' 25 bps of the debt", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = ethWallet()
    await engine.runMutation("sandbox/transactions:recordTransaction", openArgs(500))
    expect((await held(engine, "eth")) * ETH).toBeCloseTo(25_000 - 1_000 - 1_992.03 * 0.0025, 4)
  })
})

describe("F2: an Umbrella stake pays its fee on top, an unstake out of what it returns", () => {
  afterEach(() => vi.restoreAllMocks())

  it("staking 1,000 USDC at 10 bps takes 1,001 USDC", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = engineWith({ tokenPrices: [price("usdc", 1)], walletLiquidBalances: [liquidRow("usdc", 25_000)] })
    await engine.runMutation("sandbox/umbrella:recordAction", {
      wallet: WALLET,
      intentId: "stake-1",
      kind: "stake",
      marketId: "usdc",
      amount: 1_000,
      feeBps: 10,
    })
    expect(await held(engine, "usdc")).toBeCloseTo(23_999, 6)
  })

  it("refuses a stake the wallet cannot pay the fee on", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = engineWith({ tokenPrices: [price("usdc", 1)], walletLiquidBalances: [liquidRow("usdc", 1_000)] })
    await expect(
      engine.runMutation("sandbox/umbrella:recordAction", {
        wallet: WALLET,
        intentId: "stake-2",
        kind: "stake",
        marketId: "usdc",
        amount: 1_000,
        feeBps: 10,
      }),
    ).rejects.toThrow(/INSUFFICIENT_BALANCE/)
  })
})

// Owner, 24 Dec: "fee in the pool's token". A WETH / USDT pledge read "Avana fee 6.34 USDC" and the ledger took
// USDC, a token the pool does not hold.
describe("F3: a pledge's and a Remove's fee leave the wallet in the pool's own token", () => {
  afterEach(() => vi.restoreAllMocks())

  const visual = (symbol: string) => ({ symbol, shortLabel: symbol[0], bgClassName: "", textClassName: "" })
  const ETH = 2_000
  function wallet(liquid: Record<string, unknown>[]) {
    return engineWith({
      tokenPrices: [price("usdc", 1), price("usdt", 1), price("weth", ETH)],
      markets: [
        { scope: "pool", slug: "weth-usdt", symbol: "WETH/USDT LP", name: "WETH / USDT", chainId: 1, createdAt: 0, priceUsd: 500, visuals: [visual("WETH"), visual("USDT")] },
      ],
      walletLiquidBalances: liquid,
      walletBorrowBalances: [
        { wallet: WALLET, marketId: "weth-usdt", poolId: "weth-usdt", symbol: "WETH/USDT LP", amount: 20, valueUsd: 10_000, state: "poolAvailable", updatedAt: 0 },
      ],
    })
  }
  const pledge = (intentId: string, amountUsd: number) => ({
    wallet: WALLET,
    intentId,
    product: "borrow",
    kind: "deposit",
    marketSlug: "weth-usdt",
    requestedAmountUsd6: usd6(amountUsd),
    executedAmountUsd6: usd6(amountUsd),
    amountUsd,
    feeUsd: 6.34,
    simulated: true,
    position: {
      status: "open",
      marketSlug: "weth-usdt",
      collateralValueUsd6: usd6(amountUsd),
      debtValueUsd6: "0",
      collateral: [
        {
          marketSlug: "weth-usdt",
          collateralShares: String(BigInt(amountUsd / 500) * 10n ** 18n),
          principalTokenAmount: String(BigInt(amountUsd / 500) * 10n ** 18n),
          collateralEnabled: true,
          collateralValueUsd6: usd6(amountUsd),
        },
      ],
      debt: [],
    },
  })

  it("takes the 6.34 fee in USDT, the pool's stable side, and leaves USDC alone", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = wallet([liquidRow("usdc", 25_000), liquidRow("usdt", 25_000), liquidRow("weth", 10, ETH)])
    await engine.runMutation("sandbox/transactions:recordTransaction", pledge("pledge-usdt", 6_000))
    expect(await held(engine, "usdt")).toBeCloseTo(25_000 - 6.34, 6)
    expect(await held(engine, "usdc")).toBeCloseTo(25_000, 6)
    expect(await held(engine, "weth")).toBeCloseTo(10, 9)
  })

  it("with no USDT, takes it in WETH at its price, never USDC", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = wallet([liquidRow("usdc", 25_000), liquidRow("weth", 10, ETH)])
    await engine.runMutation("sandbox/transactions:recordTransaction", pledge("pledge-weth", 6_000))
    expect(await held(engine, "weth")).toBeCloseTo(10 - 6.34 / ETH, 9)
    expect(await held(engine, "usdc")).toBeCloseTo(25_000, 6)
  })
})
