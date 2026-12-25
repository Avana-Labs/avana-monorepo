import { render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import AskAIError from "../error"
import {
  FALLBACK_ASK_AI_ERROR,
  toFriendlyAskAIError,
} from "../components/ask-ai-thread"

describe("Ask AI client error mapping", () => {

  it("never leaks a raw Error message (no function path / request id)", () => {
    const friendly = toFriendlyAskAIError(new Error("[Request ID: abc] Server Error at askAIAgent:generateTurn"))
    expect(friendly.message).toBe(FALLBACK_ASK_AI_ERROR)
    expect(friendly.message).not.toContain("generateTurn")
    expect(friendly.message).not.toContain("Request ID")
  })

  it("shows the page's own error state, never a Convex stack trace, in development too", () => {
    vi.stubEnv("NODE_ENV", "development")
    const error = new Error("[CONVEX Q(askAI:listPage)] [Request ID: 6321] Server Error")
    error.stack = `${error.message}\n    at OptimisticQueryResults.queryResult (chunk.js:2541:19)`
    const { container } = render(<AskAIError error={error} reset={() => {}} />)
    expect(container.textContent).toContain("Ask AI couldn't load")
    expect(container.textContent).not.toMatch(/CONVEX|Request ID|queryResult/)
    vi.unstubAllEnvs()
  })
})
