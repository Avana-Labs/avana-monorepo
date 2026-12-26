import { describe, expect, it } from "vitest"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import { walletHoldingOf } from "../repay-wallet-balance"

const row = (assetId: string, amount: number, extra: Partial<UserAssetBalance> = {}): UserAssetBalance => ({
  id: `w:${assetId}:liquid`,
  walletId: "w",
  assetId,
  amount,
  sourceType: "wallet",
  ...extra,
})

describe("walletHoldingOf", () => {
  it("finds a catalog token row for a market debt id by its symbol", () => {
    const rows = [row("gho", 10_297.5), row("usdc", 40)]
    expect(walletHoldingOf(rows, "sepolia-uniswap-v4-stable-ethereum-gho", "GHO")).toBe(10_297.5)
  })

  it("matches the asset id first", () => {
    expect(walletHoldingOf([row("gho", 5), row("usdc", 7)], "gho", "USDC")).toBe(5)
  })

  it("matches the last part of a chain-scoped id", () => {
    expect(walletHoldingOf([row("0xabc", 3)], "11155111:0xabc", undefined)).toBe(3)
  })

  it("uses a row's own symbol for tokens outside the catalog", () => {
    expect(walletHoldingOf([row("xgho", 2, { symbol: "XGHO" })], "market-xgho", "xgho")).toBe(2)
  })

  it("leaves out pledged and LP rows", () => {
    const rows = [row("gho", 4, { sourceType: "borrow_collateral_unpledged" as UserAssetBalance["sourceType"] })]
    expect(walletHoldingOf(rows, "market-gho", "GHO")).toBe(0)
  })

  it("is zero when nothing matches", () => {
    expect(walletHoldingOf([row("usdc", 9)], "market-gho", "GHO")).toBe(0)
  })
})
