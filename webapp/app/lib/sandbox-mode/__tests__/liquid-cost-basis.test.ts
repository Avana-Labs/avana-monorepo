/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from "vitest"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import { bootEngine } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import type { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import { computeSwapQuoteMath } from "@sandbox/app/lib/sandbox-engine/sandbox/swapQuoteEngine"
import { liquidCostAfterMove } from "@sandbox/app/lib/sandbox-engine/wallet/balances"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"

/**
 * M31: a swap into a token the wallet already held kept the row's first cost per unit, so every later buy was booked
 * at the old price and the Wallet tab's P/L ignored it. Tokens in now average in at the price paid:
 * (held × cost per unit + received × price paid) / new amount. Tokens out keep the cost per unit.
 */

type LiquidRow = { assetId: string; amount: number; valueUsd: number }

let engine: SandboxEngine
let intent = 0

/** Each engine test starts from a new starter wallet. */
async function bootStarterWallet() {
  engine = await bootEngine({ seed: seed as never, wallet: SANDBOX_WALLET })
}

async function liquid(assetId: string): Promise<LiquidRow> {
  const buckets = (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })) as any
  return (buckets.liquid as LiquidRow[]).find((row) => row.assetId === assetId) ?? { assetId, amount: 0, valueUsd: 0 }
}

const unitCost = (row: LiquidRow) => row.valueUsd / row.amount

/** The oracle the engine prices swaps and payouts at, set to known quotes (lowercase symbol → USD). */
async function setPrices(prices: Record<string, number>) {
  const now = Date.now()
  await engine.runMutation("prices:upsertPrices", {
    rows: Object.entries(prices).map(([symbol, priceUsd]) => ({
      symbol,
      llamaId: `test:${symbol}`,
      priceUsd,
      confidence: 1,
      source: "test",
      fetchedAt: now,
      status: "fresh",
      updatedAt: now,
    })),
  })
}

/** Swaps `inputAmount` of one token for another at `prices`; returns what the engine executes (its own math). */
async function swap(input: string, output: string, inputAmount: number, prices: Record<string, number>) {
  await setPrices(prices)
  await engine.runMutation("sandbox/transactions:recordSwap", {
    wallet: SANDBOX_WALLET,
    intentId: `m31-swap-${++intent}`,
    inputAssetId: input,
    outputAssetId: output,
    inputSymbol: input.toUpperCase(),
    outputSymbol: output.toUpperCase(),
    inputAmount,
    // The engine recomputes the output and its USD from the oracle.
    outputAmount: 1,
    amountUsd: 0,
  })
  const math = computeSwapQuoteMath({
    inputAmount,
    inputPriceUsd: prices[input] ?? 0,
    outputPriceUsd: prices[output] ?? 0,
    slippageBps: 50,
  })
  return { received: math.estimatedOutputAmount, paidUsd: math.amountUsd }
}

/** The weighted average the row should hold after buying `received` tokens for `paidUsd`. */
function averaged(before: LiquidRow, received: number, paidUsd: number) {
  return (before.amount * unitCost(before) + received * (paidUsd / received)) / (before.amount + received)
}

describe("Sandbox liquid cost basis: swaps", () => {
  beforeEach(bootStarterWallet, 60_000)

  it("averages a buy at a higher price into the held cost per unit", async () => {
    const link = await liquid("link")
    const usdc = await liquid("usdc")
    const { received, paidUsd } = await swap("usdc", "link", 1_000, { usdc: 1, link: 12 })
    const after = await liquid("link")
    expect(after.amount).toBeCloseTo(link.amount + received, 9)
    expect(after.valueUsd).toBeCloseTo(link.valueUsd + paidUsd, 6)
    expect(unitCost(after)).toBeCloseTo(averaged(link, received, paidUsd), 9)
    // Up from the starter cost, below what this buy paid.
    expect(unitCost(after)).toBeGreaterThan(unitCost(link))
    expect(unitCost(after)).toBeLessThan(paidUsd / received)
    // The USDC spent leaves USDC's cost per unit as it was.
    const usdcAfter = await liquid("usdc")
    expect(usdcAfter.amount).toBeCloseTo(usdc.amount - 1_000, 9)
    expect(unitCost(usdcAfter)).toBeCloseTo(unitCost(usdc), 9)
  })

  it("averages a buy at a lower price into the held cost per unit", async () => {
    const link = await liquid("link")
    const { received, paidUsd } = await swap("usdc", "link", 1_000, { usdc: 1, link: 6 })
    const after = await liquid("link")
    expect(after.valueUsd).toBeCloseTo(link.valueUsd + paidUsd, 6)
    expect(unitCost(after)).toBeCloseTo(averaged(link, received, paidUsd), 9)
    expect(unitCost(after)).toBeLessThan(unitCost(link))
    expect(unitCost(after)).toBeGreaterThan(paidUsd / received)
  })

  it("keeps the cost per unit through a partial sell, then averages the next buy", async () => {
    const link = await liquid("link")
    await swap("link", "usdc", link.amount / 2, { usdc: 1, link: 12 })
    const sold = await liquid("link")
    expect(sold.amount).toBeCloseTo(link.amount / 2, 9)
    expect(unitCost(sold)).toBeCloseTo(unitCost(link), 9)

    const { received, paidUsd } = await swap("usdc", "link", 500, { usdc: 1, link: 7 })
    const bought = await liquid("link")
    expect(bought.valueUsd).toBeCloseTo(sold.valueUsd + paidUsd, 6)
    expect(unitCost(bought)).toBeCloseTo(averaged(sold, received, paidUsd), 9)
  })

  it("costs a first buy at the price the swap paid", async () => {
    const aave = await liquid("aave")
    await swap("aave", "usdc", aave.amount, { usdc: 1, aave: 100 })
    expect((await liquid("aave")).amount).toBeCloseTo(0, 9)

    const { received, paidUsd } = await swap("usdc", "aave", 600, { usdc: 1, aave: 120 })
    const bought = await liquid("aave")
    expect(bought.amount).toBeCloseTo(received, 9)
    expect(bought.valueUsd).toBeCloseTo(paidUsd, 6)
    // $600 for 4.98 AAVE: the $120 quote plus the swap's fee and price impact.
    expect(unitCost(bought)).toBeCloseTo(paidUsd / received, 9)
    expect(unitCost(bought)).toBeGreaterThan(120)
  })
})

