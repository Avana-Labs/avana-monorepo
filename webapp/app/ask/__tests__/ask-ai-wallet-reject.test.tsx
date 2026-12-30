import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"

vi.mock("@/app/lib/avana-session/avana-sessions-context", async (original) => {
  const { createContext } = await import("react")
  return { ...(await original<object>()), AvanaIdentityContext: createContext<unknown>({ walletId: "0x00000000000000000000000000000000000000c1" }) }
})
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/actions/swap/swap-page-client", () => ({ SwapPageClient: () => null }))
vi.mock("@/app/umbrella/umbrella-stake-card", () => ({ UmbrellaStakeCard: () => null }))
const mutation = vi.fn()
vi.mock("../ask-ai-convex-boundary", () => ({ askAIBackendClient: () => ({ mutation }), askAIDetachedAction: async () => null }))

const walletPrompt = vi.fn()
let answerWallet = (_stage: "review" | "success") => {}
function FakeCard() {
  const [stage, setStage] = useState<"form" | "review" | "wallet" | "success">("form")
  answerWallet = setStage
  if (stage === "wallet") return <div data-testid="action-processing-stage" />
  if (stage === "success") return <div data-testid="action-success-stage" />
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
      />
    </div>
  )
}
vi.mock("@/app/components/action-page/action-page-client", () => ({ ActionPageClient: () => <FakeCard /> }))

import { AskAIActionProposal, cardCannotRun, proposalButtonLabel, type AskAIProposal } from "../components/ask-ai-action-proposal"
import { preloadAskAIActionForms } from "../components/ask-ai-lazy"
import { answerPendingProposal } from "../components/ask-ai-voice"
import { persistedAssistantParts } from "../ask-ai-page-client"
import { reportActionFailure, reportWalletCancelled } from "@/app/lib/routers/wallet-steps"

await preloadAskAIActionForms()

const card: AskAIProposal = { proposed: true, type: "action", product: "borrow", kind: "borrow", assetId: "gho", amount: "20", saved: { messageId: "m1", index: 0 } }
const wait = async (looks: number) => {
  for (let i = 0; i < looks; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(250)))
}
const statuses = () => mutation.mock.calls.map(([, args]) => (args as { status: string }).status)

beforeEach(() => {
  window.matchMedia = ((query: string) => ({ matches: query.includes("768"), addEventListener() {}, removeEventListener() {} })) as never
  vi.useFakeTimers()
  mutation.mockResolvedValue({ ok: true })
  reportActionFailure(null)
})
afterEach(() => {
  cleanup()
  mutation.mockReset()
  walletPrompt.mockReset()
  reportActionFailure(null)
  vi.useRealTimers()
})

describe("a run turned down in the wallet is over", () => {
  it("waits again at once, and the next yes opens the wallet again", async () => {
    render(<AskAIActionProposal proposal={card} />)
    act(() => void expect(answerPendingProposal("yes")).toBe("confirm"))
    await wait(4)
    expect(walletPrompt).toHaveBeenCalledTimes(1)
    expect(statuses()).toEqual(["running"])
    // The wallet is still open: nothing is given up.
    await wait(40)
    expect(statuses()).toEqual(["running"])
    act(() => {
      reportWalletCancelled(true)
      answerWallet("review")
    })
    await wait(3)
    expect(statuses()).toEqual(["running", "pending"])
    act(() => void expect(answerPendingProposal("yes")).toBe("confirm"))
    await wait(4)
    expect(walletPrompt).toHaveBeenCalledTimes(2)
  })

  it("a send still pending keeps its run, and a finished one is done", async () => {
    render(<AskAIActionProposal proposal={card} />)
    act(() => void answerPendingProposal("yes"))
    await wait(4)
    act(() => {
      reportActionFailure("Still pending", { pending: true })
      answerWallet("review")
    })
    await wait(8)
    expect(statuses()).toEqual(["running"])
    act(() => {
      reportActionFailure(null)
      answerWallet("success")
    })
    await wait(4)
    expect(statuses()).toEqual(["running", "done"])
    expect(screen.getByTestId("ask-ai-proposal-done")).toBeTruthy()
  })
})

describe("a saved card is one its network's form can run", () => {
  it("shows no card that would sell another token than ETH", () => {
    const swap: AskAIProposal = { proposed: true, type: "swap", from: "eth", to: "usdc", amount: "0.02", network: "sepolia" }
    expect(cardCannotRun(swap)).toBe(true)
    expect(cardCannotRun(swap, { status: "done" })).toBe(false)
    expect(cardCannotRun({ ...swap, network: "sandbox" })).toBe(false)
    const parts = persistedAssistantParts("m1", "ETH stays for gas.", { financialResults: [{ kind: "swap", payload: swap }] })
    expect(parts.some((part) => part.type === "data" && part.name === "action-proposal")).toBe(false)
  })

  it("names no dollars on a chain's Loop button", () => {
    const loop: AskAIProposal = { proposed: true, type: "action", product: "loop", kind: "loop", marketId: "usdc-usdt", amount: "50", leverage: "2" }
    expect(proposalButtonLabel({ ...loop, network: "sepolia" }, "Leverage")).toBe("Leverage")
    expect(proposalButtonLabel({ ...loop, network: "sandbox" }, "Leverage")).toBe("Leverage $50")
  })
})
