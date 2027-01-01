import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const lend = vi.hoisted(() => ({ markets: {} as Record<string, unknown> }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }), usePathname: () => "/ask" }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/avana-session/avana-sessions-context")>()),
  useLendSessionContextOptional: () => ({ state: { markets: lend.markets } }),
}))

import { actionPagePath } from "@/app/lib/action-system/contracts"
import { umbrellaTabPath } from "@/app/lib/umbrella/tab-param"
import { buildFinancialCard } from "../ask-ai-page-client"
import { swapFromAsk } from "../ask-ai-holding-links"
import { AskAIFinancialResultCard } from "../components/ask-ai-financial-result-card"

const RETURN = { return: "/ask" }

// One holding of every kind the read lists, as the portfolio tool returns them.
const payload = {
  simulated: true,
  totals: { netValueUsd: 20_000, totalDebtUsd: 1_000 },
  lowestHealthFactor: 1.8,
  lend: [{ symbol: "GHO", amount: 5_000, valueUsd: 5_000, apyPct: 4.06, riskPremiumPct: 0.99 }],
  borrow: [
    { symbol: "WETH / USDC", valueUsd: 8_000, state: "collateral", venue: "Uniswap v3", marketId: "pool-weth-usdc" },
    { symbol: "USDC", owed: "1,000.5 USDC", valueUsd: 1_000.5, state: "debt", borrowApyPct: 5.5, venue: "Uniswap v3", marketId: "pool-weth-usdc", assetId: "usdc" },
  ],
  loops: [{ pair: "Blue-chip Leverage · WETH / GHO", collateralUsd: 3_000, debtUsd: 1_000, leverage: 3, borrowApyPct: 6.1, marketId: "loop-weth-gho" }],
  umbrella: [{ symbol: "GHO", amount: 100, valueUsd: 100 }],
  liquid: [{ symbol: "USDT", amount: 250, valueUsd: 250 }],
  unpledgedLps: [{ pair: "USDC / GHO", venue: "Uniswap v3", marketId: "pool-usdc-gho", valueUsd: 2_000 }],
  unpledgedLpTotals: { count: 3, valueUsd: 2_600 },
}

const mockPhone = (phone: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query.includes("max-width: 767"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  lend.markets = {}
})

describe("the holdings card's rows", () => {
  const card = buildFinancialCard("portfolio", payload, "What do I hold?")!
  const rowOf = (name: string, type?: string) => card.rows!.find((row) => row.cells[0] === name && (!type || row.cells[1] === type))!

  it("read as the Portfolio's tables: Asset with its kind, APY, Balance, Value", () => {
    expect(card.columns).toEqual(["Asset", "Type", "APY", "Balance", "Value"])
    expect(rowOf("GHO", "Earn").cells).toEqual(["GHO", "Earn", "4.06%", "5,000.00 GHO", "$5,000.00"])
    expect(rowOf("USDC").cells).toEqual(["USDC", "Debt", "5.50%", "1,000.50 USDC", "-$1,000.50"])
    expect(rowOf("GHO", "Umbrella").cells[3]).toBe("100.00 stkGHO")
    expect(rowOf("USDT").cells[3]).toBe("250.00 USDT")
    // No token amount for an LP: a dash, never "0.00".
    expect(rowOf("WETH / USDC").cells[3]).toBe("—")
    expect(rowOf("USDC / GHO").cells[3]).toBe("—")
  })

  it("never gives a loop its borrow APY as its own", () => {
    expect(rowOf("Blue-chip Leverage · WETH / GHO").cells[2]).toBe("—")
  })

  it("carry the button the Portfolio's row for each holding shows, to the same action", () => {
    expect(rowOf("GHO", "Earn").button).toMatchObject({ label: "Deposit", href: actionPagePath("lend", "deposit", { market: "GHO", ...RETURN }) })
    expect(rowOf("GHO", "Earn").href).toBe(actionPagePath("lend", "withdraw", { market: "GHO", ...RETURN }))
    expect(rowOf("WETH / USDC").button).toMatchObject({ label: "Borrow", href: actionPagePath("borrow", "borrow", { market: "pool-weth-usdc", ...RETURN }) })
    // The account owes USDC, so its ⋯ repays that debt.
    expect(rowOf("WETH / USDC").button?.menu?.[0]).toMatchObject({ label: "Repay", href: actionPagePath("borrow", "repay", { market: "pool-weth-usdc", asset: "usdc", ...RETURN }) })
    expect(rowOf("USDC").button).toMatchObject({ label: "Repay", href: actionPagePath("borrow", "repay", { market: "pool-weth-usdc", asset: "usdc", ...RETURN }) })
    expect(rowOf("Blue-chip Leverage · WETH / GHO").button).toMatchObject({ label: "Leverage", href: actionPagePath("loop", "loop", { market: "loop-weth-gho", ...RETURN }) })
    expect(rowOf("GHO", "Umbrella").button).toMatchObject({ label: "Unstake", href: umbrellaTabPath("unstake", "GHO") })
    expect(rowOf("USDT").button).toMatchObject({ label: "Swap", href: swapFromAsk("USDT") })
    expect(rowOf("USDC / GHO").button).toMatchObject({ label: "Pledge", href: actionPagePath("borrow", "supply", { market: "pool-usdc-gho", ...RETURN }) })
  })

  it("send the LPs the card leaves out to the Portfolio's Wallet tab, with no button", () => {
    const more = rowOf("2 more LPs")
    expect(more.href).toBe("/portfolio?tab=wallet")
    expect(more.button).toBeUndefined()
  })

  it("hide a balance with Hide balances on, as the Portfolio does", () => {
    const hidden = buildFinancialCard("portfolio", payload, "What do I hold?", { hideAmounts: true })!
    expect(hidden.rows!.find((row) => row.cells[0] === "USDT")?.cells[3]).toBe("••••")
  })
})

