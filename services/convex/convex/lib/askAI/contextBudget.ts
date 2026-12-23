// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Ask AI's context: 50,000 tokens a turn (Josue, 23 Dec 2026), the figure the input's meter counts against. The
 * question being answered always goes in whole; earlier messages (the chat's recent ones, then those found in other
 * chats) are dropped oldest first until the turn fits. The instructions, tool list and answer take a fixed share.
 */
import type { ModelMessage } from "ai"

import { ASK_AI_CONFIG } from "./config"

export const ASK_AI_CONTEXT_TOKENS = ASK_AI_CONFIG.contextWindowTokens
/** Instructions, tool schemas and the answer's own tokens (maxOutputTokens), kept out of the history's share. */
export const ASK_AI_CONTEXT_RESERVED_TOKENS = 15_000
/** What an attached image or file part counts for (its bytes are not text the model reads one by one). */
const FILE_PART_TOKENS = 1_000

/** A rough token count: ~4 characters a token for text, a flat share for an image or file. */
export function estimateMessageTokens(message: ModelMessage): number {
  const content = message.content
  if (typeof content === "string") return Math.ceil(content.length / 4)
  let tokens = 0
  for (const part of content as ReadonlyArray<{ type: string; text?: string }>) {
    if (part.type === "image" || part.type === "file") tokens += FILE_PART_TOKENS
    else if (typeof part.text === "string") tokens += Math.ceil(part.text.length / 4)
    else tokens += Math.ceil(JSON.stringify(part).length / 4)
  }
  return tokens
}

const total = (messages: readonly ModelMessage[]) => messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0)

/** The default order (other chats' matches, this chat's recent messages, then the question), trimmed to the budget. */
export function fitAskAIContext(
  args: {
    search: ModelMessage[]
    recent: ModelMessage[]
    inputMessages: ModelMessage[]
    inputPrompt: ModelMessage[]
    existingResponses: ModelMessage[]
  },
  budget = ASK_AI_CONTEXT_TOKENS - ASK_AI_CONTEXT_RESERVED_TOKENS,
): ModelMessage[] {
  const kept = [...args.inputMessages, ...args.inputPrompt, ...args.existingResponses]
  let room = budget - total(kept)
  // Newest first: the recent messages nearest the question are worth most, then the other chats' matches.
  const recent: ModelMessage[] = []
  for (let index = args.recent.length - 1; index >= 0; index--) {
    const cost = estimateMessageTokens(args.recent[index]!)
    if (cost > room) break
    room -= cost
    recent.unshift(args.recent[index]!)
  }
  const search: ModelMessage[] = []
  for (let index = args.search.length - 1; index >= 0; index--) {
    const cost = estimateMessageTokens(args.search[index]!)
    if (cost > room) break
    room -= cost
    search.unshift(args.search[index]!)
  }
  return [...search, ...recent, ...args.inputMessages, ...args.inputPrompt, ...args.existingResponses]
}
