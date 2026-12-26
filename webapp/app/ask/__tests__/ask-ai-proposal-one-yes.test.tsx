import { act, cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"

vi.mock("@/app/lib/avana-session/avana-sessions-context", async (original) => {
  const { createContext } = await import("react")
  return { ...(await original<object>()), AvanaIdentityContext: createContext<unknown>({ walletId: "0x00000000000000000000000000000000000000c1" }) }
})
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/lib/settings/app-settings", () => ({ useAppSettings: () => ({ askAiVoice: true }) }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => null }))
vi.mock("@/convex/_generated/api", () => ({ api: { askAIVoice: { transcribe: "transcribe" }, askAI: {} } }))
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("@/app/actions/swap/swap-page-client", () => ({ SwapPageClient: () => null }))
vi.mock("@/app/umbrella/umbrella-stake-card", () => ({ UmbrellaStakeCard: () => null }))
vi.mock("@/app/umbrella/umbrella-card-available", () => ({ umbrellaCardAvailable: () => true }))
vi.mock("../ask-ai-convex-boundary", () => ({ askAIBackendClient: () => null, askAIDetachedAction: async () => null }))

const walletPrompt = vi.fn()

function FakeCard() {
  const [stage, setStage] = useState<"form" | "review" | "wallet">("form")
  if (stage === "wallet") return <div data-testid="action-processing-stage">Confirm in wallet</div>
  return (
    <div data-testid={stage === "review" ? "action-review-stage" : "action-configure-stage"}>
      <button
        type="button"
        data-testid="action-footer-primary"
        data-look="ready"
        onClick={() => {
          if (stage === "form") return setStage("review")
          walletPrompt()
          setStage("wallet")
        }}
      >
        {stage === "form" ? "Review" : "Borrow"}
      </button>
    </div>
  )
}
vi.mock("@/app/components/action-page/action-page-client", () => ({ ActionPageClient: () => <FakeCard /> }))

import { askedHere, AskAIActionProposal, pendingCardOf, type AskAIProposal } from "../components/ask-ai-action-proposal"
import { preloadAskAIActionForms } from "../components/ask-ai-lazy"
import {
  answerPendingProposal,
  ASK_AI_PENDING_PROPOSAL,
  proposalAnswerTaken,
  proposalAnswerWaits,
  QUEUED_ANSWER_MS,
  runWhenShown,
  setKnownPendingCard,
} from "../components/ask-ai-voice"

await preloadAskAIActionForms()

const borrow = (messageId: string, outcome?: { status: "running" | "done" | "cancelled" | "pending" | "replaced" }): AskAIProposal => ({
  proposed: true,
  type: "action",
  product: "borrow",
  kind: "borrow",
  assetId: "gho",
  amount: "20",
  saved: { messageId, index: 0, ...(outcome ? { outcome } : {}) },
})
const answer = (id: string, proposal: AskAIProposal | null, createdAt = new Date()) => ({
  id,
  role: "assistant",
  createdAt,
  status: { type: "complete" },
  content: [{ type: "text", text: "Borrow 20 GHO." }, ...(proposal ? [{ type: "data", name: "action-proposal", data: proposal }] : [])],
})
const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => void (await Promise.resolve()))
}

beforeEach(() => {
  window.matchMedia = ((query: string) => ({ matches: query.includes("768"), addEventListener() {}, removeEventListener() {} })) as never
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  setKnownPendingCard(null)
  walletPrompt.mockReset()
  vi.useRealTimers()
  delete (window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL]
})

describe("the card a yes runs comes from the chat's messages", () => {
  const now = Date.now()

  it("is the last answer's waiting card", () => {
    expect(pendingCardOf([answer("m1", borrow("m1"))], now)).toEqual({ key: "m1:0", messageId: "m1", confirmed: false, action: "borrow:borrow" })
  })

  it("is none once it ran, was dropped or shown again further down, or is old", () => {
    for (const status of ["done", "cancelled", "replaced", "running"] as const)
      expect(pendingCardOf([answer("m1", borrow("m1", { status }))], now)).toBeNull()
    expect(pendingCardOf([answer("m1", borrow("m1"), new Date(now - 16 * 60 * 1000))], now)).toBeNull()
  })

  it("is none when a newer answer or question came after it", () => {
    expect(pendingCardOf([answer("m1", borrow("m1")), answer("m2", null)], now)).toBeNull()
    expect(pendingCardOf([answer("m1", borrow("m1")), { id: "u2", role: "user", content: [] }], now)).toBeNull()
  })

  it("is none when it was made on the other network", () => {
    expect(pendingCardOf([answer("m1", { ...borrow("m1"), network: "sepolia" })], now, "sandbox")).toBeNull()
    expect(pendingCardOf([answer("m1", { ...borrow("m1"), network: "sandbox" })], now, "sandbox")).toMatchObject({ key: "m1:0" })
  })

  it("knows a card shown again on a yes that reached the server", () => {
    expect(pendingCardOf([answer("m2", { ...borrow("m2"), confirmed: true })], now)).toMatchObject({ key: "m2:0", confirmed: true })
  })
})

