// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The chat menu's own functions: pin a chat, and share a read-only copy of it by link. Rename, project, archive and
// delete are in askAI.ts. Nothing here erases a chat, a message or an image: a stopped link keeps its row.
import { v } from "convex/values"
import { components } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import { internalQuery, mutation, query } from "./_generated/server"
import { askAINetworkValidator, ownerSubjectIfAny, requireWritableThread, threadOnNetwork } from "./askAI"
import { liveShareOf, newShareToken, stopSharesOf } from "./lib/askAI/chatShares"
import { withoutOwnerAddress } from "./lib/askAI/shareText"

const chatRow = (thread: Doc<"askAIThreads">) => ({
  threadId: thread.threadId,
  title: thread.title,
  status: thread.status,
  createdAt: thread.createdAt,
  updatedAt: thread.updatedAt,
  ...(thread.projectId ? { projectId: thread.projectId } : {}),
})

/**
 * What the chat lists and menus need beyond the lists themselves: the pinned chats (newest pin first) and the live
 * share links.
 */
export const options = query({
  args: { network: v.optional(askAINetworkValidator) },
  handler: async (ctx, { network }) => {
    const ownerSubject = await ownerSubjectIfAny(ctx)
    if (!ownerSubject) return { pinned: [], shares: [] }
    const [pinned, shares] = await Promise.all([
      ctx.db
        .query("askAIThreads")
        .withIndex("by_owner_pinned", (q) => q.eq("ownerSubject", ownerSubject).gt("pinnedAt", 0))
        .order("desc")
        .collect(),
      ctx.db
        .query("askAIShares")
        .withIndex("by_owner_stopped", (q) => q.eq("ownerSubject", ownerSubject).eq("stoppedAt", undefined))
        .collect(),
    ])
    return {
      pinned: pinned
        .filter((thread) => thread.status === "active" && threadOnNetwork(thread, network))
        .map(chatRow),
      shares: shares.map((share) => ({ threadId: share.threadId, token: share.token, sharedAt: share.sharedAt })),
    }
  },
})

/** Pins a chat above the others, or takes the pin off. */
export const setPinned = mutation({
  args: { threadId: v.string(), pinned: v.boolean() },
  handler: async (ctx, { threadId, pinned }) => {
    const { thread } = await requireWritableThread(ctx, threadId)
    await ctx.db.patch(thread._id, { pinnedAt: pinned ? Date.now() : undefined })
    return { threadId, pinned }
  },
})

// ---------------------------------------------------------------------------------------------------------------------
// Share

/** Messages one read of a shared chat returns; the page reads on until there is no cursor. */
const SHARED_PAGE = 100

/**
 * Shares the chat as it is now, or brings a live link up to now. The link shows what was saved by `sharedAt`: a later
 * message stays out until the owner updates it, and so does an answer still being written now (`unfinished`).
 */
export const share = mutation({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    const { ownerSubject, thread } = await requireWritableThread(ctx, threadId)
    const now = Date.now()
    const { page } = await ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
      threadId,
      order: "desc",
      statuses: ["pending"],
      paginationOpts: { cursor: null, numItems: 50 },
    })
    const snapshot = { title: thread.title, sharedAt: now, unfinished: page.map((message) => message._id), updatedAt: now }
    const live = await liveShareOf(ctx, threadId)
    if (live) {
      await ctx.db.patch(live._id, snapshot)
      return { token: live.token, sharedAt: now }
    }
    const token = newShareToken()
    await ctx.db.insert("askAIShares", { token, threadId, ownerSubject, ...snapshot, createdAt: now })
    return { token, sharedAt: now }
  },
})

/** Ends the chat's link at once. Sharing again makes a new link; the old one stays dead. */
export const stopSharing = mutation({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    await requireWritableThread(ctx, threadId)
    return { stopped: (await stopSharesOf(ctx, threadId)) > 0 }
  },
})

/**
 * A shared chat, for anyone who holds its link: no sign-in. Only the title, the words, and the price charts of the
 * answers go out. Files and cards (which can show the owner's positions) are only counted, and the owner's address is
 * taken out of the text. Null for a link that is unknown, stopped, or whose chat was deleted.
 */
export const shared = query({
  args: { token: v.string(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { token, cursor }) => {
    if (!/^[0-9a-f]{48}$/.test(token)) return null
    const row = await ctx.db
      .query("askAIShares")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique()
    if (!row || row.stoppedAt) return null
    const thread = await ctx.db
      .query("askAIThreads")
      .withIndex("by_thread", (q) => q.eq("threadId", row.threadId))
      .unique()
    if (!thread || thread.status === "deleted") return null

    const result = await ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
      threadId: row.threadId,
      excludeToolMessages: true,
      statuses: ["success"],
      order: "asc",
      paginationOpts: { cursor: cursor ?? null, numItems: SHARED_PAGE },
    })
    const unfinished = new Set(row.unfinished)
    // `_creationTime` has fractions of a millisecond, `sharedAt` none: the whole millisecond of the share counts.
    const saved = result.page.filter((message) => message._creationTime < row.sharedAt + 1 && !unfinished.has(message._id))
    const files = await ctx.db
      .query("askAIImages")
      .withIndex("by_thread", (q) => q.eq("threadId", row.threadId))
      .collect()
    const messages = []
    for (const message of saved) {
      const role = message.message?.role
      if (role !== "user" && role !== "assistant") continue
      const text = withoutOwnerAddress(message.text ?? "", thread.ownerSubject)
      if (role === "user") {
        messages.push({ role, text, files: files.filter((file) => file.promptMessageId === message._id).length })
        continue
      }
      const parts = (
        await ctx.db
          .query("askAIMessageParts")
          .withIndex("by_message", (q) => q.eq("messageId", message._id))
          .first()
      )?.parts as { financialResults?: unknown[]; modeRun?: unknown; widgets?: Array<{ type?: unknown }> } | undefined
      messages.push({
        role,
        text,
        cards: (parts?.financialResults?.length ?? 0) + (parts?.modeRun ? 1 : 0),
        // A price chart is public market data.
        charts: (parts?.widgets ?? []).filter((widget) => widget?.type === "price_chart"),
      })
    }
    return {
      title: withoutOwnerAddress(row.title, thread.ownerSubject),
      sharedAt: row.sharedAt,
      messages,
      cursor: result.isDone ? null : result.continueCursor,
    }
  },
})

/** Of these chats, the ones an answer in `threadId` must not draw on: deleted, or no longer this person's. */
export const closedToMemory = internalQuery({
  args: { ownerSubject: v.string(), threadId: v.string(), threadIds: v.array(v.string()) },
  handler: async (ctx, { ownerSubject, threadId, threadIds }) => {
    const closed: string[] = []
    for (const id of new Set(threadIds)) {
      if (id === threadId) continue
      const thread = await ctx.db
        .query("askAIThreads")
        .withIndex("by_thread", (q) => q.eq("threadId", id))
        .unique()
      if (!thread || thread.ownerSubject !== ownerSubject || thread.status === "deleted") closed.push(id)
    }
    return closed
  },
})
