// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The chat menu's backend: pins and share links. Every function answers only the chat's owner; a link shows the chat as
// it was shared, without who owns it, and dies with Stop sharing and Delete; nothing is ever erased.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api, components } from "../../convex/_generated/api"
import type { ActionCtx } from "../../convex/_generated/server"
import schema from "../../convex/schema"
import { earlierChatMessages } from "../../convex/lib/askAI/chatMemory"
import { hmacHex } from "../../convex/lib/keeperHealth"
import { withoutOwnerAddress } from "../../convex/lib/askAI/shareText"
import { ASK_AI_SEND_SHAPE } from "../../convex/askAI"

const modules = import.meta.glob("../../convex/**/*.*s")
const WALLET = "0x12ab00000000000000000000000000000000f3c1"
const OWNER = "ask-guest:menu-owner"
const OTHER = "ask-guest:menu-other"
const PAGE = { cursor: null, numItems: 50 }

function harness() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}
type Harness = ReturnType<typeof harness>
type Person = ReturnType<Harness["withIdentity"]>

/** A chat with one question and its answer, saved as a finished turn leaves them. */
async function chat(t: Harness, person: Person, subject: string, question: string, answer: string, network: "sandbox" | "sepolia" = "sandbox") {
  const { threadId } = await person.mutation(api.askAI.create, { network })
  await person.mutation(api.askAI.enqueueTurn, { threadId, prompt: question, clientRequestId: `${threadId}-1` })
  const messageId = await say(t, subject, threadId, "assistant", answer)
  return { threadId, messageId }
}

async function say(t: Harness, subject: string, threadId: string, role: "user" | "assistant", text: string, status: "success" | "pending" | "failed" = "success") {
  return await t.run(async (ctx) => {
    const { messages } = await ctx.runMutation(components.agent.messages.addMessages, {
      threadId,
      userId: subject,
      messages: [{ message: { role, content: text }, status }],
    })
    return messages[0]!._id
  })
}

const row = async (t: Harness, threadId: string) =>
  await t.run(async (ctx) =>
    ctx.db
      .query("askAIThreads")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId))
      .unique(),
  )

beforeEach(() => {
  // The turns' own generation is scheduled, never run: no test here calls a model.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] })
  vi.setSystemTime(new Date("2026-12-24T12:00:00Z"))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe("pinned chats", () => {
  test("list newest pin first, from every network, until unpinned or archived", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const first = await chat(t, owner, OWNER, "First", "One")
    const second = await chat(t, owner, OWNER, "Second", "Two")
    const elsewhere = await chat(t, owner, OWNER, "Elsewhere", "Three", "sepolia")
    for (const { threadId } of [first, second, elsewhere]) {
      vi.advanceTimersByTime(1_000)
      await owner.mutation(api.askAIChats.setPinned, { threadId, pinned: true })
    }
    const pinned = async () => (await owner.query(api.askAIChats.options, { network: "sandbox" })).pinned.map((p) => p.threadId)
    expect(await pinned()).toEqual([elsewhere.threadId, second.threadId, first.threadId])
    expect((await owner.query(api.askAIChats.options, {})).pinned.map((p) => p.threadId)).toEqual(await pinned())
    await owner.mutation(api.askAIChats.setPinned, { threadId: second.threadId, pinned: false })
    expect(await pinned()).toEqual([elsewhere.threadId, first.threadId])
    await owner.mutation(api.askAI.archive, { threadId: first.threadId })
    await owner.mutation(api.askAI.archive, { threadId: elsewhere.threadId })
    expect(await pinned()).toEqual([])
  })
})

describe("only the owner", () => {
  test("another person can pin, share or stop nothing, and sees nothing of it", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const other = t.withIdentity({ subject: OTHER })
    const { threadId } = await chat(t, owner, OWNER, "Mine", "Yes")
    await owner.mutation(api.askAIChats.setPinned, { threadId, pinned: true })
    await owner.mutation(api.askAIChats.share, { threadId })
    for (const call of [
      other.mutation(api.askAIChats.setPinned, { threadId, pinned: true }),
      other.mutation(api.askAIChats.share, { threadId }),
      other.mutation(api.askAIChats.stopSharing, { threadId }),
    ])
      await expect(call).rejects.toThrow("Thread not found")
    expect(await other.query(api.askAIChats.options, { network: "sandbox" })).toEqual({ pinned: [], shares: [] })
    // A page that asks before its session exists is answered empty, and reads nobody's chats.
    expect(await t.query(api.askAIChats.options, {})).toEqual({ pinned: [], shares: [] })
    expect(await t.query(api.askAI.listPage, { status: "active", paginationOpts: { cursor: null, numItems: 20 } })).toMatchObject({ page: [], isDone: true })
    expect(await t.query(api.askAI.quota, {})).toMatchObject({ used: 0, limit: 50, pausedUntil: null, sendShape: ASK_AI_SEND_SHAPE })
    await expect(t.mutation(api.askAIChats.setPinned, { threadId, pinned: true })).rejects.toThrow("Ask AI session required")
  })
})

