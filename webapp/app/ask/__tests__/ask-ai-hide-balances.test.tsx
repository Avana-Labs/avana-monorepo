import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

// Settings → Hide balances: Ask AI's cards and position panel show the wallet's amounts as dots, as Portfolio does.
// Health factors and rates stay readable; public market figures (TVL, prices) are not the wallet's and stay too.
const prefs = vi.hoisted(() => ({ showDollarAmounts: false, pending: false }))
vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useOptionalDisplayPreferences: () => ({ showDollarAmounts: prefs.showDollarAmounts }),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({ useAvanaIdentity: () => ({ walletId: "w" }) }))
vi.mock("@/app/portfolio-2/use-portfolio-figures", () => ({
  usePortfolioFigures: () => ({
    figuresPending: prefs.pending,
    lend: { loaded: true, data: { investments: [{ id: "gho", symbol: "GHO", suppliedUsd: 648_065.94 }] } },
    borrow: {
      loaded: true,
      groups: [{ accounts: [{ accountId: "a", borrowedUsd: 1_200, debts: [{ debtAssetSymbol: "USDC", borrowedUsd: 1_200 }] }] }],
    },
    loops: { rows: [] },
    wallet: { loaded: true, holdings: [{ symbol: "GHO", balance: 10, valueUsd: 10 }] },
    unpledged: { pools: [{ row: { valueUsd: 1_500 } }], borrowUsd: 0 },
    umbrella: { rows: [], totalUsd: 0, loaded: true },
    heroFigures: { netValueUsd: 646_875.94, suppliedUsd: 648_065.94, borrowedUsd: 1_200, lowestHealthFactor: 1.87 },
  }),
}))

import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import { buildFinancialCard } from "../ask-ai-page-client"
import { AskAIPositionContent } from "../components/ask-ai-side-panel"
import { ASK_AI_AMOUNT_MASK } from "../components/ask-ai-financial-result-card"
import { PositionHealthCard } from "@/app/components/position-health-card"

afterEach(() => {
  cleanup()
  prefs.showDollarAmounts = false
  prefs.pending = false
})

const valueOf = (card: ReturnType<typeof buildFinancialCard>, label: string) =>
  card?.metrics.find((metric) => metric.label === label)?.value

describe("Ask AI with Hide balances", () => {
  const capacity = {
    capacity: {
      availableBorrowCapacityUsd: 300_000,
      healthFactor: 1.87,
      totalBorrowedUsd: 1_200,
      borrowCapacityUsd: 301_200,
      collateralValueUsd: 648_065.94,
      currentLtv: 0.0019,
    },
  }

  it("masks the wallet's amounts on a card and keeps its health factor and LTV", () => {
    const card = buildFinancialCard("borrow_capacity", capacity, undefined, { hideAmounts: true })
    expect(valueOf(card, "Collateral")).toBe(ASK_AI_AMOUNT_MASK)
    expect(valueOf(card, "Available to borrow")).toBe(ASK_AI_AMOUNT_MASK)
    expect(valueOf(card, "Health factor")).toBe("1.87")
    expect(valueOf(card, "Current LTV")).toBe("0.19%")
  })

  it("shows the amounts when Hide balances is off", () => {
    const card = buildFinancialCard("borrow_capacity", capacity)
    expect(valueOf(card, "Collateral")).toMatch(/648,065\.94/)
  })

  it("masks an Aave position's money but not a public reserve's rates", () => {
    const positions = buildFinancialCard(
      "aave_positions",
      { data: { summary: { totalCollateralUsd: 648_065.94, healthFactor: 1.87 } } },
      undefined,
      { hideAmounts: true },
    )
    expect(valueOf(positions, "Aave on-chain Collateral")).toBe(ASK_AI_AMOUNT_MASK)
    expect(valueOf(positions, "Aave on-chain Health factor")).toBe("1.87")
    const reserve = buildFinancialCard("aave_reserve", { data: { symbol: "GHO", supplyApyPct: 4.2 } }, undefined, {
      hideAmounts: true,
    })
    expect(valueOf(reserve, "Supply APY")).not.toBe(ASK_AI_AMOUNT_MASK)
  })

  it("shows no figure until every part of the net value has arrived", () => {
    prefs.showDollarAmounts = true
    prefs.pending = true
    render(
      <AvanaIdentityContext.Provider value={{} as never}>
        <AskAIPositionContent />
      </AvanaIdentityContext.Provider>,
    )
    expect(screen.queryByText(/646,875|648,065/)).toBeNull()
    cleanup()
    render(<PositionHealthCard />)
    expect(screen.queryByText(/646,875|648,065/)).toBeNull()
    expect(screen.queryByTestId("position-health-card-hf")).toBeNull()
  })

  it("masks the position panel's figures", () => {
    render(
      <AvanaIdentityContext.Provider value={{} as never}>
        <AskAIPositionContent />
      </AvanaIdentityContext.Provider>,
    )
    expect(screen.queryByText(/648/)).toBeNull()
    expect(screen.getAllByText(ASK_AI_AMOUNT_MASK).length).toBeGreaterThanOrEqual(3)
  })

  // The health card moved to Notifications (Josue, 23 Dec): it masks the same way and keeps the health factor.
  it("masks the health card's figures and keeps its health factor", () => {
    render(<PositionHealthCard />)
    expect(screen.getByTestId("position-health-card-hf")).toHaveTextContent("1.87")
    expect(screen.queryByText(/648/)).toBeNull()
    expect(screen.getAllByText(ASK_AI_AMOUNT_MASK)).toHaveLength(3)
  })

  it("puts the usage card at the top of the right panel", () => {
    render(
      <AvanaIdentityContext.Provider value={{} as never}>
        <AskAIPositionContent quota={{ used: 0, limit: 50, resetsAt: Date.now() + 3_600_000 }} />
      </AvanaIdentityContext.Provider>,
    )
    const panel = screen.getByTestId("ask-ai-position")
    expect(panel.firstElementChild).toContainElement(screen.getByTestId("ask-ai-usage"))
    expect(screen.getByText("50 messages left")).toBeInTheDocument()
    expect(screen.queryByText("Health factor")).toBeNull()
  })
})
