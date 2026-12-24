import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { resetIntentTokenHintsForTests } from "@/app/lib/activity/intent-token-hints"

// The receipt reads no chain here.
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => null }))

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }),
  })
  vi.stubGlobal(
    "requestAnimationFrame",
    (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now() + 100000), 0) as unknown as number,
  )
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>))
  resetIntentTokenHintsForTests()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const preview: ActionPreviewUi = {
  allowed: true,
  amountLabel: "1,000 USDC",
  amountUsdLabel: "≈ $1,000.00",
  rateLabel: "Borrow APY",
  rateValue: "7.04%",
  marketLabel: "Market",
  marketValue: "USDC · Core",
  balanceLabel: "Available",
  balanceValue: "$5,000.00",
  maxAmount: 5000,
  metrics: [{ id: "review-debt", label: "Debt", value: "0 → 1,000 USDC", before: "0", after: "1,000 USDC" }],
  platformFeeLabel: "$1.55",
  networkCostLabel: "~ $4.00",
  walletSends: null,
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
} as unknown as ActionPreviewUi

const words = (element: Element) => element.className.split(/\s+/)

/** The stage's footer: pinned to a phone's bottom edge, back to the flow from md, with both its buttons in it. */
function expectPinnedPair(names: [string, string]) {
  const footer = screen.getByTestId("action-footer")
  expect(words(footer)).toEqual(expect.arrayContaining(["sticky", "bottom-0", "z-20", "bg-background", "md:static"]))
  expect(words(footer)).toContain("grid-cols-2")
  const buttons = Array.from(footer.querySelectorAll("a, button")).map((button) => button.textContent)
  expect(buttons).toEqual(names)
}

// 23 Dec 2026 (Ask AI sheet at 375px): a receipt taller than the sheet cut Done and View portfolio off below the screen.
// A phone's action sheet keeps its two buttons pinned in view at every step: the form, the review and the receipt.
describe("a phone action sheet's two buttons", () => {
  it("stay pinned on the review", () => {
    render(
      <ActionReviewStage
        title="Borrow"
        preview={preview}
        primaryLabel="Borrow"
        secondaryLabel="Back"
        onPrimary={() => undefined}
        onSecondary={() => undefined}
      />,
    )
    expectPinnedPair(["Back", "Borrow"])
  })

  it("stay pinned on the receipt after it, Done beside the main button", () => {
    render(
      <DisplayPreferencesProvider>
        <ActionSuccessStage
          closeHref="/borrow"
          success={{
            title: "Borrow successful",
            description: "$1,000 processed.",
            receiptHash: "sim-123",
            metrics: [],
            primaryCtaLabel: "View portfolio",
            primaryCtaHref: "/portfolio",
            secondaryCtaLabel: "Done",
            receiptContext: {
              verb: "Borrow",
              amountLabel: "1000.00 USDC",
              rateLabel: "Borrow APY",
              rateValue: "7.04%",
              marketValue: "USDC · Core",
            },
          }}
        />
      </DisplayPreferencesProvider>,
    )
    expectPinnedPair(["Done", "View portfolio"])
    // The footer follows the receipt, inside the stage, so it pins to the sheet's bottom as the receipt scrolls.
    const stage = screen.getByTestId("action-success-stage")
    expect(stage.lastElementChild).toBe(screen.getByTestId("action-footer"))
  })
})