describe("Sandbox liquid cost basis: other inflows and outflows", () => {
  beforeEach(bootStarterWallet, 60_000)

  it("averages a Lend withdraw in at its price, and a deposit keeps the cost per unit", async () => {
    const buckets = (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })) as any
    const held = new Set((buckets.liquid as LiquidRow[]).map((row) => row.assetId))
    const supply = (buckets.lend as Array<{ marketId: string; symbol: string; amount: number; state: string }>).find(
      (row) => row.state === "deposited" && held.has(row.symbol.toLowerCase()) && row.amount > 0,
    )
    expect(supply).toBeDefined()
    const assetId = supply?.symbol.toLowerCase() ?? ""
    const before = await liquid(assetId)
    // Priced a quarter above the wallet's cost, so a re-price would show.
    const priceUsd = unitCost(before) * 1.25
    await setPrices({ [assetId]: priceUsd })
    const lendMove = async (kind: "withdraw" | "deposit", tokens: number) => {
      const amountUsd = Math.round(tokens * priceUsd * 1_000_000) / 1_000_000
      const usd6 = String(Math.round(amountUsd * 1_000_000))
      await engine.runMutation("sandbox/transactions:recordTransaction", {
        wallet: SANDBOX_WALLET,
        intentId: `m31-lend-${++intent}`,
        product: "lend",
        kind,
        marketSlug: supply?.marketId,
        assetId,
        requestedAmountUsd6: usd6,
        executedAmountUsd6: usd6,
        amountUsd,
        tokenAmount: tokens,
      })
      return amountUsd
    }

    const tokens = (supply?.amount ?? 0) / 10
    const paidUsd = await lendMove("withdraw", tokens)
    const withdrawn = await liquid(assetId)
    expect(withdrawn.amount).toBeCloseTo(before.amount + tokens, 6)
    expect(withdrawn.valueUsd).toBeCloseTo(before.valueUsd + paidUsd, 4)
    // Not the whole balance re-priced at the withdraw's price.
    expect(withdrawn.valueUsd).toBeLessThan(withdrawn.amount * priceUsd - 1)

    await lendMove("deposit", tokens / 2)
    const deposited = await liquid(assetId)
    expect(deposited.amount).toBeCloseTo(withdrawn.amount - tokens / 2, 6)
    expect(unitCost(deposited)).toBeCloseTo(unitCost(withdrawn), 9)
  })

  it("averages an Umbrella reward payout in, and a stake keeps the cost per unit", async () => {
    const gho = await liquid("gho")
    await setPrices({ gho: 1.05 })
    const umbrella = (kind: "claim" | "stake", amount: number) =>
      engine.runMutation("sandbox/umbrella:recordAction", {
        wallet: SANDBOX_WALLET,
        intentId: `m31-umbrella-${++intent}`,
        kind,
        marketId: "gho",
        amount,
      })

    // The seeded GHO stake has earned rewards to claim.
    await umbrella("claim", 0)
    const paid = await liquid("gho")
    const received = paid.amount - gho.amount
    expect(received).toBeGreaterThan(10)
    // GHO is valued at its oracle's fixed $1.00 (23 Dec), whatever its market price: the payout comes in at $1.00.
    expect(paid.valueUsd).toBeCloseTo(gho.valueUsd + received * 1, 6)
    // Not the whole balance re-priced at $1.05.
    expect(paid.valueUsd).toBeLessThan(paid.amount * 1.05 - 100)

    await umbrella("stake", 1_000)
    const staked = await liquid("gho")
    expect(staked.amount).toBeCloseTo(paid.amount - 1_000, 9)
    expect(unitCost(staked)).toBeCloseTo(unitCost(paid), 9)
  })
})

describe("liquidCostAfterMove", () => {
  it("weighs held and new tokens by amount, keeps the cost per unit on the way out", () => {
    const held = { amount: 10, valueUsd: 1_000 }
    expect(liquidCostAfterMove(held, 5, 130)).toBeCloseTo(1_650, 9)
    expect(liquidCostAfterMove(held, 10, 70)).toBeCloseTo(1_700, 9)
    expect(liquidCostAfterMove(held, -4, 130)).toBeCloseTo(600, 9)
    expect(liquidCostAfterMove(held, -10, 130)).toBe(0)
    // A first buy, and held tokens with no cost recorded, cost the entry price.
    expect(liquidCostAfterMove(undefined, 2, 50)).toBeCloseTo(100, 9)
    expect(liquidCostAfterMove({ amount: 3, valueUsd: 0 }, 1, 40)).toBeCloseTo(160, 9)
    // Without an entry price, new tokens take the held cost per unit.
    expect(liquidCostAfterMove(held, 2, undefined)).toBeCloseTo(1_200, 9)
  })
})
