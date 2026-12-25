import { act, cleanup, render, screen } from "@testing-library/react"
import { StrictMode, useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { useActionSubmit } from "@/app/components/action-page/use-action-submit"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { reportActionFailure } from "@/app/lib/routers/wallet-steps"

const PREVIEW = {
  allowed: true,
  title: "Borrow",
  amountLabel: "5.00 USDC",
  amountUsdLabel: "$5.00",
  assetSymbol: "USDC",
  metrics: [],
} as unknown as ActionPreviewUi

let fail: () => Promise<void> = async () => {}
function Page() {
  const [stage, setStage] = useState("review")
  const { submit } = useActionSubmit({ setStage, fallbackMessage: "Transaction was cancelled" })
  fail = () =>
    submit(async () => {
      // The Sandbox shows its processing screen first, which takes the review off the page.
      setStage("processing")
      await new Promise((resolve) => setTimeout(resolve, 5))
      throw new Error("The amount is over what this position can borrow.")
    })
  return stage === "review" ? (
    <ActionReviewStage preview={PREVIEW} onBack={() => {}} onConfirm={() => {}} {...({ ctaLabel: "Borrow" } as never)} />
  ) : null
}

describe("a refused action", () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    reportActionFailure(null)
  })
  it.each([
    ["in the app", false],
    ["in development, where React mounts twice", true],
  ])("says why under the review's buttons, %s", async (_name, strict) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    render(strict ? <StrictMode><Page /></StrictMode> : <Page />)
    await act(() => fail())
    expect(screen.getByTestId("action-failure-notice").textContent).toContain("Something went wrong")
  })
})
