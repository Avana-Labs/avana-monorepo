// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Earlier messages as the model reads them: their words. A stored answer also carries OpenAI's ids for its reasoning and
 * text items, and the SDK sends such an id in place of the words; OpenAI refuses the whole request when one of them is
 * unknown to it (a stopped answer's, an expired one, any answer made with `store: false`).
 */
import type { ModelMessage } from "ai"

export function plainHistory(messages: readonly ModelMessage[]): ModelMessage[] {
  return messages.flatMap((message): ModelMessage[] => {
    // A tool's result cannot go without its call, which is left out below.
    if (message.role === "tool") return []
    if (message.role !== "assistant" || typeof message.content === "string") return [message]
    const content = message.content.flatMap((part) => {
      if (part.type !== "text" || !part.text.trim()) return []
      // Which text was the final answer: OpenAI asks for it back with the words.
      const phase = part.providerOptions?.openai?.phase
      return [{ type: "text" as const, text: part.text, ...(phase ? { providerOptions: { openai: { phase } } } : {}) }]
    })
    return content.length > 0 ? [{ role: "assistant", content }] : []
  })
}
