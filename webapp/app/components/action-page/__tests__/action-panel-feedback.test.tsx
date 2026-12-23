import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { ActionMetricRow, actionSummaryRows } from "@/app/components/action-page/action-metrics"
import { ActionLoadingLabelContext, ActionSessionLoading } from "@/app/components/action-page/action-session-loading"
import { shortReceiptHash } from "@/app/components/action-page/transaction-receipt"
import { actionReturnParams, useActionClose } from "@/app/components/action-page/action-close"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { loopLeverageCap } from "@/app/lib/loop-system/leverage-limits"

const push = vi.fn()
const back = vi.fn()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back, replace: vi.fn() }),
}))

const preview: ActionPreviewUi = {
  allowed: true,
  amountLabel: "100 USDC",
  amountUsdLabel: "≈ $100.00",
  rateLabel: "Borrow APY",
  rateValue: "5.20%",
  marketLabel: "Market",
  marketValue: "USDC · Core",
  balanceLabel: "Available to Borrow",
  balanceValue: "$5,000.00",
  maxAmount: 5000,
  metrics: [
    { id: "total-debt", label: "Total debt", value: "$0 → $100", before: "$0", after: "$100" },
    { id: "health-factor", label: "Health factor", value: "∞ → 2.40", before: "∞", after: "2.40" },
  ],
  platformFeeLabel: "~ $0.10",
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
}

afterEach(() => {
  cleanup()
  push.mockReset()
  back.mockReset()
  window.history.replaceState(null, "", "/")
})

describe("action summary rows", () => {
  // SM-18, S7-115: the results, then the fee and the network cost, always in sight; the rate, the market and the longer
  // rows are detail rows.
  it("keeps the key rows, the fee and the network cost first and marks the rate and the market as detail", () => {
    const rows = actionSummaryRows({
      ...preview,
      networkCostLabel: "$0.24",
      metrics: [...preview.metrics, { id: "ltv", label: "LTV", value: "2%", priority: "detail" }],
    })
    expect(rows.map((row) => row.id)).toEqual([
      "total-debt",
      "health-factor",
      "summary-fee",
      "summary-network-cost",
      "summary-rate",
      "summary-market",
      "ltv",
    ])
    const priority = (id: string) => rows.find((row) => row.id === id)?.priority
    expect(priority("summary-rate")).toBe("detail")
    expect(priority("summary-fee")).not.toBe("detail")
    expect(priority("summary-network-cost")).not.toBe("detail")
    expect(priority("summary-market")).toBe("detail")
    expect(priority("ltv")).toBe("detail")
  })

  it("drops a rate row that repeats the amount or a key row's result", () => {
    expect(
      actionSummaryRows({ ...preview, rateLabel: "Repay amount", rateValue: "100 USDC" }).map((row) => row.id),
    ).not.toContain("summary-rate")
    expect(
      actionSummaryRows({
        ...preview,
        rateLabel: "Remaining supply",
        rateValue: "$100",
      }).map((row) => row.id),
    ).not.toContain("summary-rate")
  })

  it("states the fee even for a blocked action whose metrics are hidden", () => {
    const rows = actionSummaryRows(
      { ...preview, metrics: [...preview.metrics, { id: "costs", label: "Costs", value: "$1" }] },
      { showMetrics: false },
    )
    expect(rows.map((row) => row.id)).toContain("summary-fee")
  })
})

describe("metric rows", () => {
  it("reads an unchanged figure once instead of a before → after pair", () => {
    render(<ActionMetricRow id="power" label="Borrowing power" value="$500 → $500" before="$500" after="$500" />)
    expect(screen.queryByText("→")).toBeNull()
    expect(screen.getByText("$500")).toBeInTheDocument()
  })
})

