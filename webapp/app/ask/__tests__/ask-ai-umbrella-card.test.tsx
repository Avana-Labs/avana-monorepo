import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const submitted = vi.fn()
const available = vi.fn(() => true)
// The cards read the wallet's sessions: these render inside one, as the Ask AI page does (a chain visitor without one
// is asked for a wallet instead, ask-ai-proposal-no-session.test.tsx).
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (original) => {
  const { createContext } = await import("react")
  return { ...(await original<object>()), AvanaIdentityContext: createContext<unknown>({ walletId: "0x00000000000000000000000000000000000000c1" }) }
})
vi.mock("@/app/components/action-page/action-page-client", () => ({ ActionPageClient: () => null }))
vi.mock("@/app/actions/swap/swap-page-client", () => ({ SwapPageClient: () => null }))
vi.mock("@/app/umbrella/umbrella-card-available", () => ({ umbrellaCardAvailable: () => available() }))
vi.mock("@/app/umbrella/umbrella-stake-card", () => ({
  UmbrellaStakeCard: (p: { tab?: string; asset?: string; amount?: string }) => (
    <button data-testid="action-footer-primary" data-look="ready" onClick={() => submitted(p)}>
      {`${p.tab}/${p.asset}/${p.amount}`}
    </button>
  ),
}))

import { AskAIActionProposal, AskAIProposalPreview } from "../components/ask-ai-action-proposal"
import { preloadAskAIActionForms } from "../components/ask-ai-lazy"
import { answerPendingProposal } from "../components/ask-ai-voice"

// Fetched ahead in the app; the tests draw the loaded parts.
await preloadAskAIActionForms()

const stake = { proposed: true, type: "action", product: "umbrella", kind: "stake", assetId: "sandbox:gho", amount: "100" } as const

afterEach(() => {
  cleanup()
  submitted.mockReset()
  available.mockReturnValue(true)
  vi.useRealTimers()
})

describe("Ask AI Umbrella stake proposal", () => {
  it("opens the Umbrella card on Stake, on the proposal's reserve, with its amount", () => {
    render(<AskAIProposalPreview proposal={stake} />)
    expect(screen.getByTestId("action-footer-primary").textContent).toBe("stake/GHO/100")
  })

  it("opens Unstake for an unstake proposal", () => {
    render(<AskAIProposalPreview proposal={{ ...stake, kind: "unstake", assetId: "stkUSDC" }} />)
    expect(screen.getByTestId("action-footer-primary").textContent).toBe("unstake/USDC/100")
  })

  it("yes opens the card and presses its one action", async () => {
    vi.useFakeTimers()
    render(<AskAIActionProposal proposal={stake} />)
    expect(screen.getByTestId("ask-ai-proposal").tagName).toBe("BUTTON")
    act(() => void expect(answerPendingProposal("yes")).toBe("confirm"))
    await act(async () => void vi.advanceTimersByTime(400))
    expect(submitted).toHaveBeenCalledTimes(1)
    expect(answerPendingProposal("yes")).toBeNull()
  })

  it("stays a link to /umbrella where Umbrella is not configured, and takes no answer", () => {
    available.mockReturnValue(false)
    render(<AskAIActionProposal proposal={stake} />)
    expect(screen.getByTestId("ask-ai-proposal").getAttribute("href")).toBe("/umbrella?tab=stake&asset=gho&amount=100")
    expect(answerPendingProposal("yes")).toBeNull()
  })
})
