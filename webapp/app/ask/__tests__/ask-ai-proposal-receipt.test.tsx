import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/avana-session/avana-sessions-context", async (original) => {
  const { createContext } = await import("react")
  return { ...(await original<object>()), AvanaIdentityContext: createContext<unknown>({ walletId: "0x00000000000000000000000000000000000000c1" }) }
})
vi.mock("@/app/components/action-page/action-page-client", () => ({
  ActionPageClient: () => <button data-testid="action-footer-primary" data-look="ready">Deposit USDC</button>,
}))
vi.mock("@/app/actions/swap/swap-page-client", () => ({ SwapPageClient: () => null }))
const mutation = vi.fn()
vi.mock("../ask-ai-convex-boundary", () => ({ askAIBackendClient: () => ({ mutation }) }))
const media = vi.hoisted(() => ({ wide: false }))
vi.mock("@/app/lib/use-media-query", () => ({ useMediaQuery: () => media.wide }))

import { AskAIActionProposal, type AskAIProposal } from "../components/ask-ai-action-proposal"

const deposit = (outcome?: { status: "replaced" | "done"; label?: string }): AskAIProposal => ({
  proposed: true,
  type: "action",
  product: "lend",
  kind: "deposit",
  assetId: "usdc",
  amount: "10",
  saved: { messageId: "m1", index: 0, ...(outcome ? { outcome } : {}) },
})

afterEach(() => {
  cleanup()
  media.wide = false
  mutation.mockReset()
  document.body.innerHTML = ""
})

describe("an Ask AI card's receipt says what ran", () => {
  it("saves and shows the receipt's own amount after the card's amount was changed", async () => {
    mutation.mockResolvedValue({ ok: true })
    render(<AskAIActionProposal proposal={deposit()} />)
    await act(async () => void fireEvent.click(screen.getByTestId("ask-ai-proposal")))
    const stage = document.createElement("div")
    stage.dataset.testid = "action-success-stage"
    stage.dataset.receipt = "Deposit 11.00 USDC"
    stage.dataset.receiptFee = "$0.01"
    await act(async () => {
      ;(document.querySelector("[data-ask-ai-proposal-dialog]") ?? document.body).append(stage)
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(mutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "done", label: "Deposit 11.00 USDC", fee: "$0.01" }))
    // The receipt's Done brings back an empty form: the card closes and only its "Done" line stays.
    await act(async () => {
      stage.remove()
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(document.querySelector("[data-ask-ai-proposal-dialog]")).toBeNull()
    expect(screen.queryByTestId("action-footer-primary")).toBeNull()
    expect(screen.getByTestId("ask-ai-proposal-done").textContent).toContain("Deposit 11.00 USDC")
  })

  it("a card shown again further down the chat leaves no live button in its first place", () => {
    render(<AskAIActionProposal proposal={deposit({ status: "replaced" })} />)
    expect(screen.queryByTestId("ask-ai-proposal")).toBeNull()
    expect(screen.queryByTestId("ask-ai-proposal-inline")).toBeNull()
    expect(screen.queryByTestId("action-footer-primary")).toBeNull()
  })

  it("an action card in the chat has the same full-width frame as the other cards, and no heading of its own", async () => {
    media.wide = true
    render(<AskAIActionProposal proposal={deposit()} />)
    const inline = screen.getByTestId("ask-ai-proposal-inline")
    expect(inline.className).not.toMatch(/max-w-/)
    const frame = inline.querySelector("section")!
    expect(frame.className).toContain("w-full")
    expect(frame.className).toContain("rounded-radius-xl")
    expect(frame.querySelector("[data-testid=ask-ai-result-title]")).toBeNull()
    expect(await screen.findByTestId("action-footer-primary")).toBeInTheDocument()
  })
})
