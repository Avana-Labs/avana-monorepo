import { afterEach, describe, expect, it, vi } from "vitest"
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "../runtime/db"
import { SandboxEngine } from "../runtime/engine"

const NOW = Date.UTC(2026, 11, 4, 12)
const WALLET = "0x0000000000000000000000000000000000000a11"
const LP = 10n ** 18n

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

type Balances = {
  liquid: Array<{ assetId: string; amount: number; valueUsd: number }>
  borrow: Array<{ marketId?: string; state: string; valueUsd: number; amount: number }>
  multiply: Array<{ marketId?: string; state: string; valueUsd: number }>
}

describe("Sandbox ledger: partial pledge and remove keep the unpledged LP", () => {
  afterEach(() => vi.restoreAllMocks())

  // A $32,330 WBTC/WETH LP held unpledged (LP at $1,000) beside a $50,000 pledge in another pool.
  function lpWallet() {
    return engineWith({
      markets: [
        { scope: "pool", slug: "wbtc-weth", symbol: "WBTC/WETH LP", name: "WBTC/WETH", chainId: 1, createdAt: 0, priceUsd: 1_000 },
        { scope: "pool", slug: "weth-usdc", symbol: "WETH/USDC LP", name: "WETH/USDC", chainId: 1, createdAt: 0, priceUsd: 500 },
      ],
      walletBorrowBalances: [
        { wallet: WALLET, marketId: "wbtc-weth", poolId: "wbtc-weth", symbol: "WBTC/WETH LP", amount: 32.33, valueUsd: 32_330, state: "poolAvailable", updatedAt: 0 },
        { wallet: WALLET, marketId: "weth-usdc", poolId: "weth-usdc", symbol: "WETH/USDC LP", amount: 100, valueUsd: 50_000, state: "collateral", updatedAt: 0 },
      ],
    })
  }

  const pledgeArgs = (intentId: string, kind: "deposit" | "withdraw", amountUsd: number, pledgedLp: number, walletWideUsd: number) => ({
    wallet: WALLET,
    intentId,
    product: "borrow",
    kind,
    marketSlug: "wbtc-weth",
    requestedAmountUsd6: usd6(amountUsd),
    executedAmountUsd6: usd6(amountUsd),
    amountUsd,
    simulated: true,
    position: {
      status: "open",
      marketSlug: "wbtc-weth",
      // What an older client sent: the whole wallet's collateral, not this pool's.
      collateralValueUsd6: usd6(walletWideUsd),
      debtValueUsd6: "0",
      collateral: [
        {
          marketSlug: "wbtc-weth",
          collateralShares: String(BigInt(Math.round(pledgedLp * 1e6)) * (LP / 1_000_000n)),
          principalTokenAmount: String(BigInt(Math.round(pledgedLp * 1e6)) * (LP / 1_000_000n)),
          collateralEnabled: true,
          collateralValueUsd6: usd6(pledgedLp * 1_000),
        },
      ],
      debt: [],
    },
  })

  const poolRows = async (engine: SandboxEngine) => {
    const balances = (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: WALLET })) as Balances
    const rows = balances.borrow.filter((row) => row.marketId === "wbtc-weth")
    return {
      unpledged: rows.filter((row) => row.state === "poolAvailable").reduce((sum, row) => sum + row.valueUsd, 0),
      pledged: rows.filter((row) => row.state === "collateral").reduce((sum, row) => sum + row.valueUsd, 0),
    }
  }

  it("pledging $10,000 of a $32,330 LP leaves $22,330 unpledged", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = lpWallet()
    await engine.runMutation("sandbox/transactions:recordTransaction", pledgeArgs("pledge-1", "deposit", 10_000, 10, 60_000))

    const { unpledged, pledged } = await poolRows(engine)
    expect(unpledged).toBeCloseTo(22_330, 2)
    expect(pledged).toBeCloseTo(10_000, 2)
  })

  it("removing 25% of a pledge returns it to the unpledged LP", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = lpWallet()
    await engine.runMutation("sandbox/transactions:recordTransaction", pledgeArgs("pledge-1", "deposit", 10_000, 10, 60_000))
    const position = (await engine.runQuery("sandbox/transactions:getPositions", { wallet: WALLET })) as Array<{
      marketSlug: string
      revision?: number
    }>
    const revision = position.find((row) => row.marketSlug === "wbtc-weth")?.revision ?? 0
    await engine.runMutation("sandbox/transactions:recordTransaction", {
      ...pledgeArgs("remove-1", "withdraw", 2_500, 7.5, 57_500),
      expectedRevision: revision,
    })

    const { unpledged, pledged } = await poolRows(engine)
    expect(unpledged).toBeCloseTo(24_830, 2)
    expect(pledged).toBeCloseTo(7_500, 2)
  })
})

