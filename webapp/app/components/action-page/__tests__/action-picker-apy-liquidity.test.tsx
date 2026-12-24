import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionSelectStage } from "@/app/components/action-page/action-select-stage"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"
import { lendDepositSelectItems } from "@/app/lib/action-system/resolve-lend-context"
import { borrowSelectItemsForMarket } from "@/app/lib/action-system/resolve-borrow-context"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

afterEach(cleanup)

const WALLET = "0x00000000000000000000000000000000000000aa"

/** Two Earn markets the wallet holds, one with a risk premium on top of its base APY. */
const lendSession = {
  state: {
    markets: {
      gho: {
        marketId: "gho",
        asset: { name: "Gho Token", symbol: "GHO" },
        supplyApy: 0.0345,
        riskPremiumApy: 0.012,
        availableLiquidityUsd: 12_340_000,
        availableLiquidity: 12_340_000,
        assetPriceUsd: 1,
      },
      usdc: {
        marketId: "usdc",
        asset: { name: "USD Coin", symbol: "USDC" },
        supplyApy: 0.021,
        riskPremiumApy: null,
        availableLiquidityUsd: 870_000,
        availableLiquidity: 870_000,
        assetPriceUsd: 1,
      },
    },
    walletBalances: { [WALLET]: { gho: 250, usdc: 10 } },
    positions: {},
  },
} as unknown as Parameters<typeof lendDepositSelectItems>[0]

/** A Spoke's borrowable GHO with a collateral risk premium: the premium belongs to the review, not the picker. */
const borrowAsset = { id: "core:gho", name: "Gho Token", symbol: "GHO", borrowApr: 4.8, riskPremiumAprPct: 1.4 }
const borrowSession = {
  state: {
    assets: { "core:gho": { spokeId: "core", contextLabel: "", snapshot: { availableLiquidityUsd6: 45_800_000_000_000n } } },
    markets: {},
    accounts: {},
  },
  borrowableAssets: [borrowAsset],
  getBorrowableAssetsForMarket: () => [borrowAsset],
  marketSummaries: [],
  collateralPools: [],
} as unknown as Parameters<typeof borrowSelectItemsForMarket>[0]

const APY = /^\d+(?:\.\d+)?% APY$/
const LIQUIDITY = /^\$\d+(?:\.\d+)?[KMB]? liquidity$/

function renderPicker(items: Parameters<typeof ActionSelectStage>[0]["items"], access: TransactAccess = "ready") {
  return render(
    <TransactAccessContext.Provider value={access}>
      <ActionSelectStage items={items} onSelect={() => {}} />
    </TransactAccessContext.Provider>,
  )
}

/** Each row's right-hand figures, top to bottom, with their classes. */
function trailing(container: HTMLElement) {
  return Array.from(container.querySelectorAll("button.group")).map((row) => {
    const figures = row.querySelector(".text-right")
    return Array.from(figures?.children ?? []).map((line) => ({ text: line.textContent, className: line.className }))
  })
}

// Josue, 23 Dec 2026: every action's picker reads the same two lines on the right, the APY on top and "$X liquidity"
// under it, with no green premium beside the rate and no wallet balance or position room in their place.
describe("action pickers: APY over liquidity, no green", () => {
  it("Deposit lists each market's base APY over its liquidity", () => {
    const items = lendDepositSelectItems(lendSession, WALLET)
    // The base APY (3.45% less its 1.20% premium), as the Earn row headlines it; the premium is not folded in.
    expect(items.map((item) => [item.trailingLabel, item.trailingSublabel])).toEqual([
      ["2.25% APY", "$12.34M liquidity"],
      ["2.10% APY", "$870.00K liquidity"],
    ])
    for (const item of items) {
      expect(item.trailingLabel).toMatch(APY)
      expect(item.trailingSublabel).toMatch(LIQUIDITY)
      expect(item.marketFigures).toBe(true)
    }
  })

  it("Borrow lists the asset's base APY over its own liquidity, the premium left to the review", () => {
    const items = borrowSelectItemsForMarket(borrowSession, "pool-1", WALLET)
    expect(items).toHaveLength(1)
    const [item] = items
    expect(item!.trailingLabel).toMatch(APY)
    expect(item!.trailingSublabel).toMatch(LIQUIDITY)
    expect(item!.trailingSublabel).toBe("$45.80M liquidity")
    // No green "+X%" beside the rate, and never "available" (the position's room) in the liquidity's place.
    expect(item).not.toHaveProperty("trailingAccent")
    expect(JSON.stringify(item)).not.toMatch(/\+\d/)
    expect(item!.trailingSublabel).not.toMatch(/available/i)
  })

  it.each(["ready", "guest"] as const)("draws the APY on top in the foreground and the liquidity under it, muted, for a %s viewer", (access) => {
    const items = [
      ...lendDepositSelectItems(lendSession, WALLET),
      ...borrowSelectItemsForMarket(borrowSession, "pool-1", WALLET),
    ]
    const { container } = renderPicker(items, access)
    const rows = trailing(container)
    expect(rows).toHaveLength(3)
    for (const [rate, liquidity] of rows) {
      expect(rate!.text).toMatch(APY)
      expect(rate!.className.split(" ")).toContain("text-foreground")
      expect(liquidity!.text).toMatch(LIQUIDITY)
      expect(liquidity!.className.split(" ")).toContain("text-muted-foreground")
    }
    // Nothing green in the list: no success or APY-positive colour, no risk-premium label.
    expect(container.querySelector('[class*="text-success"], [class*="apy-positive"], [class*="green"]')).toBeNull()
    expect(screen.queryByTestId("risk-premium-label")).toBeNull()
  })
})
