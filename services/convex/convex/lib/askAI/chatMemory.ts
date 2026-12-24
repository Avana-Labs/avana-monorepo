// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Memory: the asker's earlier messages about this question, for the turn's context. The agent library's own search
 * across chats reads every chat stored for the person, deleted ones included, and hands the messages over
 * without saying which chat each is from. So the search runs here, and those chats' messages never reach the model.
 */
import { docsToModelMessages, sorted, type MessageDoc } from "@convex-dev/agent"
import type { ModelMessage } from "ai"

import { components, internal } from "../../_generated/api"
import type { ActionCtx } from "../../_generated/server"
import { ASK_AI_CONFIG } from "./config"

const MATCHES = 6

export async function earlierChatMessages(
  ctx: Pick<ActionCtx, "runAction" | "runQuery">,
  turn: { ownerSubject: string; threadId: string; promptMessageId: string; prompt: string },
): Promise<ModelMessage[]> {
  if (!turn.prompt.trim()) return []
  const found: MessageDoc[] = await ctx.runAction(components.agent.messages.searchMessages, {
    searchAllMessagesForUserId: turn.ownerSubject,
    threadId: turn.threadId,
    targetMessageId: turn.promptMessageId,
    text: turn.prompt,
    textSearch: true,
    limit: MATCHES,
    messageRange: { before: 1, after: 1 },
  })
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
  return docsToModelMessages(
    sorted(found.filter((message) => !message.tool && !skipThreads.has(message.threadId) && !skipMessages.has(message._id))),
  )
}