describe("the holdings card on screen", () => {
  const card = buildFinancialCard("portfolio", payload, "What do I hold?")!

  it("draws the Portfolio's table with a button on each row, and keeps the card's title and figures", () => {
    mockPhone(false)
    render(<AskAIFinancialResultCard result={card} />)
    expect(screen.getByTestId("ask-ai-result-title")).toHaveTextContent("Your Sandbox portfolio")
    expect(screen.getAllByTestId("ask-ai-stat").map((stat) => stat.textContent)).toEqual(["Net value$20,000.00", "Borrowed$1,000.00", "Health factor1.80"])
    const table = screen.getByTestId("ask-ai-holdings")
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Asset", "APY", "Balance", "Value", "Quick actions"])
    expect(screen.getAllByTestId("ask-ai-holding-button").map((button) => button.textContent)).toEqual([
      "Deposit",
      "Borrow",
      "Repay",
      "Leverage",
      "Unstake",
      "Swap",
      "Pledge",
    ])
    expect(screen.getByText("Collateral · Uniswap v3")).toBeInTheDocument()
    // A loop leads with its pair; its kind and leverage make the grey line.
    expect(screen.getByText("Blue-chip Leverage · 3.00×")).toBeInTheDocument()
    expect(screen.getByTestId("risk-premium-label")).toHaveTextContent("+0.99%")
  })

  it("on a phone, as the Portfolio's: no buttons, each row its action's link", () => {
    mockPhone(true)
    render(<AskAIFinancialResultCard result={card} />)
    expect(screen.queryByTestId("ask-ai-holding-button")).toBeNull()
    const rows = screen.getAllByTestId("ask-ai-result-row")
    expect(rows).toHaveLength(card.rows!.length)
    expect(within(rows[0]!).getByRole("link")).toHaveAttribute("href", actionPagePath("lend", "withdraw", { market: "GHO", ...RETURN }))
  })

  it("on a phone, draws a pool as its two tokens one above the other, whole, with no grey line under them", () => {
    mockPhone(true)
    render(<AskAIFinancialResultCard result={card} />)
    const pairs = screen.getAllByTestId("ask-ai-holding-pair")
    expect(pairs.length).toBeGreaterThan(0)
    for (const pair of pairs) expect(pair.children).toHaveLength(2)
    expect(screen.queryByText("Collateral · Uniswap v3")).toBeNull()
  })

  it("gives a wallet token Earn takes its Earn APY, and its row deposits it, as the Wallet tab", () => {
    mockPhone(false)
    lend.markets = { "usdt-core": { status: "active", asset: { symbol: "USDT" }, supplyApy: 0.0512, riskPremiumApy: null } }
    render(<AskAIFinancialResultCard result={card} />)
    const usdt = screen.getAllByTestId("ask-ai-result-row").find((row) => row.textContent?.includes("250.00 USDT"))!
    expect(usdt).toHaveTextContent("5.12%")
    expect(within(usdt).getAllByRole("link")[0]).toHaveAttribute("href", actionPagePath("lend", "deposit", { market: "usdt-core", ...RETURN }))
    // Its button still swaps.
    expect(within(usdt).getByTestId("ask-ai-holding-button")).toHaveTextContent("Swap")
  })
})
