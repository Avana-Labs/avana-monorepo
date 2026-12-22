import { describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({ useLendSessionContext: () => ({}) }))
vi.mock("@/app/lib/prices/token-prices-context", () => ({ useCanonicalPriceFor: () => () => null }))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({ useConvexProductWalletBalances: () => null }))

import type { LendMarket } from "@/app/lib/lend-system/model/types"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"
import { joinDepositableTokens } from "../use-depositable-tokens"

function market(symbol: string, supplyApy: number, rewardsApy = 0): LendMarket {
  return { status: "active", supplyApy, totalApy: supplyApy + rewardsApy, asset: { symbol } } as unknown as LendMarket
}

function row(symbol: string, amount: number, valueUsd: number): DashboardWalletBalanceRow {
  return { symbol, amount, valueUsd, sourceType: "wallet", isLpToken: false, priceUnavailable: false } as never
}

describe("Portfolio's depositable tokens", () => {
  it("keeps a token whose Lend market pays 0% (a fresh test network has no borrowers yet)", () => {
    const tokens = joinDepositableTokens([row("USDC", 25_000, 25_000), row("GHO", 20_000, 20_000)], {
      "sepolia-usdc": market("USDC", 0),
      "sepolia-gho": market("GHO", 0),
    })
    expect(tokens.map((token) => token.symbol)).toEqual(["USDC", "GHO"])
    expect(tokens[0]).toMatchObject({ marketId: "sepolia-usdc", balance: 25_000, apyPct: 0 })
  })

  it("lists the largest yearly earnings first, then the largest value", () => {
    const tokens = joinDepositableTokens(
      [row("USDC", 1_000, 1_000), row("GHO", 5_000, 5_000), row("USDT", 2_000, 2_000)],
      { a: market("USDC", 0.1), b: market("GHO", 0), c: market("USDT", 0) },
    )
    expect(tokens.map((token) => token.symbol)).toEqual(["USDC", "GHO", "USDT"])
  })

  it("still leaves out dust and tokens no live market takes", () => {
    const tokens = joinDepositableTokens([row("USDC", 0.5, 0.5), row("LINK", 10, 100)], { a: market("USDC", 0) })
    expect(tokens).toEqual([])
  })

  it("shows the supply APY My deposits shows, not supply plus rewards (run 7: frxUSD 4.99% vs 5.99%)", () => {
    const [token] = joinDepositableTokens([row("frxUSD", 100, 100)], { "frxusd": market("frxUSD", 0.0499, 0.01) })
    expect(token?.apyPct).toBeCloseTo(4.99, 6)
  })
})
