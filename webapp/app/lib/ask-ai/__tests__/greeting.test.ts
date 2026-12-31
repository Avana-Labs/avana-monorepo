import { describe, expect, it } from "vitest"
import { ASK_AI_RETURNING_PICK, formatAskAIGreeting } from "../greeting"

const morning = new Date(2026, 0, 5, 9, 0, 0)

describe("the welcome-back greeting", () => {
  it("is never said to a first-time visitor", () => {
    expect(formatAskAIGreeting(null, morning, { guest: true, pick: ASK_AI_RETURNING_PICK })).toBe("Good morning!")
  })

  it("greets someone with past chats", () => {
    expect(formatAskAIGreeting(null, morning, { pick: ASK_AI_RETURNING_PICK, returning: true })).toBe("Back at it again?")
    expect(formatAskAIGreeting("Ana Lee", morning, { pick: ASK_AI_RETURNING_PICK, returning: true })).toBe("Back at it again, Ana Lee?")
  })

  it("leaves the other lines as they are", () => {
    expect(formatAskAIGreeting(null, morning, { pick: 2 })).toBe("Good to see you!")
  })
})
