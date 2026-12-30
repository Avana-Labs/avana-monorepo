import { act, cleanup, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { useActionSubmit } from "@/app/components/action-page/use-action-submit"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { loadedDictionary, loadLocale } from "@/app/lib/i18n/locale-loader"
import { SEND_CANCELLED } from "@/app/lib/routers/send-messages"
import { reportActionFailure } from "@/app/lib/routers/wallet-steps"

const PREVIEW = {
  allowed: true,
  title: "Borrow",
  amountLabel: "5.00 USDC",
  amountUsdLabel: "$5.00",
  assetSymbol: "USDC",
  metrics: [],
} as unknown as ActionPreviewUi

let fail: (error: unknown) => Promise<void> = async () => {}
function Page() {
  const [stage, setStage] = useState("review")
  const { submit } = useActionSubmit({ setStage, fallbackMessage: "Transaction failed" })
  fail = (error) =>
    submit(async () => {
      throw error
    })
  return stage === "review" ? <ActionReviewStage title="Review" preview={PREVIEW} /> : null
}

const CANCELS: [string, unknown][] = [
  ["the wallet's rejection", Object.assign(new Error("x"), { code: 4001 })],
  ["a recorded rejection", new Error("You rejected the transaction.")],
  ["a swap's rejection", new Error("User rejected swap.")],
  ["a cancel sent from the wallet", new Error(SEND_CANCELLED)],
]

describe("a cancel in the wallet", () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    reportActionFailure(null)
    // The language of one case is kept on the device.
    window.localStorage.clear()
  })

  it.each(CANCELS)("%s reads as a calm notice, never an error", async (_name, error) => {
    render(<Page />)
    await act(() => fail(error))
    expect(screen.getByTestId("action-cancelled-notice").textContent).toBe("Transaction cancelled")
    expect(screen.queryByTestId("action-failure-notice")).toBeNull()
    expect(screen.getByTestId("action-outcome-banner").className).not.toContain("danger")
  })

  it.each(["AR", "DE", "ES", "FR", "HI", "ID", "JA", "KO", "NL", "PT", "RU", "TR", "ZH"] as const)("is translated in %s", async (language) => {
    await loadLocale(language)
    render(
      <DisplayPreferencesProvider initialLanguage={language}>
        <Page />
      </DisplayPreferencesProvider>,
    )
    await act(() => fail(new Error("You rejected the transaction.")))
    const text = screen.getByTestId("action-cancelled-notice").textContent
    expect(text).toBe(loadedDictionary(language)?.["Transaction cancelled"])
    expect(text).not.toBe("Transaction cancelled")
  })

  it("a real failure with no words of its own still reads as an error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    render(<Page />)
    await act(() => fail("no reason"))
    expect(screen.getByTestId("action-failure-notice").textContent).toContain("Transaction failed")
    expect(screen.queryByTestId("action-cancelled-notice")).toBeNull()
  })
})
