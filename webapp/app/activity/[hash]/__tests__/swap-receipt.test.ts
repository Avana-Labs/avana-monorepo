import { describe, expect, it } from "vitest"
import {
  inferLegacyDebtAssetId,
  storedReceiptData,
  swapTransactionToReceiptData,
} from "@/app/lib/transactions/stored-receipt-view"
import type { SwapTransactionRecord } from "@/app/lib/swap-system/quote-types"

// Every stored transaction opens the receipt its action ended on: one small receipt, "<Verb> successful", the action's
// token (a pool's or a Loop's two), the amount row and the hash; no Value, fee, block, date or barcode rows.
describe("swapTransactionToReceiptData", () => {
  it("reads as the swap page's receipt", () => {
    const transaction: SwapTransactionRecord = {
      id: "swap-1",
      walletId: "wallet-1",
      inputAssetId: "eth",
      outputAssetId: "usdc",
      inputAmount: 0.001,
      outputAmount: 1.925,
      minimumOutputAmount: 1.915,
      quoteId: "quote-1",
      provider: "Avana mock router",
      exchangeRate: 1925,
      priceImpactPct: 0.08,
      slippageBps: 50,
      networkFeeUsd: 0.24,
      route: ["ETH", "USDC"],
      swapTransactionHash: "0xswap123",
      status: "confirmed",
      createdAt: 1_700_000_000_000,
      confirmedAt: 1_700_000_001_000,
    }

    expect(swapTransactionToReceiptData(transaction)).toMatchObject({
      title: "Swap successful",
      symbol: "ETH",
      amountRowLabel: "Sold",
      amountLabel: "0.001 ETH",
      rateLabel: "Received",
      rateValue: "1.93 USDC",
      hash: "0xswap123",
      quoteId: "quote-1",
      compact: true,
    })
  })
})

describe("storedReceiptData — a stored swap row (no in-session history)", () => {
  const swapRow = {
    at: 1_700_000_001_000,
    syntheticTxHash: "0xswap123",
    amountUsd: 3.21,
    product: "swap",
    kind: "swap",
    status: "success",
    swapInputSymbol: "ETH",
    swapOutputSymbol: "USDC",
    swapInputAmount: 0.001,
    swapOutputAmount: 1.925,
    swapProvider: "Avana mock router",
    swapQuoteId: "quote-1",
  }

  it("reads Swap successful, Sold and Received, in the small receipt", () => {
    const data = storedReceiptData(swapRow)
    expect(data).toMatchObject({
      title: "Swap successful",
      symbol: "ETH",
      amountRowLabel: "Sold",
      amountLabel: "0.001 ETH",
      rateLabel: "Received",
      rateValue: "1.93 USDC",
      hash: "0xswap123",
      compact: true,
    })
    expect(data.metrics).toBeUndefined()
  })

  it("marks a failed swap failed with its summary", () => {
    const data = storedReceiptData({ ...swapRow, status: "failed", swapOutputAmount: 0 })
    expect(data).toMatchObject({ tone: "failed", statusLabel: "Failed", title: "Swap", description: "Swap did not complete." })
  })
})

