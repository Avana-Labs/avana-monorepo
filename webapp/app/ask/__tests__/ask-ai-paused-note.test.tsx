import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { AskAIPausedNote } from "../components/ask-ai-paused-note"
import { askAIPausedUntil, toFriendlyAskAIError } from "../components/ask-ai-thread"

// The bot guard's pause (Convex lib/askAI/botGuard.ts) reads as a calm note with the time it ends, not an error.
describe("Ask AI paused note", () => {
  const until = Date.now() + 3 * 60 * 60 * 1_000
  const paused = { data: { code: "ASK_AI_PAUSED", message: "Ask AI is paused for this session.", pausedUntil: until } }

  it("keeps the pause's end time from the server error", () => {
    expect(toFriendlyAskAIError(paused)).toEqual({ code: "ASK_AI_PAUSED", message: "Ask AI is paused for this session.", pausedUntil: until })
    expect(askAIPausedUntil(toFriendlyAskAIError(paused))).toBe(until)
    expect(askAIPausedUntil(toFriendlyAskAIError({ data: { code: "ASK_AI_RATE_LIMITED", message: "Slow down" } }))).toBeNull()
  })

  it("says until when, and that the rest of Avana works", () => {
    render(<AskAIPausedNote until={until} />)
    const note = screen.getByTestId("ask-ai-paused-note")
    expect(note).toHaveTextContent(/Ask AI is paused for this session until .+ because of unusually fast activity\./)
    expect(note).toHaveTextContent("Everything else in Avana works as normal.")
    expect(note.textContent).not.toContain("{time}")
  })
})