describe("share links", () => {
  test("a link opens without signing in and shows the chat as it was shared, until it is updated", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const { threadId } = await chat(t, owner, OWNER, "What is a hub?", "A pool of liquidity.")
    expect((await owner.query(api.askAIChats.options, {})).shares).toEqual([])
    const { token } = await owner.mutation(api.askAIChats.share, { threadId })
    expect(token).toMatch(/^[0-9a-f]{48}$/)

    const words = async () => (await t.query(api.askAIChats.shared, { token }))!.messages.map((m) => m.text)
    expect(await words()).toEqual(["What is a hub?", "A pool of liquidity."])
    vi.advanceTimersByTime(1_000)
    await say(t, OWNER, threadId, "assistant", "Said later")
    expect(await words()).toEqual(["What is a hub?", "A pool of liquidity."])
    vi.advanceTimersByTime(1_000)
    expect((await owner.mutation(api.askAIChats.share, { threadId })).token).toBe(token)
    expect(await words()).toEqual(["What is a hub?", "A pool of liquidity.", "Said later"])
  })

  test("an answer still being written when the link is made stays out of it once it is finished", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const { threadId } = await chat(t, owner, OWNER, "One", "Two")
    const pending = await say(t, OWNER, threadId, "assistant", "Half", "pending")
    vi.advanceTimersByTime(1_000)
    const { token } = await owner.mutation(api.askAIChats.share, { threadId })
    await t.run(async (ctx) => {
      await ctx.runMutation(components.agent.messages.updateMessage, {
        messageId: pending,
        patch: { message: { role: "assistant", content: "The whole answer" }, status: "success" },
      })
    })
    const page = await t.query(api.askAIChats.shared, { token })
    expect(page!.messages.map((m) => m.text)).toEqual(["One", "Two"])
  })

  test("says nothing of who owns the chat, and only counts files and cards", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: WALLET })
    const { threadId, messageId } = await chat(t, owner, WALLET, `Is ${WALLET} healthy?`, "0x12ab…f3c1 is fine, 0x12ab...f3c1 too.")
    const project = await owner.mutation(api.askAI.createProject, { name: "Private project", network: "sandbox" })
    await owner.mutation(api.askAI.moveThreadToProject, { threadId, projectId: project.projectId })
    await t.run(async (ctx) => {
      await ctx.db.insert("askAIMessageParts", {
        threadId,
        messageId,
        parts: {
          // The holdings read beside "Is it healthy?" never shows as a card; the action card does.
          financialResults: [
            { kind: "portfolio", payload: { wallet: WALLET, netValue: "$48,201" } },
            { kind: "action", payload: { proposed: true, type: "action", product: "borrow", kind: "repay", marketId: "m-1", amount: "10" } },
          ],
          widgets: [{ type: "price_chart", series: [] }, { type: "other", secret: true }],
        },
        createdAt: Date.now(),
      })
    })
    await owner.mutation(api.askAI.rename, { threadId, title: `Risk of ${WALLET}` })
    const { token } = await owner.mutation(api.askAIChats.share, { threadId })
    const page = await t.query(api.askAIChats.shared, { token })
    const text = JSON.stringify(page).toLowerCase()
    for (const secret of [WALLET, "12ab", "f3c1", "48,201", "private project", project.projectId, threadId, "other"]) expect(text).not.toContain(secret.toLowerCase())
    expect(page!.messages).toEqual([
      { role: "user", text: "Is 0x•••• healthy?", files: 0 },
      { role: "assistant", text: "0x•••• is fine, 0x•••• too.", cards: 1, charts: [{ type: "price_chart", series: [] }] },
    ])
  })

  // "Cards are not shown in a shared chat" under answers that showed none: every saved read was counted as a card.
  test("counts only the cards the chat showed, an answer that used tools included", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const first = await chat(t, owner, OWNER, "What is my P/L?", "You are down $12.")
    const { threadId } = first
    await owner.mutation(api.askAI.enqueueTurn, { threadId, prompt: "Show my portfolio", clientRequestId: `${threadId}-2` })
    const toolCall = await say(t, OWNER, threadId, "assistant", "")
    const words = await say(t, OWNER, threadId, "assistant", "Here it is.")
    const portfolio = { kind: "portfolio", payload: { totals: { netValueUsd: 100 } } }
    await t.run(async (ctx) => {
      await ctx.db.insert("askAIMessageParts", { threadId, messageId: first.messageId, parts: { financialResults: [portfolio] }, createdAt: Date.now() })
      await ctx.db.insert("askAIMessageParts", { threadId, messageId: toolCall, answerMessageId: words, parts: { financialResults: [portfolio] }, createdAt: Date.now() })
    })
    const { token } = await owner.mutation(api.askAIChats.share, { threadId })
    const page = await t.query(api.askAIChats.shared, { token })
    const cards = Object.fromEntries(page!.messages.flatMap((message) => ("cards" in message ? [[message.text, message.cards]] : [])))
    expect(cards).toMatchObject({ "You are down $12.": 0, "Here it is.": 1 })
  })

  test("stop and delete end the link at once; a stopped link never opens again, and its row stays", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const { threadId } = await chat(t, owner, OWNER, "One", "Two")
    const first = (await owner.mutation(api.askAIChats.share, { threadId })).token
    await owner.mutation(api.askAIChats.stopSharing, { threadId })
    expect(await t.query(api.askAIChats.shared, { token: first })).toBeNull()

    const second = (await owner.mutation(api.askAIChats.share, { threadId })).token
    expect(second).not.toBe(first)
    await t.run(async (ctx) => {
      for (const turn of await ctx.db.query("askAITurns").collect()) await ctx.db.patch(turn._id, { status: "complete" })
    })
    expect(await owner.mutation(api.askAI.forget, { threadId })).toEqual({ forgotten: true })
    expect(await t.query(api.askAIChats.shared, { token: second })).toBeNull()
    expect(await t.run(async (ctx) => (await ctx.db.query("askAIShares").collect()).length)).toBe(2)
  })

  test("an unknown or malformed link opens nothing", async () => {
    const t = harness()
    for (const token of ["", "abc", "0".repeat(48), "../../etc"]) expect(await t.query(api.askAIChats.shared, { token })).toBeNull()
  })

  test("only the owner's address is hidden from the text", () => {
    const weth = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"
    expect(withoutOwnerAddress(`WETH is ${weth}, short 0xC02a…6Cc2`, WALLET)).toBe(`WETH is ${weth}, short 0xC02a…6Cc2`)
    expect(withoutOwnerAddress(`Send to ${WALLET.toUpperCase().replace("0X", "0x")}`, WALLET)).toBe("Send to 0x••••")
    expect(withoutOwnerAddress("0x12ab…f3c1", OWNER)).toBe("0x12ab…f3c1")
  })
})

