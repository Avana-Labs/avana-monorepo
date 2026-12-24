// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Memory: the asker's earlier messages about this question, for the turn's context. The agent library's own search
 * across chats reads every chat stored for the person, deleted ones included, and hands the messages over
 * without saying which chat each is from. So the search runs here, and those chats' messages never reach the model.
 * Only finished messages are used: a stopped or failed answer is stored with words too, and quoting one back failed
 * every Memory turn of its owner (lib/askAI/plainHistory.ts says why).
 */
import { docsToModelMessages, sorted, type MessageDoc } from "@convex-dev/agent"
import type { ModelMessage } from "ai"

import { components, internal } from "../../_generated/api"
import type { ActionCtx } from "../../_generated/server"
import { ASK_AI_CONFIG } from "./config"
import { plainHistory } from "./plainHistory"

const MATCHES = 6

type MemoryTurn = { ownerSubject: string; threadId: string; promptMessageId: string; prompt: string }
type MemoryCtx = Pick<ActionCtx, "runAction" | "runQuery">

/** The earlier messages about this question; none when they cannot be read, so Memory never costs the answer. */
export async function earlierChatMessages(ctx: MemoryCtx, turn: MemoryTurn): Promise<ModelMessage[]> {
  try {
    return await searchEarlierChats(ctx, turn)
  } catch (error) {
    console.warn(`ask ai memory: ${error instanceof Error ? error.message : "failed"}`)
    return []
  }
}

async function searchEarlierChats(ctx: MemoryCtx, turn: MemoryTurn): Promise<ModelMessage[]> {
  if (!turn.prompt.trim()) return []
  const matches: MessageDoc[] = await ctx.runAction(components.agent.messages.searchMessages, {
    searchAllMessagesForUserId: turn.ownerSubject,
    threadId: turn.threadId,
    targetMessageId: turn.promptMessageId,
    text: turn.prompt,
    textSearch: true,
    limit: MATCHES,
    messageRange: { before: 1, after: 1 },
  })
  const found = matches.filter((message) => message.status === "success" && !message.tool)
  if (found.length === 0) return []
  const [closed, recent] = await Promise.all([
    ctx.runQuery(internal.askAIChats.closedToMemory, {
      ownerSubject: turn.ownerSubject,
      threadId: turn.threadId,
      threadIds: [...new Set(found.map((message) => message.threadId))],
    }),
    // This chat's last messages are in the context already.
    ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
      threadId: turn.threadId,
      excludeToolMessages: true,
      statuses: ["success"],
      order: "desc",
      upToAndIncludingMessageId: turn.promptMessageId,
      paginationOpts: { cursor: null, numItems: ASK_AI_CONFIG.recentMessageLimit },
    }),
  ])
  const skipThreads = new Set(closed)
  const skipMessages = new Set(recent.page.map((message) => message._id))
  return plainHistory(
    docsToModelMessages(sorted(found.filter((message) => !skipThreads.has(message.threadId) && !skipMessages.has(message._id)))),
  )
}
