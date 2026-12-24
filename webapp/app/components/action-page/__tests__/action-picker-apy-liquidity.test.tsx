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

// Josue, 24 Dec 2026: Deposit lists what the wallet holds (its amount over its value, the largest first), as pro.aave.com
// does; Borrow, where nothing is held yet, keeps the APY over "$X liquidity" (23 Dec), with no green premium beside it.
describe("action pickers: what you hold, or the APY over the liquidity", () => {
  it("Deposit lists only what the wallet holds, its amount over its value, the largest first", () => {
    const items = lendDepositSelectItems(lendSession, WALLET)
    expect(items.map((item) => [item.symbol, item.trailingLabel, item.trailingSublabel])).toEqual([
      ["GHO", "250.00 GHO", "$250.00"],
      ["USDC", "10.00 USDC", "$10.00"],
    ])
    const state = { ...lendSession.state, walletBalances: { [WALLET]: { gho: 0, usdc: 10 } } }
    const empty = { ...lendSession, state } as unknown as typeof lendSession
    expect(lendDepositSelectItems(empty, WALLET).map((item) => item.symbol)).toEqual(["USDC"])
  })

  it("Borrow lists the asset's base APY over its own liquidity, the premium left to the review", () => {
    const items = borrowSelectItemsForMarket(borrowSession, "pool-1", WALLET)
    expect(items).toHaveLength(1)
    const [item] = items
    expect(item!.trailingLabel).toMatch(APY)
    expect(item!.trailingSublabel).toBe("$45.80M liquidity")
    // No green "+X%" beside the rate, and never "available" (the position's room) in the liquidity's place.
    expect(item).not.toHaveProperty("trailingAccent")
    expect(JSON.stringify(item)).not.toMatch(/\+\d/)
  })

  it.each(["ready", "guest"] as const)(
    "draws the top figure in the foreground and the one under it muted, nothing green, for a %s viewer",
    (access) => {
      const items = [
        ...lendDepositSelectItems(lendSession, WALLET),
        ...borrowSelectItemsForMarket(borrowSession, "pool-1", WALLET),
      ]
      const { container } = renderPicker(items, access)
      const rows = trailing(container).filter((figures) => figures.length > 0)
      // A guest has no wallet: what it would hold is left out, never "$0.00".
      expect(rows).toHaveLength(access === "ready" ? 3 : 1)
      for (const [top, under] of rows) {
        expect(top!.className.split(" ")).toContain("text-foreground")
        expect(under!.className.split(" ")).toContain("text-muted-foreground")
      }
      expect(container.querySelector('[class*="text-success"], [class*="apy-positive"], [class*="green"]')).toBeNull()
      expect(screen.queryByTestId("risk-premium-label")).toBeNull()
    },
  )
})
