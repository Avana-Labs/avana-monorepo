
import { describe, expect, it } from "vitest"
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
})
