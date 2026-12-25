import { describe, expect, it } from "vitest"
import { buildDashboardWalletBalanceRows, getUserSwapBalances, type UserAssetBalance } from "@/app/lib/swap-system"

const balances: UserAssetBalance[] = [
  { id: "wallet-eth", walletId: "w1", assetId: "eth", amount: 2, sourceType: "wallet" },
  { id: "lend-usdc", walletId: "w1", assetId: "usdc", amount: 1000, sourceType: "lend_deposited" },
  { id: "wallet-lp", walletId: "w1", assetId: "eth-usdc-lp", amount: 4, sourceType: "wallet" },
  { id: "locked-eth", walletId: "w1", assetId: "eth", amount: 3, sourceType: "protocol_locked" },
  { id: "wallet-link", walletId: "w2", assetId: "link", amount: 9, sourceType: "wallet" },
]

describe("swap wallet balance classification", () => {
  it("scopes raw balances to the selected wallet", () => {
    expect(getUserSwapBalances("w1", balances).map((row) => row.id)).toEqual([
      "wallet-eth",
      "lend-usdc",
      "wallet-lp",
      "locked-eth",
    ])
  })

  it("shows LP wallet balances but marks them unswappable", () => {
    const lp = buildDashboardWalletBalanceRows({ walletId: "w1", balances }).find((row) => row.id === "wallet-lp")

    expect(lp).toMatchObject({
      isLpToken: true,
      swappable: false,
      restrictionReason: "ineligible_lp_token",
    })
  })

  it("merges duplicate product rows and drops empty rows for dashboard display", () => {
    const rows = buildDashboardWalletBalanceRows({
      walletId: "w1",
      balances: [
        {
          id: "available-lp",
          walletId: "w1",
          assetId: "eth-usdc-lp",
          amount: 5.6,
          valueUsd: 700,
          sourceType: "borrow_collateral_unpledged",
        },
        {
          id: "zero-lp",
          walletId: "w1",
          assetId: "eth-usdc-lp",
          amount: 0,
          valueUsd: 0,
          sourceType: "borrow_collateral_unpledged",
        },
        {
          id: "more-lp",
          walletId: "w1",
          assetId: "eth-usdc-lp",
          amount: 0.8,
          valueUsd: 100,
          sourceType: "borrow_collateral_unpledged",
        },
      ],
    })

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      assetId: "eth-usdc-lp",
      valueUsd: 800,
    })
    expect(rows[0]?.amount).toBeCloseTo(6.4, 6)
  })

  // anvil-qa F-052: with the WETH/USD feed at 0, "Ether 6.4335 ETH $0.00" and the WETH/USDC LP at "$0.00".
  it("marks a held token or LP nothing prices as price-unavailable instead of valuing it at $0", () => {
    const rows = buildDashboardWalletBalanceRows({
      walletId: "w1",
      balances: [
        { id: "wallet-eth", walletId: "w1", assetId: "eth", amount: 6.4335, sourceType: "wallet" },
        {
          id: "wallet-lp",
          walletId: "w1",
          assetId: "eth-usdc-lp",
          amount: 4,
          valueUsd: 0,
          unitPriceUsd: 0,
          sourceType: "wallet",
        },
        { id: "wallet-usdc", walletId: "w1", assetId: "usdc", amount: 50, sourceType: "wallet" },
      ],
      priceFor: (symbol) => (symbol === "USDC" ? 1 : undefined),
    })
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]))
    expect(byId["wallet-eth"]).toMatchObject({ priceUnavailable: true, valueUsd: 0 })
    expect(byId["wallet-lp"]).toMatchObject({ priceUnavailable: true })
    expect(byId["wallet-usdc"]).toMatchObject({ valueUsd: 50 })
    expect(byId["wallet-usdc"]!.priceUnavailable).toBeUndefined()

    const priced = buildDashboardWalletBalanceRows({
      walletId: "w1",
      balances: [{ id: "wallet-eth", walletId: "w1", assetId: "eth", amount: 2, sourceType: "wallet" }],
      priceFor: () => 3_000,
    })
    expect(priced[0]).toMatchObject({ valueUsd: 6_000 })
    expect(priced[0]!.priceUnavailable).toBeUndefined()
  })
})
