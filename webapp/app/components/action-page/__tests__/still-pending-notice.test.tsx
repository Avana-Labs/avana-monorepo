import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { ActionOutcomeBanner } from "@/app/components/action-page/action-banners"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { useActionSubmit } from "@/app/components/action-page/use-action-submit"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { Hourglass } from "@/app/components/icons"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { loadLocale } from "@/app/lib/i18n/locale-loader"
import { beginSend, endSend, followSend, holdSend, resetHeldSends, tieSend, type HeldSend, type SendFollower, type SendTicket } from "@/app/lib/routers/held-send"
import { STILL_PENDING, STILL_PENDING_UNTRACKED, StillPendingError } from "@/app/lib/routers/send-messages"
import { reportActionFailure } from "@/app/lib/routers/wallet-steps"

const viewer = vi.hoisted(() => ({ address: "0x00000000000000000000000000000000000000aa" as string | undefined }))
vi.mock("wagmi/actions", () => ({ getAccount: () => ({ address: viewer.address }), watchAccount: () => () => {} }))
vi.mock("@/app/lib/web3/web3-provider", () => ({ wagmiConfig: {} }))

const PREVIEW = {
  allowed: true,
  title: "Borrow",
  amountLabel: "5.00 USDC",
  amountUsdLabel: "$5.00",
  assetSymbol: "USDC",
  metrics: [],
} as unknown as ActionPreviewUi

let fail: (error: unknown) => Promise<void> = async () => {}
function Page({ onPrimary = () => {} }: { onPrimary?: () => void }) {
  const [stage, setStage] = useState("review")
  const { submit } = useActionSubmit({ setStage, fallbackMessage: "Transaction failed" })
  fail = (error) =>
    submit(async () => {
      throw error
    })
  return stage === "review" ? <ActionReviewStage title="Review" preview={PREVIEW} onPrimary={onPrimary} /> : null
}

const HASH = `0x${"ab".repeat(32)}` as const

/** The page's follow of its action; `send` starts a wait its wallet tied to it. */
function followAction() {
  let land: () => void = () => {}
  let follower: SendFollower | undefined
  const following = followSend((mine) => {
    follower = mine
    return new Promise<void>((resolve) => (land = resolve))
  })
  const send = (one: Omit<HeldSend, "key" | "page" | "held">) => {
    tieSend(one, follower!)
    return beginSend(one)
  }
  return { following, land: () => land(), send }
}
const CONFIRM = /Bestätigen|Confirm/

// One language for the file: the provider keeps the last one picked.
function renderIn(onPrimary?: () => void) {
  return render(
    <DisplayPreferencesProvider initialLanguage="DE">
      <Page {...(onPrimary ? { onPrimary } : {})} />
    </DisplayPreferencesProvider>,
  )
}

describe("a send still in flight", () => {
  beforeAll(async () => {
    await loadLocale("DE")
  })
  afterEach(() => {
    cleanup()
    resetHeldSends()
    reportActionFailure(null)
  })

  it("reads Still pending in another language, never Something went wrong", async () => {
    renderIn()
    await act(() => fail(new StillPendingError(HASH)))
    const notice = screen.getByTestId("action-failure-notice")
    expect(notice.textContent).toContain("Noch ausstehend")
    expect(notice.textContent).not.toContain("Etwas ist schiefgelaufen")
    expect(notice.textContent).not.toContain("Something went wrong")
  })

  it("takes its tone from the pending flag, never from comparing the words", () => {
    renderIn()
    act(() => reportActionFailure("Noch ausstehend. Das Ergebnis siehst du unter Aktivität.", { pending: true }))
    const notice = screen.getByTestId("action-failure-notice")
    expect(notice.textContent).toContain("Noch ausstehend")
    expect(notice.textContent).not.toContain("Etwas ist schiefgelaufen")
    expect(notice.textContent).not.toContain("Something went wrong")
  })

  it("keeps the pending tone when the page rethrows the send's words as a plain error", async () => {
    renderIn()
    await act(() => fail(new Error(STILL_PENDING_UNTRACKED)))
    expect(screen.getByTestId("action-failure-notice").textContent).toContain("Noch ausstehend")
  })

  it("locks Confirm with the pending notice and a link to Activity while its send is held, and frees it once it lands", async () => {
    const onPrimary = vi.fn()
    const { following, land, send } = followAction()
    renderIn(onPrimary)
    let ticket: SendTicket | undefined
    act(() => {
      ticket = send({ hash: HASH, chainId: 11155111 })
      holdSend(ticket)
    })
    // The lock waits for the viewer's wallet to be known.
    const notice = await screen.findByTestId("action-pending-notice")
    expect(notice.textContent).toContain("Das Ergebnis siehst du unter Aktivität.")
    // The title says it is pending; the message does not say it again.
    expect(notice.textContent?.match(/Noch ausstehend/g)).toHaveLength(1)
    expect(notice.querySelector("a")?.getAttribute("href")).toBe("/portfolio?tab=activity")
    fireEvent.click(screen.getByRole("button", { name: CONFIRM }))
    expect(onPrimary).not.toHaveBeenCalled()

    await act(async () => {
      endSend(ticket!)
      land()
      await following
    })
    expect(screen.queryByTestId("action-pending-notice")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: CONFIRM }))
    expect(onPrimary).toHaveBeenCalledTimes(1)
  })

  it("does not promise Activity while no hash is known", async () => {
    const { following, land, send } = followAction()
    renderIn()
    act(() => {
      holdSend(send({ batchId: "batch-1", chainId: 11155111 }))
    })
    const notice = screen.getByTestId("action-pending-notice")
    expect(notice.textContent).toContain("Deine Wallet zeigt das Ergebnis")
    expect(notice.textContent).not.toContain("Aktivität")
    expect(notice.querySelector("a")).toBeNull()
    await act(async () => {
      land()
      await following
    })
  })

  it("locks Confirm at once when the page opens again with its send still in flight, before any long wait", async () => {
    const onPrimary = vi.fn()
    const { following, land, send } = followAction()
    const ticket = send({ hash: HASH, chainId: 11155111 })
    renderIn(onPrimary)
    expect(screen.getByTestId("action-pending-notice")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: CONFIRM }))
    expect(onPrimary).not.toHaveBeenCalled()
    await act(async () => {
      endSend(ticket)
      land()
      await following
    })
    expect(screen.queryByTestId("action-pending-notice")).not.toBeInTheDocument()
  })

  it("keeps the notice while the page's own submit waits on a held send after its market changed", async () => {
    const { following, land, send } = followAction()
    const ticket = send({ hash: HASH, chainId: 11155111 })
    window.history.pushState({}, "", "/borrow/other-market")
    render(
      <DisplayPreferencesProvider initialLanguage="DE">
        <ActionReviewStage title="Review" preview={PREVIEW} primaryPending />
      </DisplayPreferencesProvider>,
    )
    expect(screen.queryByTestId("action-pending-notice")).not.toBeInTheDocument()
    act(() => {
      holdSend(ticket)
    })
    expect(screen.getByTestId("action-pending-notice")).toBeInTheDocument()
    await act(async () => {
      endSend(ticket)
      land()
      await following
    })
    window.history.pushState({}, "", "/")
  })

  it("shows a quiet hourglass, never the warning triangle", () => {
    const { container: pending } = render(<ActionOutcomeBanner tone="pending" title="Still pending" message={STILL_PENDING} />)
    const { container: icon } = render(<Hourglass />)
    expect(pending.querySelector("svg")?.innerHTML).toBe(icon.querySelector("svg")?.innerHTML)
  })
})
