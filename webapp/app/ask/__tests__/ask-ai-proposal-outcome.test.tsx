import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

// The cards read the wallet's sessions: these render inside one, as the Ask AI page does.
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (original) => {
  const { createContext } = await import("react")
  return { ...(await original<object>()), AvanaIdentityContext: createContext<unknown>({ walletId: "0x00000000000000000000000000000000000000c1" }) }
})
const submitted = vi.fn()
vi.mock("@/app/components/action-page/action-page-client", () => ({
  ActionPageClient: () => <button data-testid="action-footer-primary" data-look="ready" onClick={() => submitted()}>Borrow USDC</button>,
}))
vi.mock("@/app/swap/swap-page-client", () => ({ SwapPageClient: () => null }))
// The saved outcome goes to Convex (askAI.recordProposalOutcome); here a fake backend answers it.
const mutation = vi.fn()
vi.mock("../ask-ai-convex-boundary", () => ({ askAIBackendClient: () => ({ mutation }) }))

import { AskAIActionProposal, proposalButtonLabel, type AskAIProposal } from "../components/ask-ai-action-proposal"
import { persistedAssistantParts } from "../ask-ai-page-client"
import { ASK_AI_PENDING_PROPOSAL, answerPendingProposal } from "../components/ask-ai-voice"

const borrow = { proposed: true, type: "action", product: "borrow", kind: "borrow", assetId: "usdc", amount: "100" } as const
const saved = (outcome?: { status: "running" | "done" | "cancelled"; label?: string }): AskAIProposal => ({
  ...borrow,
  saved: { messageId: "m1", index: 0, ...(outcome ? { outcome } : {}) },
})
const pending = () => Boolean((window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL])

afterEach(() => {
  cleanup()
  submitted.mockReset()
  mutation.mockReset()
  vi.useRealTimers()
})

describe("a confirmed Ask AI action stays confirmed (QA: a reopened chat showed the live button again)", () => {
  it("a card saved as done shows its receipt line, never the card or its button", () => {
    render(<AskAIActionProposal proposal={saved({ status: "done", label: "Borrow 100 USDC" })} />)
    expect(screen.getByTestId("ask-ai-proposal-done").textContent).toBe("Done: Borrow 100 USDC")
    expect(screen.queryByTestId("ask-ai-proposal")).toBeNull()
    expect(screen.queryByTestId("ask-ai-proposal-inline")).toBeNull()
    expect(screen.queryByTestId("action-footer-primary")).toBeNull()
  })

  it("a done card never waits for a yes: a later yes is a new message", () => {
    render(<AskAIActionProposal proposal={saved({ status: "done" })} />)
    expect(pending()).toBe(false)
    expect(answerPendingProposal("yes")).toBeNull()
    expect(submitted).not.toHaveBeenCalled()
  })

  it("yes claims the run on the server first, and runs the card once it is granted", async () => {
    vi.useFakeTimers()
    mutation.mockResolvedValue({ ok: true, outcome: { status: "running", at: 1 } })
    render(<AskAIActionProposal proposal={saved()} />)
    act(() => void expect(answerPendingProposal("yes")).toBe("confirm"))
    // The claim's answer first (the card opens on it), then the card's own steps.
    await act(async () => void (await Promise.resolve()))
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)))
    expect(mutation).toHaveBeenCalledWith(expect.anything(), { messageId: "m1", index: 0, status: "running" })
    expect(submitted).toHaveBeenCalledTimes(1)
  })

  it("a run the server refuses (it already ran, here or on another device) is never run again", async () => {
    vi.useFakeTimers()
    mutation.mockResolvedValue({ ok: false, outcome: { status: "done", at: 1 } })
    render(<AskAIActionProposal proposal={saved()} />)
    act(() => void answerPendingProposal("yes"))
    await act(async () => void (await Promise.resolve()))
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)))
    expect(submitted).not.toHaveBeenCalled()
  })

  it("the receipt is saved with the answer once it shows", async () => {
    mutation.mockResolvedValue({ ok: true })
    render(<AskAIActionProposal proposal={saved()} />)
    const stage = document.createElement("div")
    stage.dataset.testid = "action-success-stage"
    // Phones keep the sheet: the receipt is looked for once the sheet is open.
    await act(async () => void screen.getByTestId("ask-ai-proposal").click())
    await act(async () => {
      document.querySelector("[data-ask-ai-proposal-dialog]")?.appendChild(stage)
    })
    expect(mutation).toHaveBeenCalledWith(expect.anything(), { messageId: "m1", index: 0, status: "done", label: "Borrow 100 USDC" })
    expect(screen.getByTestId("ask-ai-proposal-done").textContent).toBe("Done: Borrow 100 USDC")
  })

  it("a card still streaming (nothing saved yet) runs as before, with no server call", async () => {
    vi.useFakeTimers()
    render(<AskAIActionProposal proposal={borrow} />)
    act(() => void answerPendingProposal("yes"))
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)))
    expect(mutation).not.toHaveBeenCalled()
    expect(submitted).toHaveBeenCalledTimes(1)
  })
})

describe("a saved answer's cards carry where their outcome is kept", () => {
  it("each card gets its answer and its place among the answer's cards, with the outcome saved for it", () => {
    const parts = persistedAssistantParts("m9", "Here it is.", {
      financialResults: [
        { kind: "portfolio", payload: {} },
        { kind: "action", payload: borrow },
        { kind: "swap", payload: { proposed: true, type: "swap", from: "usdc", to: "gho", amount: "5" } },
      ],
      proposalOutcomes: { "0": { status: "done", at: 1, label: "Borrow 100 USDC" } },
    })
    const cards = parts.flatMap((part) => (part.type === "data" && part.name === "action-proposal" ? [part.data as AskAIProposal] : []))
    expect(cards.map((card) => card.saved)).toEqual([
      { messageId: "m9", index: 0, outcome: { status: "done", at: 1, label: "Borrow 100 USDC" } },
      { messageId: "m9", index: 1 },
    ])
  })
})

describe("a Loop card's button names the dollars it puts in", () => {
  it("Loop $500", () => {
    const loop: AskAIProposal = { proposed: true, type: "action", product: "loop", kind: "loop", marketId: "eth-usdt--usdt", amount: "500", leverage: "2" }
    expect(proposalButtonLabel(loop, "Loop")).toBe("Loop $500")
  })
})
