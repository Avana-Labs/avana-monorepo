import { describe, expect, it, vi } from "vitest"

/**
 * A ~900-character question with two quote-replies ended once on "The response stopped" (23 Dec). The send side meets
 * no length check short of the storage bound, and the server reads the quotes exactly as the composer writes them.
 */
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("../components/ask-ai-side-panel", () => ({
  ASK_AI_COMPOSE_EVENT: "ask-ai:compose",
  AskAIPositionChip: () => null,
  AskAISettingsMenu: () => null,
}))

import { isOverAskAILimit } from "../components/ask-ai-thread"
import { formatAskAIQuotes, splitAskAIQuotes } from "../components/ask-ai-quote"
import { questionWords, splitQuotedPrompt } from "@/convex/lib/askAI/quotes"
import { routeAskAITurn } from "@/convex/lib/askAI/domainGate"

const QUOTES = [
  "Your lowest health factor is 1.42 on the WETH / GHO loop at 2.55x.\nIf ETH falls 20%, it drops to 1.13, still above 1.",
  "Earn pays 4.20% deposit APY on USDC with a +0.55% risk premium, and the GHO borrow costs 5.02% APY plus a risk premium of 0.51% to 2.54%, depending on the collateral pledged. ".repeat(2).trim(),
]
const BODY =
  "Thanks, that helps a lot. For the loop, how far would ETH have to fall before the health factor reaches 1, and would adding collateral or repaying part of the GHO debt move it further? For Earn, is the premium paid on top of the APY every day, and does it change when more people deposit? Please keep it short, with the figures for each, and say what you would do first, and why."

describe("a long quote-reply on its way to the server", () => {
  const sent = formatAskAIQuotes(QUOTES, BODY)

  it("is the size that failed and far inside the storage bound", () => {
    expect(sent.length).toBeGreaterThan(850)
    expect(sent.length).toBeLessThan(1_000)
    expect(isOverAskAILimit(sent)).toBe(false)
    // Twenty such quotes still go: there is no 2,000 cap anywhere on the way.
    expect(isOverAskAILimit(formatAskAIQuotes(Array(20).fill(QUOTES[1]), BODY))).toBe(false)
  })

  it("is read by the server exactly as the bubble reads it", () => {
    expect(splitQuotedPrompt(sent)).toEqual(splitAskAIQuotes(sent))
    expect(questionWords(sent)).toBe(BODY)
    const plain = "No quote here\n> later line"
    expect(splitQuotedPrompt(plain)).toEqual(splitAskAIQuotes(plain))
  })

  it("routes on the person's words, so a request after the quotes keeps its card", () => {
    expect(routeAskAITurn(formatAskAIQuotes(QUOTES, "Borrow 100 USDC")).tools).toEqual(["propose_action"])
    // A question past 2,000 characters keeps its tools (the router's old cap routed it to none).
    const long = formatAskAIQuotes(Array(10).fill(QUOTES[1]), "What is my health factor now?")
    expect(long.length).toBeGreaterThan(2_000)
    expect(routeAskAITurn(long).tools.length).toBeGreaterThan(0)
  })
})