describe("Sandbox ledger: a Loop's equity returns to the wallet", () => {
  afterEach(() => vi.restoreAllMocks())

  const ETH = 1_545.6
  function ethWallet(extra: Record<string, Record<string, unknown>[]> = {}) {
    return engineWith({
      tokenPrices: [price("eth", ETH), price("usdt", 1)],
      markets: [{ scope: "multiply", slug: "eth-usdt", symbol: "ETH", name: "ETH / USDT", chainId: 1, createdAt: 0, priceUsd: ETH }],
      walletLiquidBalances: [
        { wallet: WALLET, assetId: "eth", symbol: "ETH", amount: 10, valueUsd: 10 * ETH, state: "available", updatedAt: 0 },
      ],
      ...extra,
    })
  }

  const loopArgs = (intentId: string, kind: "multiply" | "deleverage" | "close", equityUsd: number, leverage: number) => {
    const collateralValueUsd = equityUsd * leverage
    const debtValueUsd = collateralValueUsd - equityUsd
    return {
      wallet: WALLET,
      intentId,
      product: "multiply",
      kind,
      marketSlug: "eth-usdt",
      requestedAmountUsd6: usd6(equityUsd),
      executedAmountUsd6: usd6(equityUsd),
      amountUsd: Number(usd6(equityUsd)) / 1_000_000,
      simulated: true,
      position:
        kind === "close"
          ? {
              status: "closed",
              marketSlug: "eth-usdt",
              assetId: "eth",
              collateralAmount: 0,
              collateralValueUsd: 0,
              debtValueUsd: 0,
              multiplier: 1,
              ltv: 0,
              healthFactor: "infinity",
              liquidationPrice: null,
              netApyPct: 0,
            }
          : {
              status: "open",
              marketSlug: "eth-usdt",
              assetId: "eth",
              collateralAmount: collateralValueUsd / ETH,
              collateralValueUsd,
              debtValueUsd,
              multiplier: leverage,
              ltv: debtValueUsd / collateralValueUsd,
              healthFactor: 2,
              liquidationPrice: 900,
              netApyPct: 5,
            },
    }
  }

  const ethHeld = async (engine: SandboxEngine) => {
    const balances = (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: WALLET })) as Balances
    return {
      eth: balances.liquid.find((row) => row.assetId === "eth")?.amount ?? 0,
      parked: balances.multiply.filter((row) => row.state === "available").reduce((sum, row) => sum + row.valueUsd, 0),
    }
  }

  it("closing a $10,000 ETH loop puts the ETH it took back in the wallet", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = ethWallet()
    const opened = await engine.runMutation("sandbox/transactions:recordTransaction", loopArgs("open-1", "multiply", 10_000, 2))
    expect((await ethHeld(engine)).eth).toBeCloseTo(10 - 10_000 / ETH, 6)

    await engine.runMutation("sandbox/transactions:recordTransaction", {
      ...loopArgs("close-1", "close", 10_000, 1),
      expectedRevision: opened.revision,
    })
    const after = await ethHeld(engine)
    expect(after.eth).toBeCloseTo(10, 6)
    expect(after.parked).toBe(0)
  })

  // ETH / USDT: a 73% factor, liquidated at 80%; its Max LTV (72.7%, shown as 72%) is 3.57x, where the Loop quote stops.
  it("opens a loop up to the leverage of its Max LTV and refuses one past it", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    await expect(
      ethWallet().runMutation("sandbox/transactions:recordTransaction", loopArgs("open-max", "multiply", 10_000, 3.57)),
    ).resolves.toBeTruthy()
    await expect(
      ethWallet().runMutation("sandbox/transactions:recordTransaction", loopArgs("open-past", "multiply", 10_000, 3.6)),
    ).rejects.toThrow(/cannot exceed the market's maximum/)
  })

  it("raising an open loop's leverage credits nothing back; a deleverage still returns what it releases", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = ethWallet()
    const opened = await engine.runMutation("sandbox/transactions:recordTransaction", loopArgs("open-3", "multiply", 10_000, 2))
    const heldAfterOpen = (await ethHeld(engine)).eth

    // 2x → 3.5x on its own equity: fees and swap prices leave $9,820 of the $10,000. That $180 is a cost, not cash out.
    const raised = await engine.runMutation("sandbox/transactions:recordTransaction", {
      ...loopArgs("raise-3", "multiply", 9_820, 3.5),
      expectedRevision: opened.revision,
    })
    expect((await ethHeld(engine)).eth).toBeCloseTo(heldAfterOpen, 9)

    // A deleverage hands back the equity it releases, as the engine credits it.
    await engine.runMutation("sandbox/transactions:recordTransaction", {
      ...loopArgs("lower-3", "deleverage", 9_000, 2),
      expectedRevision: raised.revision,
    })
    expect((await ethHeld(engine)).eth).toBeCloseTo(heldAfterOpen + 820 / ETH, 6)
  })

  it("folds equity an older close parked in a Multiply bucket back into the wallet", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW)
    const engine = ethWallet({
      walletMultiplyBalances: [
        { wallet: WALLET, marketId: "eth-usdt", assetId: "eth", symbol: "ETH", amount: 1, valueUsd: ETH, state: "available", updatedAt: 0 },
      ],
    })
    // A $12,000 open is more than the wallet's 10 ETH alone, but not with the parked 1 ETH.
    await engine.runMutation("sandbox/transactions:recordTransaction", loopArgs("open-2", "multiply", 12_000, 2))
    const after = await ethHeld(engine)
    expect(after.eth).toBeCloseTo(11 - 12_000 / ETH, 6)
    expect(after.parked).toBe(0)
  })
})
