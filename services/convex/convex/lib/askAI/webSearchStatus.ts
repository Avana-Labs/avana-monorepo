// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { AnswerPlanStep } from "./answerPlan"

/** The web search tool's name, as the agent and the chat both know it. */
export const WEB_SEARCH_TOOL = "web_search"

type Chunk = { type: string; toolName?: unknown; id?: unknown; toolCallId?: unknown }

/**
 * While the model searches the web, the running turn's plan row holds one web step (not done), so the chat's status
 * line can read "Searching the web"; when the last search ends, the step is done and the line goes back to thinking.
 * The streamed answer cannot say so itself: a search sends nothing for seconds, so its start waits in the stream
 * until the result arrives. Only for a turn with no plan of its own (a web question never has one).
 */
export function createWebSearchStatus(publish: (plan: AnswerPlanStep[]) => Promise<unknown>) {
  const running = new Set<string>()
  const ended = new Set<string>()
  let sent: Promise<unknown> = Promise.resolve()
  const send = (plan: AnswerPlanStep[]) => {
    sent = sent.then(() => publish(plan)).catch(() => undefined)
  }
  return {
    chunk(chunk: Chunk) {
      if (chunk.toolName !== WEB_SEARCH_TOOL) return
      const id = String(chunk.type === "tool-input-start" ? chunk.id : chunk.toolCallId)
      if (chunk.type === "tool-input-start" || chunk.type === "tool-call") {
        if (running.has(id) || ended.has(id)) return
        running.add(id)
        if (running.size === 1) send([{ tool: WEB_SEARCH_TOOL }])
      } else if (chunk.type === "tool-result" || chunk.type === "tool-error") {
        if (!running.delete(id)) return
        ended.add(id)
        if (running.size === 0) send([{ tool: WEB_SEARCH_TOOL, done: true }])
      }
    },
    /** A run that may search starts with no web step: an earlier run that ended mid-search never leaves it showing. */
    clear() {
      send([])
      return sent
    },
    /** Every status sent so far has landed (or failed quietly). */
    settled: () => sent,
  }
}