describe("a deleted chat", () => {
  test("an open tab still on it reads empty, and its rows stay", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const { threadId } = await chat(t, owner, OWNER, "One", "A")
    await t.run(async (ctx) => {
      for (const turn of await ctx.db.query("askAITurns").collect()) await ctx.db.patch(turn._id, { status: "complete" })
    })
    const { title } = (await row(t, threadId))!
    await owner.mutation(api.askAI.forget, { threadId })
    // These two reads never throw at their owner; the others do.
    for (const streamArgs of [undefined, { kind: "list" as const, startOrder: 0 }, { kind: "deltas" as const, cursors: [] }])
      expect((await owner.query(api.askAI.messages, { threadId, paginationOpts: PAGE, streamArgs })).page).toEqual([])
    expect(await owner.query(api.askAI.turnQueue, { threadId })).toEqual([])
    await expect(owner.query(api.askAI.messageParts, { threadId })).rejects.toThrow("Thread not found")
    expect(await row(t, threadId)).toMatchObject({ status: "deleted", title })
    const stored = await t.run(async (ctx) => ctx.runQuery(components.agent.messages.listMessagesByThreadId, { threadId, order: "asc" }))
    expect(stored.page.map((m) => m.text)).toEqual(["One", "A"])
  })

  test("Memory never reads a deleted chat", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const open = await chat(t, owner, OWNER, "Zebra open question", "Open answer")
    const deleted = await chat(t, owner, OWNER, "Zebra deleted question", "Deleted answer")
    const asking = await chat(t, owner, OWNER, "Zebra now", "Now answer")
    const promptMessageId = await say(t, OWNER, asking.threadId, "user", "Zebra")
    const remembered = async () =>
      JSON.stringify(
        await t.action(async (ctx) =>
          earlierChatMessages(ctx as unknown as ActionCtx, { ownerSubject: OWNER, threadId: asking.threadId, promptMessageId, prompt: "Zebra" }),
        ),
      )
    const before = await remembered()
    for (const word of ["open", "deleted"]) expect(before).toContain(`Zebra ${word} question`)
    // This chat's own recent messages are in the context already.
    expect(before).not.toContain("Zebra now")

    await t.run(async (ctx) => {
      for (const turn of await ctx.db.query("askAITurns").collect()) await ctx.db.patch(turn._id, { status: "complete" })
    })
    await owner.mutation(api.askAI.forget, { threadId: deleted.threadId })
    const after = await remembered()
    expect(after).toContain("Zebra open question")
    expect(after).not.toMatch(/deleted/i)
    expect(open.threadId).not.toBe(asking.threadId)
  })

  // A stopped or failed answer is stored with words, and quoting it back failed every Memory turn.
  test("Memory quotes only finished answers, as words without the provider's ids", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const earlier = await chat(t, owner, OWNER, "Zebra earlier", "Zebra plain answer")
    await say(t, OWNER, earlier.threadId, "assistant", "Zebra stopped halfway", "failed")
    await t.run(async (ctx) => {
      const openai = { itemId: "msg_gone", reasoningEncryptedContent: null }
      await ctx.runMutation(components.agent.messages.addMessages, {
        threadId: earlier.threadId,
        userId: OWNER,
        messages: [{ status: "success", message: { role: "assistant", content: [{ type: "reasoning", text: "", providerOptions: { openai } }, { type: "text", text: "Zebra finished answer", providerOptions: { openai } }] } }],
      })
    })
    const asking = await owner.mutation(api.askAI.create, { network: "sandbox" })
    const promptMessageId = await say(t, OWNER, asking.threadId, "user", "Zebra")
    const turn = { ownerSubject: OWNER, threadId: asking.threadId, promptMessageId, prompt: "Zebra" }
    const remembered = JSON.stringify(await t.action(async (ctx) => earlierChatMessages(ctx as unknown as ActionCtx, turn)))
    expect(remembered).toContain("Zebra finished answer")
    expect(remembered).not.toMatch(/stopped halfway|msg_gone|reasoning/)
  })

  test("Memory that cannot be read leaves the answer to go on without it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const broken = { runAction: async () => Promise.reject(new Error("search down")), runQuery: async () => Promise.reject(new Error("search down")) }
    const turn = { ownerSubject: OWNER, threadId: "t", promptMessageId: "m", prompt: "Zebra" }
    await expect(earlierChatMessages(broken as unknown as ActionCtx, turn)).resolves.toEqual([])
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})

