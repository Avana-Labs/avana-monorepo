import { describe, expect, test } from "vitest"
import type { AnswerPlanStep } from "../../convex/lib/askAI/answerPlan"
import { createWebSearchStatus } from "../../convex/lib/askAI/webSearchStatus"

function recorder() {
  const sent: AnswerPlanStep[][] = []
  const status = createWebSearchStatus(async (plan) => {
    sent.push(plan)
  })
  return { sent, status }
}

describe("web search status on the running turn", () => {
  test("a search shows its step while it runs and marks it done when the result arrives", async () => {
    const { sent, status } = recorder()
    status.chunk({ type: "tool-input-start", id: "ws_1", toolName: "web_search" })
    status.chunk({ type: "tool-input-end", id: "ws_1" })
    status.chunk({ type: "tool-call", toolCallId: "ws_1", toolName: "web_search" })
    await status.settled()
    expect(sent).toEqual([[{ tool: "web_search" }]])
    status.chunk({ type: "tool-result", toolCallId: "ws_1", toolName: "web_search" })
    await status.settled()
    expect(sent).toEqual([[{ tool: "web_search" }], [{ tool: "web_search", done: true }]])
  })

  test("two searches at once end only when the last one does", async () => {
    const { sent, status } = recorder()
    status.chunk({ type: "tool-input-start", id: "a", toolName: "web_search" })
    status.chunk({ type: "tool-input-start", id: "b", toolName: "web_search" })
    status.chunk({ type: "tool-result", toolCallId: "a", toolName: "web_search" })
    await status.settled()
    expect(sent).toEqual([[{ tool: "web_search" }]])
    status.chunk({ type: "tool-error", toolCallId: "b", toolName: "web_search" })
    await status.settled()
    expect(sent.at(-1)).toEqual([{ tool: "web_search", done: true }])
  })

  test("other tools and words send nothing", async () => {
    const { sent, status } = recorder()
    status.chunk({ type: "text-delta" })
    status.chunk({ type: "tool-call", toolCallId: "r1", toolName: "read_portfolio" })
    status.chunk({ type: "tool-result", toolCallId: "r1", toolName: "read_portfolio" })
    await status.settled()
    expect(sent).toEqual([])
  })

  test("clear drops a step an earlier run left, in order with what follows", async () => {
    const { sent, status } = recorder()
    await status.clear()
    status.chunk({ type: "tool-call", toolCallId: "ws_2", toolName: "web_search" })
    await status.settled()
    expect(sent).toEqual([[], [{ tool: "web_search" }]])
  })

  test("a status that fails to send never breaks the answer", async () => {
    const status = createWebSearchStatus(() => Promise.reject(new Error("offline")))
    status.chunk({ type: "tool-call", toolCallId: "ws_3", toolName: "web_search" })
    await expect(status.settled()).resolves.toBeUndefined()
  })
})
