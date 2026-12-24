import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ActionSummary } from "@/app/components/action-page/action-metrics"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { FIT_ROOT_ATTRIBUTE } from "@/app/components/action-page/use-fits-screen"
import { fitMaxLevel, fitVisibility } from "@/app/lib/action-system/summary-visibility"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"

/**
 * Josue, 23 Dec: "Bring back Show more across every single action. The title is here, everything stops here; if it
 * doesn't fit, Show more. When I click Next the title is cut off: it scrolls by itself."
 */

const rows: ActionMetricRow[] = [
  { id: "review-collateral", label: "Total collateral", value: "$1,000 → $2,543", before: "$1,000", after: "$2,543" },
  { id: "review-debt", label: "Debt", value: "0 → 1,547 USDT", before: "0", after: "1,547 USDT" },
  { id: "net-apy", label: "Net APY", value: "4.6% → 28.9%" },
  { id: "hf", label: "Projected health factor", value: "1.32" },
  { id: "execution-cost", label: "Execution cost (one-time)", value: "$2.74" },
  { id: "wallet-sends", label: "You send", value: "0.65 ETH" },
  { id: "summary-fee", label: "Avana fee", value: "$1.55" },
  { id: "summary-network-cost", label: "Network cost", value: "~ $4.00" },
  { id: "ltv", label: "LTV", value: "0% → 60%", priority: "detail" },
  { id: "borrowing-power", label: "Borrowing power", value: "$730 → $320", priority: "detail" },
  { id: "swap-fee-apr", label: "Swap fee APY", value: "41.6%", priority: "detail" },
  { id: "borrow-apy", label: "Borrow APY", value: "3.69%", priority: "detail" },
]
const listed = rows.filter((row) => row.id !== "hf")
const labels = (list: readonly ActionMetricRow[]) => list.map((row) => row.label)

describe("fitVisibility: the fold follows the room on screen", () => {
  it("shows every row flat, in order, when the review fits", () => {
    expect(fitVisibility(listed, { level: 0 })).toEqual({ shown: listed, hidden: [], toggle: false, healthAsRow: false })
  })

  it("folds the detail rows and Execution cost first, keeping the changes, the wallet rows and the costs", () => {
    const { shown, hidden, toggle } = fitVisibility(listed, { level: 1 })
    expect(toggle).toBe(true)
    expect(labels(shown)).toEqual(["Total collateral", "Debt", "Net APY", "You send", "Avana fee", "Network cost"])
    expect(labels(hidden)).toEqual(["Execution cost (one-time)", "LTV", "Borrowing power", "Swap fee APY", "Borrow APY"])
  })

  it("then folds the other key rows from the bottom up; the wallet and cost rows never fold", () => {
    expect(labels(fitVisibility(listed, { level: 2 }).shown)).toEqual(["Total collateral", "Debt", "You send", "Avana fee", "Network cost"])
    const last = fitVisibility(listed, { level: fitMaxLevel(listed) })
    expect(labels(last.shown)).toEqual(["You send", "Avana fee", "Network cost"])
    expect(last.healthAsRow).toBe(false)
  })

  it("draws the health factor as a row only after every fold, then folds again from flat", () => {
    const folds = fitMaxLevel(listed)
    expect(fitMaxLevel(listed, { healthCard: true })).toBe(folds * 2 + 1)
    const row = fitVisibility(listed, { level: folds + 1, healthCard: true })
    expect(row).toMatchObject({ healthAsRow: true, toggle: false })
    expect(row.shown).toHaveLength(listed.length)
    expect(fitVisibility(listed, { level: folds + 2, healthCard: true })).toMatchObject({ healthAsRow: true, toggle: true })
  })
})

/**
 * A screen of `screenHeight` px: the stage (`[data-action-fit]`) starts at 200 and is as tall as what it draws, each
 * summary row 30px, the toggle 40px, the health factor's card 130px, the buttons 48px.
 */
function layoutScreen(screenHeight: number) {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: screenHeight })
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (!this.hasAttribute(FIT_ROOT_ATTRIBUTE)) return new DOMRect(0, 0, 0, 0)
    const count = (selector: string) => this.querySelectorAll(selector).length
    const height =
      count('[data-testid^="metric-"]') * 30 +
      count('[data-testid="action-summary-more-toggle"]') * 40 +
      count('[data-testid="action-health-factor-card"]') * 130 +
      48
    return new DOMRect(0, 200, 400, height)
  })
}

function FitStage({ summaryRows = rows }: { summaryRows?: ActionMetricRow[] }) {
  return (
    <div {...{ [FIT_ROOT_ATTRIBUTE]: "" }}>
      <ActionSummary rows={summaryRows} fitScreen />
    </div>
  )
}

