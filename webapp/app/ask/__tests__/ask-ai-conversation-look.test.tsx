import { cleanup } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

/**
 * The conversation: quotes picked from an answer go first in the
 * question, the bubble shows them muted behind a rule, a long question folds under "Show more", and images sit in a
 * row over the bubble.
 */
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("next/dynamic", () => ({ default: () => () => null }))
vi.mock("../components/ask-ai-side-panel", () => ({
  ASK_AI_COMPOSE_EVENT: "ask-ai:compose",
  AskAIPositionChip: () => null,
  AskAISettingsMenu: () => null,
}))
import { formatAskAIQuotes, splitAskAIQuotes } from "../components/ask-ai-quote"

afterEach(cleanup)

describe("quotes", () => {
  it("go first in the question as > lines and come back out of it", () => {
    const sent = formatAskAIQuotes(["Health factor 1.81\non the ETH loop", "Fee APY 2.4%"], "Why so low?")
    expect(sent).toBe("> Health factor 1.81\n> on the ETH loop\n\n> Fee APY 2.4%\n\nWhy so low?")
    expect(splitAskAIQuotes(sent)).toEqual({ quotes: ["Health factor 1.81\non the ETH loop", "Fee APY 2.4%"], body: "Why so low?" })
    expect(splitAskAIQuotes("No quote here\n> later line")).toEqual({ quotes: [], body: "No quote here\n> later line" })
  })
})