test("a guest's links and pins follow it to the wallet that signs in", async () => {
  vi.stubEnv("ASK_AI_CLAIM_SECRET", "claim-secret")
  const t = harness()
  const guest = t.withIdentity({ subject: OWNER })
  const wallet = t.withIdentity({ subject: WALLET })
  const shared = await chat(t, guest, OWNER, "Shared", "A")
  await guest.mutation(api.askAIChats.setPinned, { threadId: shared.threadId, pinned: true })
  const { token } = await guest.mutation(api.askAIChats.share, { threadId: shared.threadId })

  const expiresAt = Date.now() + 60_000
  const proof = await hmacHex("claim-secret", `${OWNER}.${WALLET}.${expiresAt}`)
  expect(await wallet.mutation(api.askAI.claimGuestThreads, { guestSubject: OWNER, expiresAt, proof })).toMatchObject({ done: true })
  expect(await wallet.query(api.askAIChats.options, { network: "sandbox" })).toMatchObject({
    pinned: [{ threadId: shared.threadId }],
    shares: [{ token }],
  })
  expect(await t.query(api.askAIChats.shared, { token })).not.toBeNull()
})

test("a chat's waiting and running messages move with it, however many chats there are", async () => {
  vi.stubEnv("ASK_AI_CLAIM_SECRET", "claim-secret")
  const t = harness()
  const guest = t.withIdentity({ subject: OWNER })
  const { threadId } = await guest.mutation(api.askAI.create, {})
  const { turnId } = await guest.mutation(api.askAI.enqueueTurn, { threadId, prompt: "What is Avana?", clientRequestId: "move" })
  // More chats than one call moves.
  await t.run(async (ctx) => {
    const { _id, _creationTime, ...row } = (await ctx.db.query("askAIThreads").first())!
    for (let i = 0; i < 250; i++) await ctx.db.insert("askAIThreads", { ...row, threadId, status: "archived" })
  })
  const expiresAt = Date.now() + 60_000
  const proof = await hmacHex("claim-secret", `${OWNER}.${WALLET}.${expiresAt}`)
  expect(await t.withIdentity({ subject: WALLET }).mutation(api.askAI.claimGuestThreads, { guestSubject: OWNER, expiresAt, proof })).toMatchObject({ done: false })
  expect(await t.run((ctx) => ctx.db.get(turnId))).toMatchObject({ ownerSubject: WALLET, status: "queued" })
})