describe("storedReceiptData — every other action", () => {
  const baseRow = {
    at: 1_700_000_002_000,
    syntheticTxHash: "sim_lend_abc123",
    amountUsd: 1000,
    product: "lend",
    kind: "deposit",
    status: "success",
    marketSlug: "usdc",
  }
  const prices: Record<string, number> = { USDC: 1, GHO: 1, WETH: 2_000 }
  const priceOf = (symbol: string) => prices[symbol.toUpperCase()]

  it("reads a deposit as Deposit successful with its token and amount", () => {
    expect(storedReceiptData({ ...baseRow, tokenAmount: 1000 }, priceOf)).toMatchObject({
      title: "Deposit successful",
      symbol: "USDC",
      amountRowLabel: "Deposit",
      amountLabel: "1,000.00 USDC",
      compact: true,
    })
  })

  it("turns dollars into the token at today's price when no token amount was stored", () => {
    const data = storedReceiptData({ ...baseRow, kind: "withdraw", assetId: "weth", marketSlug: "weth" }, priceOf)
    expect(data).toMatchObject({ title: "Withdraw successful", symbol: "WETH", amountLabel: "0.50 WETH" })
  })

  // The owner's report (21 Dec): a Loop's receipt showed a grey "USD" circle for "USDC-GHO".
  it("shows a Loop's two tokens, its leverage and Loop successful", () => {
    const data = storedReceiptData(
      { ...baseRow, product: "multiply", kind: "multiply", marketSlug: "usdc-gho", multiplierAfter: 3 },
      priceOf,
    )
    expect(data).toMatchObject({
      title: "Loop successful",
      symbol: "USDC",
      pairSymbol: "GHO",
      amountRowLabel: "Loop",
      marketValue: "USDC / GHO",
    })
    expect(storedReceiptData({ ...baseRow, product: "multiply", kind: "close", marketSlug: "usdc-gho" })).toMatchObject({
      title: "Close successful",
    })
  })

  // Review 22 Dec: a starter Loop's receipt read only "Loop $20,051.59" and its fee.
  it("gives a Loop receipt its pool, the leverage it stored, its debt and date", () => {
    const row = { ...baseRow, amountUsd: 20_051.59, product: "multiply", kind: "multiply", marketSlug: "usdc-gho" }
    const data = storedReceiptData({ ...row, multiplierBefore: 1, multiplierAfter: 1.5 }, priceOf)
    expect(data).toMatchObject({ amountLabel: "$20,051.59", rateLabel: "Leverage", rateValue: "1.50×" })
    const rows = Object.fromEntries((data.receiptRows ?? []).map((entry) => [entry.label, entry.value]))
    expect(rows.Market).toBe("USDC / GHO")
    // A deposit of $20,051.59 at 1.50× borrows half of it.
    expect(rows.Debt).toBe("$10,025.80")
    expect(rows["Transaction date"]).toMatch(/2023/)
    // A loop that added leverage to an open one states no debt it cannot know.
    const more = storedReceiptData({ ...row, multiplierBefore: 1.5, multiplierAfter: 2 }, priceOf)
    expect(more.rateValue).toBe("2.00×")
    expect((more.receiptRows ?? []).map((entry) => entry.label)).not.toContain("Debt")
    // R2#21: a row that stored no leverage states neither leverage nor debt, never the position's leverage of today.
    const unknown = storedReceiptData(row, priceOf)
    expect(unknown.rateLabel).toBeUndefined()
    expect((unknown.receiptRows ?? []).map((entry) => entry.label)).not.toContain("Debt")
  })

  it("names a pledge by its pool's two tokens", () => {
    const data = storedReceiptData({ ...baseRow, product: "borrow", kind: "deposit", marketSlug: "weth-usdc" })
    expect(data).toMatchObject({ title: "Pledge successful", symbol: "WETH", pairSymbol: "USDC" })
  })

  // A6: Borrow's fee claim reads "Collect fees", as in Activity; Umbrella's and Rewards' claims keep "Claim".
  it("names a Borrow fee claim Collect fees and keeps Umbrella's Claim", () => {
    expect(storedReceiptData({ ...baseRow, product: "borrow", kind: "claim", marketSlug: "weth-usdc" }).title).toBe(
      "Collect fees successful",
    )
    expect(storedReceiptData({ ...baseRow, product: "umbrella", kind: "claim", assetId: "gho", marketSlug: "gho" }, priceOf)).toMatchObject({
      title: "Claim successful",
      symbol: "GHO",
      amountLabel: "1,000.00 GHO",
    })
  })

  it("reads an Umbrella mirror row by its kind, and a cooldown as started", () => {
    const { product: _product, ...mirror } = baseRow
    expect(storedReceiptData({ ...mirror, kind: "umbrella_startCooldown", marketSlug: "gho" }, priceOf)).toMatchObject({
      title: "Cooldown started",
      symbol: "GHO",
    })
  })

  it("reads a redemption as Redeem successful with its discount", () => {
    const data = storedReceiptData({
      ...baseRow,
      product: "rewards",
      kind: "redeem",
      marketSlug: null,
      redeemPoints: 1_000,
      redeemBps: 2,
      redeemEndsAt: Date.UTC(2027, 0, 20),
    })
    expect(data).toMatchObject({
      title: "Redeem successful",
      amountLabel: "1,000 AVA",
      rateLabel: "Fee discount",
      rateValue: "2 bps off",
    })
  })

  // Review 23 Dec (R3#3, R3#4): a Pledge receipt had no Avana fee row, a Cooldown's read "You received 2,500.00 GHO".
  it("gives every kind the wallet and fee rows its own receipt showed", () => {
    const pledge = storedReceiptData({ ...baseRow, product: "borrow", kind: "deposit", marketSlug: "weth-usdc" })
    expect(pledge).toMatchObject({ walletSends: "WETH / USDC LP ($1,000.00)", platformFeeUsd: 1 })
    const remove = storedReceiptData({ ...baseRow, product: "borrow", kind: "withdraw", marketSlug: "weth-usdc" })
    expect(remove).toMatchObject({ walletReceives: "WETH / USDC LP ($1,000.00)", platformFeeUsd: 1 })
    const collect = storedReceiptData({ ...baseRow, product: "borrow", kind: "claim", marketSlug: "weth-usdc" })
    expect(collect).toMatchObject({ walletReceives: "$999.00", platformFeeUsd: 1 })
    const umbrellaClaim = storedReceiptData({ ...baseRow, product: "umbrella", kind: "claim", assetId: "gho", marketSlug: "gho" }, priceOf)
    expect(umbrellaClaim).toMatchObject({ walletReceives: "999.00 GHO", platformFeeUsd: 1 })
    const { product: _product, ...mirror } = baseRow
    for (const kind of ["umbrella_startCooldown", "umbrella_slash"]) {
      const data = storedReceiptData({ ...mirror, kind, amountUsd: 2_500, marketSlug: "gho", assetId: "gho" }, priceOf)
      expect(data.walletReceives).toBeUndefined()
      expect(data.walletSends).toBeUndefined()
      expect(data.platformFeeUsd).toBe(0)
    }
    const liquidation = storedReceiptData({ ...baseRow, product: "borrow", kind: "liquidate", marketSlug: "weth-usdc" })
    expect(liquidation.walletReceives).toBeUndefined()
    expect(liquidation.platformFeeUsd).toBe(0)
    expect(storedReceiptData({ ...baseRow, product: "rewards", kind: "claim", marketSlug: null })).toMatchObject({
      amountLabel: "1,000 AVA",
      walletReceives: "1,000 AVA",
      platformFeeUsd: 0,
    })
    // A loop's fee is on the debt it moves: $1,000 at 3× borrows $2,000; a close from 3× repays $2,000.
    const loop = { ...baseRow, product: "multiply", marketSlug: "usdc-gho" }
    expect(storedReceiptData({ ...loop, kind: "multiply", multiplierAfter: 3 }).platformFeeUsd).toBe(2)
    expect(storedReceiptData({ ...loop, kind: "close", multiplierBefore: 3 }).platformFeeUsd).toBe(2)
  })

  it("recovers the debt asset for legacy borrow and repay receipts", () => {
    const legacy = { product: "borrow", kind: "repay", marketSlug: "aero-slipstream-bluechip-cbbtc-usdc" }
    expect(inferLegacyDebtAssetId(legacy)).toBe("usdc")
    expect(storedReceiptData({ ...baseRow, ...legacy }, priceOf)).toMatchObject({
      title: "Repay successful",
      symbol: "USDC",
      amountLabel: "1,000.00 USDC",
    })
    expect(inferLegacyDebtAssetId({ ...legacy, kind: "deposit" })).toBeUndefined()
  })
})
