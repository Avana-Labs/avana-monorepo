import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

// The cards read the wallet's sessions: these render inside one, as the Ask AI page does (a chain visitor without one
// is asked for a wallet instead, ask-ai-proposal-no-session.test.tsx).
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (original) => {
  const { createContext } = await import("react")
  return { ...(await original<object>()), AvanaIdentityContext: createContext<unknown>({ walletId: "0x00000000000000000000000000000000000000c1" }) }
})
vi.mock("@/app/components/action-page/action-page-client", () => ({
  ActionPageClient: () => <button data-testid="action-footer-primary" data-look="ready" onClick={() => submitted()}>Repay GHO</button>,
}))
vi.mock("@/app/actions/swap/swap-page-client", () => ({ SwapPageClient: () => null }))
const submitted = vi.fn()

import { AskAIActionProposal, AskAIProposalPanelCloseContext, AskAIProposalPanelContext } from "../components/ask-ai-action-proposal"
import { ASK_AI_PENDING_PROPOSAL, answerPendingProposal } from "../components/ask-ai-voice"

const repay = { proposed: true, type: "action", product: "borrow", kind: "repay", assetId: "gho", amount: "50" } as const
const pending = () => Boolean((window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL])

afterEach(() => {
  cleanup()
  submitted.mockReset()
  vi.useRealTimers()
})

describe("answering an Ask AI proposal by voice or text", () => {
  it("a new question is never taken as an answer", () => {
    render(<AskAIActionProposal proposal={repay} />)
    expect(answerPendingProposal("What is my health factor?")).toBeNull()
    expect(pending()).toBe(true)
  })

  it("yes opens the card and presses its one action, once", async () => {
    vi.useFakeTimers()
    render(<AskAIActionProposal proposal={repay} />)
    act(() => void expect(answerPendingProposal("go ahead")).toBe("confirm"))
    await act(async () => void vi.advanceTimersByTime(400))
    expect(screen.getByTestId("action-footer-primary")).toBeTruthy()
    expect(submitted).toHaveBeenCalledTimes(1)
    expect(pending()).toBe(false)
    expect(answerPendingProposal("yes")).toBeNull()
  })

  it("from lg up, yes opens the centred pop-up, not the side panel", () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes("1024"), addEventListener() {}, removeEventListener() {} })) as never
    const open = vi.fn()
    render(
      <AskAIProposalPanelContext.Provider value={open}>
        <AskAIActionProposal proposal={repay} />
      </AskAIProposalPanelContext.Provider>,
    )
    act(() => void answerPendingProposal("Yes."))
    expect(open).not.toHaveBeenCalled()
    expect(document.querySelector("[data-ask-ai-proposal-dialog]")).not.toBeNull()
  })

  it.each(["no", "cancel", "Never mind"])("%s drops the card and closes the panel", (reply) => {
    const close = vi.fn()
    render(
      <AskAIProposalPanelCloseContext.Provider value={close}>
        <AskAIActionProposal proposal={repay} />
      </AskAIProposalPanelCloseContext.Provider>,
    )
    act(() => void expect(answerPendingProposal(reply)).toBe("cancel"))
    expect(close).toHaveBeenCalled()
    expect(submitted).not.toHaveBeenCalled()
    expect(pending()).toBe(false)
  })

  it("the next proposal answers the next yes", () => {
    const { rerender } = render(<AskAIActionProposal key="a" proposal={repay} />)
    act(() => void answerPendingProposal("no"))
    rerender(<AskAIActionProposal key="b" proposal={{ ...repay, kind: "borrow" }} />)
    expect(pending()).toBe(true)
  })
})
