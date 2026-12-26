// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAIStarterRows } from "../components/ask-ai-starter-rows"
import { ASK_AI_SUGGESTIONS, askAISuggestionsFor } from "../components/ask-ai-suggestions"

const shown = () => within(screen.getByTestId("ask-ai-starters")).getAllByRole("button").map((button) => button.textContent)

describe("the starters a visitor sees", () => {
  afterEach(cleanup)

  it("a guest with no wallet only gets starters that answer without one", () => {
    render(<AskAIStarterRows guest onPick={() => undefined} />)
    expect(shown()).toEqual(["Find GHO markets", "Best place to earn on USDC", "Chart ETH, 30 days"])
    for (const prompt of ["Analyze my positions", "How much can I borrow?", "What if ETH falls 20%?"])
      expect(askAISuggestionsFor(true).map((row) => row.prompt)).not.toContain(prompt)
  })

  it("a signed-in wallet or the Sandbox keeps its own starters", () => {
    render(<AskAIStarterRows onPick={() => undefined} />)
    expect(shown()).toEqual(ASK_AI_SUGGESTIONS.slice(0, 3).map((row) => row.prompt))
    expect(askAISuggestionsFor(false)).toBe(ASK_AI_SUGGESTIONS)
  })
})
