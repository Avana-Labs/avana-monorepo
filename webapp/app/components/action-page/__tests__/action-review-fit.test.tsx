import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PositionPreview } from "@/app/components/action-page/action-metrics"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { FIT_ROOT_ATTRIBUTE } from "@/app/components/action-page/use-fits-screen"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"

/**
 * Josue, 24 Dec: a review on a phone shows only what fits above the buttons held at the bottom of the screen, and
 * "Show more" opens the rest. The health factor and the costs are the last rows to go.
 */
const rows: ActionMetricRow[] = [
  { id: "remaining-debt", label: "Remaining Loan", value: "$10" },
  { id: "net-apy", label: "Position APY", value: "4%" },
  { id: "net-balance", label: "Net balance", value: "$90" },
  { id: "hf", label: "Health factor", value: "1.32" },
  { id: "a", label: "A", value: "1" },
  { id: "b", label: "B", value: "2" },
  { id: "c", label: "C", value: "3" },
  { id: "d", label: "D", value: "4" },
  { id: "summary-fee", label: "Avana fee", value: "$1" },
  { id: "summary-network-cost", label: "Network Fee", value: "~ $4" },
]

/** A phone `height` px tall: the content starts at 100, each row and the toggle 30px, the buttons fixed in the last 60px. */
function layoutPhone(height: number) {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height })
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.dataset.testid === "action-footer") return new DOMRect(0, height - 60, 390, 60)
    if (this.dataset.testid !== "fit-content") return new DOMRect(0, 0, 0, 0)
    const count = (selector: string) => this.querySelectorAll(selector).length
    return new DOMRect(0, 100, 390, 30 * (count('[data-testid^="metric-"]') + count('[data-testid="action-summary-more-toggle"]')))
  })
}

function Stage() {
  return (
    <div {...{ [FIT_ROOT_ATTRIBUTE]: "" }}>
      <div data-testid="fit-content">
        <PositionPreview rows={rows} />
      </div>
      <div data-testid="action-footer" style={{ position: "fixed" }} />
    </div>
  )
}

const shown = () =>
  within(screen.getByTestId("action-summary-rows"))
    .queryAllByTestId(/^metric-/)
    .map((row) => row.querySelector("span")?.textContent ?? "")

describe("a review's rows above the phone's lower buttons", () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("with room, folds only what is past eight rows", () => {
    layoutPhone(2000)
    render(<Stage />)
    expect(shown()).toHaveLength(8)
    expect(screen.getByTestId("action-summary-more-toggle")).toHaveTextContent("Show more")
  })

  it("on a shorter phone, takes rows away until the list ends above the buttons, and Show more opens them all", () => {
    // Buttons at 340: room for (340 − 100) / 30 = 8 lines, the toggle among them.
    layoutPhone(400)
    render(<Stage />)
    expect(shown()).toEqual(["Remaining Loan", "Position APY", "Net balance", "Health factor", "A", "Avana fee", "Network Fee"])
    fireEvent.click(screen.getByTestId("action-summary-more-toggle"))
    expect(screen.getByTestId("action-summary-more-toggle")).toHaveTextContent("Show less")
    expect(shown()).toHaveLength(rows.length)
  })

  it("keeps the health factor and the costs over the other rows", () => {
    layoutPhone(310)
    render(<Stage />)
    expect(shown()).toEqual(["Remaining Loan", "Health factor", "Avana fee", "Network Fee"])
  })

  it("on the shortest screen lets the costs go too, never the health factor, so no row hides under the buttons", () => {
    layoutPhone(200)
    render(<Stage />)
    expect(shown()).toEqual(["Remaining Loan", "Health factor"])
  })

  it("fits again when the window changes size", () => {
    layoutPhone(400)
    render(<Stage />)
    expect(shown()).toHaveLength(7)
    vi.restoreAllMocks()
    layoutPhone(2000)
    act(() => {
      window.dispatchEvent(new Event("resize"))
    })
    expect(shown()).toHaveLength(8)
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
  metrics: rows.filter((row) => !row.id?.startsWith("summary-")),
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
    layoutPhone(300)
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
    layoutPhone(2000)
    const fits = render(<ActionReviewStage title="Loop" preview={preview} primaryLabel="Loop" onPrimary={() => undefined} />)
    expect(scrollIntoView).not.toHaveBeenCalled()
    fits.unmount()
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(() => new DOMRect(0, 2100, 400, 48))
    render(<ActionReviewStage title="Loop" preview={preview} primaryLabel="Loop" onPrimary={() => undefined} />)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" })
  })
})
