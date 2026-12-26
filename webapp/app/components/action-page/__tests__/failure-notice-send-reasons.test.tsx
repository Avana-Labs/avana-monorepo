import { act, cleanup, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { useActionSubmit } from "@/app/components/action-page/use-action-submit"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { loadLocale } from "@/app/lib/i18n/locale-loader"
import { reportActionFailure } from "@/app/lib/routers/wallet-steps"
import { APPROVAL_REVERTED, NO_TRANSACTION_RETURNED, TRANSACTION_REVERTED } from "@/app/lib/routers/send-messages"

const PREVIEW = {
  allowed: true,
  title: "Borrow",
  amountLabel: "5.00 USDC",
  amountUsdLabel: "$5.00",
  assetSymbol: "USDC",
  metrics: [],
} as unknown as ActionPreviewUi

let fail: (message: string) => Promise<void> = async () => {}
function Page() {
  const [stage, setStage] = useState("review")
  const { submit } = useActionSubmit({ setStage, fallbackMessage: "Transaction failed" })
  fail = (message) =>
    submit(async () => {
      throw new Error(message)
    })
  return stage === "review" ? (
    <ActionReviewStage preview={PREVIEW} onBack={() => {}} onConfirm={() => {}} {...({ ctaLabel: "Borrow" } as never)} />
  ) : null
}

describe("a send that fails", () => {
  beforeAll(async () => {
    await loadLocale("DE")
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    reportActionFailure(null)
  })

  it.each([
    [APPROVAL_REVERTED, "Die Freigabe ist fehlgeschlagen."],
    [TRANSACTION_REVERTED, "Die Transaktion wurde rückgängig gemacht."],
    [NO_TRANSACTION_RETURNED, "Die Wallet hat die Transaktion nicht zurückgegeben."],
  ])("says %s in the viewer's language, never a generic line", async (reason, german) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    render(
      <DisplayPreferencesProvider initialLanguage="DE">
        <Page />
      </DisplayPreferencesProvider>,
    )
    await act(() => fail(reason))
    expect(screen.getByTestId("action-failure-notice").textContent).toContain(german)
  })
})
