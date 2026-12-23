import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"

/**
 * Option A (23 Dec): "borrow 100 USDC" opens its card and runs it with no click. In the Sandbox the whole action runs
 * to its receipt (the demo); on a chain the card stops at the one wallet prompt, and never presses a risk warning for
 * the user. Each card runs itself once: never again after it was sent, on a reload or in another tab.
 */
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (original) => {
  const { createContext } = await import("react")
  return { ...(await original<object>()), AvanaIdentityContext: createContext<unknown>({ walletId: "0x00000000000000000000000000000000000000c1" }) }
})
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/swap/swap-page-client", () => ({ SwapPageClient: () => null }))
vi.mock("@/app/umbrella/umbrella-stake-card", () => ({ UmbrellaStakeCard: () => null, umbrellaCardAvailable: () => true }))
const mode = vi.hoisted(() => ({ current: "sandbox" as string | null }))
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => mode.current }))

const sent = vi.fn()
const review = vi.hoisted(() => ({ look: "ready" }))

/** The card's stages, with the real test ids: form → review → sent (wallet prompt on a chain, receipt in the Sandbox). */
function FakeCard() {
  const [stage, setStage] = useState<"form" | "review" | "sent">("form")
  if (stage === "sent") return <div data-testid="action-processing-stage">Sent</div>
  return (
    <div data-testid={stage === "review" ? "action-review-stage" : "action-configure-stage"}>
      <button
        type="button"
        data-testid="action-footer-primary"
        data-look={stage === "review" ? review.look : "ready"}
        onClick={() => {
          if (stage === "form") return setStage("review")
          sent()
          setStage("sent")
        }}
      >
        {stage === "form" ? "Review" : "Borrow"}
      </button>
    </div>
  )
}
vi.mock("@/app/components/action-page/action-page-client", () => ({ ActionPageClient: () => <FakeCard /> }))

import { AskAIActionProposal } from "../components/ask-ai-action-proposal"

let turn = 0
const borrow = (autoRun?: string) =>
  ({ proposed: true, type: "action", product: "borrow", kind: "borrow", assetId: "usdc", amount: "100", ...(autoRun ? { autoRun } : {}) }) as const
const settle = async (ms = 3_000) => {
  for (let i = 0; i < ms / 250; i++) await act(async () => void vi.advanceTimersByTime(250))
}

beforeEach(() => {
  turn += 1
  mode.current = "sandbox"
  review.look = "ready"
  window.localStorage.clear()
  window.matchMedia = ((query: string) => ({ matches: query.includes("768"), addEventListener() {}, removeEventListener() {} })) as never
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  sent.mockReset()
  vi.useRealTimers()
})

describe("a command with an amount runs its card by itself", () => {
  it("Sandbox: runs the whole action once, with no click", async () => {
    render(<AskAIActionProposal proposal={borrow(`t${turn}`)} />)
    await settle()
    expect(sent).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("action-processing-stage")).toBeTruthy()
    await settle(25_000)
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it("Sandbox: runs through a risk warning too (the demo shows the whole thing)", async () => {
    review.look = "warning"
    render(<AskAIActionProposal proposal={borrow(`t${turn}`)} />)
    await settle()
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it("chain: opens the one wallet prompt, once", async () => {
    mode.current = "ethereum-sepolia"
    render(<AskAIActionProposal proposal={borrow(`t${turn}`)} />)
    await settle()
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it("chain: stops on a risk warning, for the user to read and press", async () => {
    mode.current = "ethereum-sepolia"
    review.look = "warning"
    render(<AskAIActionProposal proposal={borrow(`t${turn}`)} />)
    await settle(25_000)
    expect(sent).not.toHaveBeenCalled()
    expect(screen.getByTestId("action-review-stage")).toBeTruthy()
  })

  it("a card with no run token (a question, or no amount) waits for the user", async () => {
    render(<AskAIActionProposal proposal={borrow()} />)
    await settle(25_000)
    expect(sent).not.toHaveBeenCalled()
  })

  it("a card from an older answer never runs", async () => {
    render(<AskAIActionProposal proposal={borrow(`t${turn}`)} live={false} />)
    await settle()
    expect(sent).not.toHaveBeenCalled()
  })
})

describe("each card runs itself once", () => {
  it("a reload or another tab never runs it again", async () => {
    window.localStorage.setItem("avana.askai.auto-run", JSON.stringify([`t${turn}`]))
    render(<AskAIActionProposal proposal={borrow(`t${turn}`)} />)
    await settle()
    expect(sent).not.toHaveBeenCalled()
  })

  it("after it was sent, the card showing again does not send it twice", async () => {
    const first = render(<AskAIActionProposal proposal={borrow(`t${turn}`)} />)
    await settle()
    first.unmount()
    render(<AskAIActionProposal proposal={borrow(`t${turn}`)} />)
    await settle()
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it("a card that remounts mid-run (the streamed reply is saved) finishes the run", async () => {
    const first = render(<AskAIActionProposal proposal={borrow(`t${turn}`)} />)
    first.unmount()
    render(<AskAIActionProposal proposal={borrow(`t${turn}`)} />)
    await settle()
    expect(sent).toHaveBeenCalledTimes(1)
  })
})