describe("one yes runs the card", () => {
  it("a yes typed while the reply is still being written waits for its card, then runs it once", async () => {
    setKnownPendingCard("m1:0", "borrow:borrow")
    let taken: boolean | undefined
    act(() => void expect(answerPendingProposal("yes you can borrow")).toBe("confirm"))
    void proposalAnswerTaken().then((value) => (taken = value))
    // The card shows a moment later, when the words reach it.
    await act(async () => void vi.advanceTimersByTime(2_500))
    render(<AskAIActionProposal proposal={borrow("m1")} />)
    await flush()
    for (let i = 0; i < 4; i++) await act(async () => void vi.advanceTimersByTime(250))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
    expect(taken).toBe(true)
  })

  it("the waiting card from the messages runs, not whichever card is last on the page", async () => {
    setKnownPendingCard("m1:0")
    render(
      <div>
        <div data-testid="first">
          <AskAIActionProposal proposal={borrow("m1")} />
        </div>
        <div data-testid="second">
          <AskAIActionProposal proposal={borrow("m0")} live={false} />
        </div>
      </div>,
    )
    act(() => void answerPendingProposal("go ahead"))
    await flush()
    for (let i = 0; i < 4; i++) await act(async () => void vi.advanceTimersByTime(250))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
    expect(within(screen.getByTestId("first")).getByTestId("action-processing-stage")).toBeTruthy()
    expect(within(screen.getByTestId("second")).queryByTestId("action-processing-stage")).toBeNull()
  })

  it("a yes naming another action never runs the card", async () => {
    setKnownPendingCard("m1:0", "borrow:borrow")
    expect(answerPendingProposal("go ahead and repay")).toBeNull()
    setKnownPendingCard(null)
    render(<AskAIActionProposal proposal={borrow("m1")} />)
    await flush()
    expect(answerPendingProposal("go ahead and repay")).toBeNull()
    for (let i = 0; i < 4; i++) await act(async () => void vi.advanceTimersByTime(250))
    expect(walletPrompt).not.toHaveBeenCalled()
    act(() => void expect(answerPendingProposal("go ahead and borrow")).toBe("confirm"))
    await flush()
    for (let i = 0; i < 4; i++) await act(async () => void vi.advanceTimersByTime(250))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
  })

  it("a card the server confirmed runs once when it shows, however long its reply's reveal took", async () => {
    setKnownPendingCard("m2:0", "borrow:borrow")
    runWhenShown("m2:0")
    // A second yes typed meanwhile is the same yes.
    let taken: boolean | undefined
    act(() => void answerPendingProposal("yes"))
    void proposalAnswerTaken().then((value) => (taken = value))
    await act(async () => void vi.advanceTimersByTime(QUEUED_ANSWER_MS - 100))
    render(<AskAIActionProposal proposal={{ ...borrow("m2"), confirmed: true }} />)
    await flush()
    for (let i = 0; i < 4; i++) await act(async () => void vi.advanceTimersByTime(250))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
    expect(taken).toBe(true)
  })

  it("a card the server confirmed runs once also when it showed before the confirmation was read", async () => {
    setKnownPendingCard("m2:0", "borrow:borrow")
    render(<AskAIActionProposal proposal={{ ...borrow("m2"), confirmed: true }} />)
    await flush()
    expect(walletPrompt).not.toHaveBeenCalled()
    act(() => runWhenShown("m2:0"))
    await flush()
    for (let i = 0; i < 4; i++) await act(async () => void vi.advanceTimersByTime(250))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
    act(() => runWhenShown("m2:0"))
    await flush()
    for (let i = 0; i < 4; i++) await act(async () => void vi.advanceTimersByTime(250))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
  })

  it("a card the server confirmed waits for its reveal past the yes's own wait", async () => {
    setKnownPendingCard("m2:0", "borrow:borrow")
    runWhenShown("m2:0")
    await act(async () => void vi.advanceTimersByTime(QUEUED_ANSWER_MS * 3))
    render(<AskAIActionProposal proposal={{ ...borrow("m2"), confirmed: true }} />)
    await flush()
    for (let i = 0; i < 4; i++) await act(async () => void vi.advanceTimersByTime(250))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
  })

  it("only the page that sent the yes runs the confirmed card", () => {
    const thread = [{ id: "u1", role: "user" }, { id: "m1", role: "assistant" }, { id: "u2", role: "user" }, { id: "m2", role: "assistant" }]
    expect(askedHere(thread, "m2", new Set(["u2"]))).toBe(true)
    // Another tab saw the same answer stream, but did not send its question.
    expect(askedHere(thread, "m2", new Set(["u1"]))).toBe(false)
    expect(askedHere(thread, "m2", new Set())).toBe(false)
  })

  it("a yes waiting for a card that is not on screen yet says so, so its bubble shows at once", () => {
    setKnownPendingCard("m1:0", "borrow:borrow")
    answerPendingProposal("yes")
    expect(proposalAnswerWaits()).toBe(true)
  })

  it("a card made on the other network never takes a yes", async () => {
    // No network provider here: the page is on Ethereum Sepolia.
    render(<AskAIActionProposal proposal={{ ...borrow("m1"), network: "sandbox" }} />)
    await flush()
    expect(answerPendingProposal("yes")).toBeNull()
    for (let i = 0; i < 4; i++) await act(async () => void vi.advanceTimersByTime(250))
    expect(walletPrompt).not.toHaveBeenCalled()
  })

  it("a yes no card takes goes on as a message", async () => {
    setKnownPendingCard("m9:0")
    let taken: boolean | undefined
    act(() => void answerPendingProposal("yes"))
    void proposalAnswerTaken().then((value) => (taken = value))
    await act(async () => void vi.advanceTimersByTime(QUEUED_ANSWER_MS + 10))
    await flush()
    expect(taken).toBe(false)
    expect(walletPrompt).not.toHaveBeenCalled()
  })
})
