import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/components/action-page/action-page-client", () => ({ ActionPageClient: () => <div data-testid="action" /> }))
vi.mock("@/app/swap/swap-page-client", () => ({ SwapPageClient: () => <div data-testid="swap" /> }))
const getStarted = vi.fn()
vi.mock("@/app/lib/transact-access", () => ({
  useTransactAccessCta: () => ({ label: "Connect wallet", href: "/get-started", onClick: (event?: { preventDefault: () => void }) => (event?.preventDefault(), getStarted()) }),
}))

import { AskAIProposalPreview, asProposal } from "../components/ask-ai-action-proposal"

afterEach(cleanup)

// 22 Dec live Sepolia check, signed out: an earlier conversation reopened with a Borrow card, the card asked for the
// wallet's sessions that a visitor without a wallet has none of, and "Ask AI couldn't load" replaced the whole page.
describe("an Ask AI action card without a wallet session", () => {
  it.each([
    asProposal({ proposed: true, type: "action", product: "borrow", kind: "borrow", assetId: "gho" })!,
    asProposal({ proposed: true, type: "swap", from: "usdc", to: "gho" })!,
  ])("asks for a wallet instead of opening the form", (proposal) => {
    render(<AskAIProposalPreview proposal={proposal} />)
    expect(screen.getByText("Connect a wallet first.")).toBeTruthy()
    expect(screen.queryByTestId("action")).toBeNull()
    expect(screen.queryByTestId("swap")).toBeNull()
  })

  // 23 Dec review: "Connect a wallet first." had no way to connect.
  it("gives the reply the app's Connect wallet button, which starts the header's connect step", () => {
    getStarted.mockClear()
    render(<AskAIProposalPreview proposal={asProposal({ proposed: true, type: "action", product: "lend", kind: "deposit", assetId: "usdc", amount: "100" })!} />)
    const button = screen.getByRole("link", { name: "Connect wallet" })
    expect(button.getAttribute("href")).toBe("/get-started")
    fireEvent.click(button)
    expect(getStarted).toHaveBeenCalledTimes(1)
  })
})
