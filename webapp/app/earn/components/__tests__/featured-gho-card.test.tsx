import { describe, expect, it } from "vitest"
import { cleanup, render } from "@testing-library/react"
import { FeaturedGhoCard, ghoSavingsShown } from "../featured-gho-card"
import { buildLendFeaturedGho } from "@/app/lib/lend-system/read-model"
import type { LendMarket } from "@/app/lib/lend-system/model"
import { AvanaIdentityContext, LendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { AvanaIdentity, LendSession } from "@/app/lib/avana-session/avana-sessions-provider"

const market = (overrides: Partial<LendMarket>) =>
  ({
    marketId: "gho-a",
    asset: { symbol: "GHO", name: "GHO", priceUsd: 1 },
    assetPriceUsd: 1,
    supplyApy: 0.0512,
    totalSupplied: 1_000,
    ...overrides,
  }) as LendMarket

describe("Featured GHO card", () => {
  it("features the GHO market with the most supplied, from the live data", () => {
    const gho = buildLendFeaturedGho([
      market({ marketId: "usdc", asset: { symbol: "USDC", name: "USDC", priceUsd: 1 }, totalSuppliedUsd: 9e9 }),
      market({ marketId: "gho-a", totalSuppliedUsd: 1_000 }),
      market({ marketId: "gho-b", totalSuppliedUsd: 2_500_000, supplyApy: 0.04 }),
    ])
    expect(gho).toMatchObject({ marketId: "gho-b", supplyApyPct: 4, suppliedUsd: 2_500_000 })
    expect(gho?.suppliedTokens).toBeTypeOf("number")
    expect(gho?.unitPriceUsd).toBeTypeOf("number")
    expect(buildLendFeaturedGho([market({ asset: { symbol: "USDC", name: "USDC", priceUsd: 1 } })])).toBeNull()
  })

  it("shows the APY, the GHO deposited and a Deposit link to the GHO supply action", () => {
    const { getByText, getAllByRole, getByLabelText, queryByTestId, queryByText } = render(
      <FeaturedGhoCard gho={{ marketId: "sepolia-ethereum-gho", supplyApyPct: 4, suppliedUsd: 2_500_000, riskPremiumApyPct: 0.55 }} />,
    )
    expect(getByLabelText("GHO Savings")).toBeTruthy()
    // The figures name their asset.
    expect(getByText("GHO")).toBeTruthy()
    expect(getByText("4.00%")).toBeTruthy()
    // The APY alone: the green premium stays on the table's rows and the detail page.
    expect(queryByTestId("risk-premium-label")).toBeNull()
    expect(queryByText("+0.55%")).toBeNull()
    // The card's own button from lg; below it the pinned bottom bar's (the phone rule: no buttons in cards).
    const links = getAllByRole("link", { name: "Deposit" })
    expect(links).toHaveLength(2)
    for (const link of links) expect(link.getAttribute("href")).toBe("/earn/sepolia/gho?action=deposit")
    expect(links[0]).toHaveClass("max-lg:hidden", "bg-[#2EBA4A]", "text-white")
    expect(links[1]!.closest("[data-frame='mobile-bar']")).not.toBeNull()
  })

  // The phone bar, as Borrow's and Leverage's: Deposit, then what the wallet can do with what it holds.
  it("adds Withdraw to the phone bar once the wallet holds a deposit", () => {
    const wallet = "0x00000000000000000000000000000000000000aa"
    const held = (amount: number) =>
      render(
        <AvanaIdentityContext.Provider value={{ walletId: wallet } as AvanaIdentity}>
          <LendSessionContext.Provider
            value={
              {
                state: { positions: { a: { walletId: wallet, marketId: "usdc", status: "active", currentSuppliedAmount: amount } } },
              } as unknown as LendSession
            }
          >
            <FeaturedGhoCard gho={{ marketId: "sepolia-ethereum-gho", supplyApyPct: 4, suppliedUsd: 2_500_000 }} />
          </LendSessionContext.Provider>
        </AvanaIdentityContext.Provider>,
      )
    const bar = () => held(0).container.querySelector("[data-frame='mobile-bar']")!
    expect(bar().textContent).not.toContain("Withdraw")
    cleanup()
    const withdraw = held(10).getByRole("link", { name: "Withdraw" })
    expect(withdraw.getAttribute("href")).toBe("/earn/withdraw")
    expect(withdraw.closest("[data-frame='mobile-bar']")).not.toBeNull()
    cleanup()
  })

  it("shows the market's live numbers on every network, the rate the Deposit page shows", () => {
    const live = { marketId: "gho-b", supplyApyPct: 0, suppliedUsd: 20_280_000 }
    expect(ghoSavingsShown(live, "ethereum-sepolia")).toEqual(live)
    expect(ghoSavingsShown(live, "sandbox")).toEqual(live)
    expect(ghoSavingsShown(live, null)).toEqual(live)
  })
})