describe("configure stage while typing", () => {
  it("keeps the health factor and summary on screen while the next amount is quoted", () => {
    const { rerender } = render(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount="100"
        onAmountChange={() => undefined}
        preview={preview}
        assetSymbol="USDC"
        singlePrimaryCta
      />,
    )
    fireEvent.click(screen.getByTestId("action-details-toggle"))
    const healthCard = screen.getByTestId("action-health-factor-card")

    rerender(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount="1000"
        onAmountChange={() => undefined}
        preview={null}
        assetSymbol="USDC"
        singlePrimaryCta
      />,
    )

    // The same node: the card was never unmounted, so the bar moves from its last value instead of jumping.
    expect(screen.getByTestId("action-health-factor-card")).toBe(healthCard)
    // The fee stays on the closed cost line (never repeated in the open rows).
    expect(screen.getByTestId("action-details-closed")).toHaveTextContent("Avana fee")
    // The button keeps the action while the new quote loads (never "Getting quote…") and ignores presses meanwhile.
    const cta = screen.getByTestId("action-footer-primary")
    expect(cta).not.toHaveTextContent("Getting quote")
    expect(cta).toHaveTextContent("Borrow")
    expect(cta).toHaveAttribute("aria-busy", "true")
  })

  it("offers one primary button on a full page with no step to go back to", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount="100"
        onAmountChange={() => undefined}
        preview={preview}
        assetSymbol="USDC"
        secondaryHref="/borrow"
      />,
    )
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    expect(screen.queryByRole("link", { name: "Cancel" })).toBeNull()
    expect(screen.getByRole("button", { name: /^Borrow/ })).toBeInTheDocument()
  })
})

describe("loading placeholder", () => {
  it("carries the action's own label instead of Amount", () => {
    render(
      <ActionLoadingLabelContext.Provider value="Borrow">
        <ActionSessionLoading />
      </ActionLoadingLabelContext.Provider>,
    )
    // The card's label only: the button stays blank and grey until the form knows its label.
    expect(screen.getAllByText("Borrow")).toHaveLength(1)
    expect(screen.queryByText("Amount")).toBeNull()
  })
})

describe("receipt hash", () => {
  it("shortens every hash to 0x1234…abcd, simulated ones included", () => {
    expect(shortReceiptHash(`0x${"ab".repeat(32)}`)).toBe("0xabab…abab")
    const simulated = shortReceiptHash("sim-borrow-borrow-1a2b3c4d-lx9")
    expect(simulated).toMatch(/^0x[0-9a-f]{4}…[0-9a-f]{4}$/)
    expect(shortReceiptHash("sim-borrow-borrow-1a2b3c4d-lx9")).toBe(simulated)
  })
})

describe("loop leverage cap", () => {
  it("stops at the public maximum when the risk rules allow more", () => {
    expect(
      loopLeverageCap({ maxLeverage: 4, collateralFactor: 0.8, liquidationThreshold: 0.85, minHealthFactor: 1.05 }),
    ).toBe(4)
  })

  it("stops inside the leverage the health factor allows when it is below the public maximum", () => {
    // Health 0.85 × L / (L − 1) ≥ 1.2 → L ≤ 3.43; the ruler ends a step inside it.
    expect(
      loopLeverageCap({ maxLeverage: 5, collateralFactor: 0.9, liquidationThreshold: 0.85, minHealthFactor: 1.2 }),
    ).toBe(3.42)
  })
})

describe("closing a full action page", () => {
  it("returns to the page it was opened from", () => {
    window.history.replaceState(null, "", "/actions/borrow/borrow?return=%2Fborrow%2Fassets%2Fusdc")
    expect(actionReturnParams()).toEqual({ return: "/borrow/assets/usdc" })
    const { result } = renderHook(() => useActionClose("/borrow/assets/usdc"))
    act(() => result.current())
    expect(push).toHaveBeenCalledWith("/borrow/assets/usdc", expect.anything())
    expect(back).not.toHaveBeenCalled()
  })

  it("goes back in the tab when it was opened without a return page", () => {
    window.history.replaceState(null, "", "/actions/borrow/borrow")
    window.history.pushState(null, "", "/actions/borrow/borrow")
    const { result } = renderHook(() => useActionClose("/borrow"))
    act(() => result.current())
    expect(back).toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it("never leaves the page from an embedded sidebar", () => {
    window.history.pushState(null, "", "/borrow/assets/usdc")
    const { result } = renderHook(() => useActionClose("/borrow/assets/usdc", true))
    act(() => result.current())
    expect(back).not.toHaveBeenCalled()
  })
})