const shownLabels = () =>
  within(screen.getByTestId("action-summary-rows"))
    .queryAllByTestId(/^metric-/)
    .map((row) => row.querySelector("span")?.textContent ?? "")

describe("ActionSummary fitScreen: measured, never guessed", () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("a short review that fits shows every row and no Show more (a Remove)", () => {
    layoutScreen(2000)
    render(<FitStage />)
    expect(screen.queryByTestId("action-summary-more-toggle")).toBeNull()
    expect(shownLabels()).toHaveLength(listed.length)
    expect(screen.getByTestId("action-health-factor-card")).toBeInTheDocument()
  })

  it("a review taller than the screen folds only as far as it must, and Show more opens the rest", () => {
    // Flat: 11 rows (330) + card (130) + buttons (48) = 508 from 200 → 708. Folding the five detail rows (−150, +40
    // toggle) ends at 598, under a 600px screen.
    layoutScreen(600)
    render(<FitStage />)
    expect(shownLabels()).toEqual(["Total collateral", "Debt", "Net APY", "You send", "Avana fee", "Network cost"])
    const toggle = screen.getByTestId("action-summary-more-toggle")
    expect(toggle).toHaveTextContent("Show more")
    fireEvent.click(toggle)
    expect(toggle).toHaveTextContent("Show less")
    expect(within(screen.getByTestId("action-summary-more")).getByTestId("metric-ltv")).toBeInTheDocument()
    // Opening it grows the stage on purpose: nothing more folds.
    expect(shownLabels()).toEqual(["Total collateral", "Debt", "Net APY", "You send", "Avana fee", "Network cost"])
  })

  it("on a short screen draws the health factor as a row, so more rows show than with the card", () => {
    // Card + toggle + 3 core rows + buttons = 130 + 40 + 90 + 48 = 308 → 508: over a 480px screen. As a row: flat 12
    // rows = 360 + 48 → 608, too tall; folded detail: 7 rows + toggle = 250 + 48 → 498; one more key row → 468.
    layoutScreen(480)
    render(<FitStage />)
    expect(screen.queryByTestId("action-health-factor-card")).toBeNull()
    expect(shownLabels()).toEqual(["Projected health factor", "Total collateral", "Debt", "You send", "Avana fee", "Network cost"])
  })

  it("re-fits when the window changes size", () => {
    layoutScreen(600)
    render(<FitStage />)
    expect(screen.getByTestId("action-summary-more-toggle")).toBeInTheDocument()
    layoutScreen(2000)
    act(() => {
      window.dispatchEvent(new Event("resize"))
    })
    expect(screen.queryByTestId("action-summary-more-toggle")).toBeNull()
    expect(shownLabels()).toHaveLength(listed.length)
  })
})

const preview: ActionPreviewUi = {
  allowed: true,
  amountLabel: "1,000 USDC",
  amountUsdLabel: "≈ $1,000.00",
  rateLabel: "Net APY",
  rateValue: "28.94%",
  marketLabel: "Market",
  marketValue: "ETH / USDT",
  balanceLabel: "Available",
  balanceValue: "$5,000.00",
  maxAmount: 5000,
  metrics: rows.filter((row) => !row.id?.startsWith("wallet-") && !row.id?.startsWith("summary-")),
  platformFeeLabel: "$1.55",
  networkCostLabel: "~ $4.00",
  walletSends: "0.65 ETH",
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
}

describe("ActionReviewStage: the title never moves when Next opens the review", () => {
  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {} }),
    })
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0)
      return 1
    })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("on an action page nothing scrolls, even when the buttons start under the screen's edge", () => {
    // A 300px screen: the stage cannot fit even folded, the case that used to scroll the title away.
    layoutScreen(300)
    const scrollIntoView = vi.fn()
    const scrollTo = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    window.scrollTo = scrollTo
    render(
      <div data-testid="action-page-shell" data-mode="page">
        <h1>Loop</h1>
        <ActionReviewStage title="Loop" preview={preview} primaryLabel="Loop" onPrimary={() => undefined} />
      </div>,
    )
    expect(screen.getByTestId("action-review-stage")).toHaveAttribute(FIT_ROOT_ATTRIBUTE)
    expect(screen.getByTestId("action-summary-more-toggle")).toBeInTheDocument()
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it("in a detail page's sidebar brings the buttons into view only when they are still under the edge once folded", () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    layoutScreen(2000)
    const fits = render(<ActionReviewStage title="Loop" preview={preview} primaryLabel="Loop" onPrimary={() => undefined} />)
    expect(scrollIntoView).not.toHaveBeenCalled()
    fits.unmount()
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(() => new DOMRect(0, 2100, 400, 48))
    render(<ActionReviewStage title="Loop" preview={preview} primaryLabel="Loop" onPrimary={() => undefined} />)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" })
  })
})
