// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI projects: named groups of chats per person, one list on every network. Create, rename, delete (only hidden; its
// chats go back to Recents, never deleted), move a chat in and out, ownership checks, and a guest's projects
// following its chats to the wallet that signs in.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, describe, expect, test, vi } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import schema from "../../convex/schema"
import { hmacHex } from "../../convex/lib/keeperHealth"

const modules = import.meta.glob("../../convex/**/*.*s")
const OWNER = "ask-guest:projects-owner"
const OTHER = "ask-guest:projects-other"
const WALLET = "0x00000000000000000000000000000000000000a1"
const PAGE = { cursor: null, numItems: 50 }

function harness() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

afterEach(() => {
  vi.unstubAllEnvs()
})

async function threadRow(t: ReturnType<typeof harness>, threadId: string) {
  return await t.run(async (ctx) =>
    ctx.db
      .query("askAIThreads")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId))
      .unique(),
  )
}

describe("Ask AI projects", () => {
  test("creates, lists, renames and trims a project, one list on both networks", async () => {
    vi.useFakeTimers()
    try {
      const t = harness()
      const owner = t.withIdentity({ subject: OWNER })
      const created = await owner.mutation(api.askAI.createProject, { name: "  Uniswap \n positions ", network: "sandbox" })
      expect(created.name).toBe("Uniswap positions")
      vi.advanceTimersByTime(1_000)
      await owner.mutation(api.askAI.createProject, { name: "Balancer", network: "sepolia" })

      const names = async (network?: "sandbox" | "sepolia") =>
        (await owner.query(api.askAI.listProjects, network ? { network } : {})).map((p) => p.name)
      expect(await names()).toEqual(["Balancer", "Uniswap positions"])
      expect(await names("sandbox")).toEqual(["Balancer", "Uniswap positions"])
      expect(await names("sepolia")).toEqual(["Balancer", "Uniswap positions"])

      vi.advanceTimersByTime(1_000)
      await owner.mutation(api.askAI.renameProject, { projectId: created.projectId, name: "Uniswap" })
      expect(await names()).toEqual(["Uniswap", "Balancer"])
      // A page that names no network still makes a project.
      expect((await owner.mutation(api.askAI.createProject, { name: "Plain" })).name).toBe("Plain")
    } finally {
      vi.useRealTimers()
    }
  })

  test("refuses an empty or over-long name (the chat title's 80 characters)", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    await expect(owner.mutation(api.askAI.createProject, { name: "   ", network: "sandbox" })).rejects.toThrow(/1 to 80/)
    await expect(owner.mutation(api.askAI.createProject, { name: "x".repeat(81), network: "sandbox" })).rejects.toThrow(/1 to 80/)
    const ok = await owner.mutation(api.askAI.createProject, { name: "x".repeat(80), network: "sandbox" })
    await expect(owner.mutation(api.askAI.renameProject, { projectId: ok.projectId, name: "" })).rejects.toThrow(/1 to 80/)
  })

  test("has no cap on projects or on the chats in one", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    for (let i = 0; i < 30; i++) await owner.mutation(api.askAI.createProject, { name: `P${i}`, network: "sandbox" })
    expect(await owner.query(api.askAI.listProjects, { network: "sandbox" })).toHaveLength(30)
  })

  test("moves a chat into a project and back to Recents; listPage carries projectId", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const { projectId } = await owner.mutation(api.askAI.createProject, { name: "Uniswap", network: "sandbox" })
    const chat = await owner.mutation(api.askAI.create, { network: "sandbox" })
    const loose = await owner.mutation(api.askAI.create, { network: "sandbox" })

    await owner.mutation(api.askAI.moveThreadToProject, { threadId: chat.threadId, projectId })
    const inside = await owner.query(api.askAI.projectThreads, { projectId, paginationOpts: PAGE })
    expect(inside.page.map((row) => row.threadId)).toEqual([chat.threadId])
    const listed = await owner.query(api.askAI.listPage, { status: "active", paginationOpts: PAGE })
    expect(listed.page.find((row) => row.threadId === chat.threadId)?.projectId).toBe(projectId)
    expect(listed.page.find((row) => row.threadId === loose.threadId)?.projectId).toBeUndefined()

    await owner.mutation(api.askAI.moveThreadToProject, { threadId: chat.threadId, projectId: null })
    expect((await owner.query(api.askAI.projectThreads, { projectId, paginationOpts: PAGE })).page).toEqual([])
    expect((await threadRow(t, chat.threadId))?.projectId).toBeUndefined()
  })

  test("a chat started inside a project opens there", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const { projectId } = await owner.mutation(api.askAI.createProject, { name: "Uniswap", network: "sandbox" })
    const chat = await owner.mutation(api.askAI.create, { network: "sandbox", projectId })
    expect(chat.projectId).toBe(projectId)
    expect((await owner.query(api.askAI.projectThreads, { projectId, paginationOpts: PAGE })).page.map((r) => r.threadId)).toEqual([
      chat.threadId,
    ])
    // A chat started on the other network opens in the same project.
    const elsewhere = await owner.mutation(api.askAI.create, { network: "sepolia", projectId })
    expect(elsewhere.projectId).toBe(projectId)
  })

  test("deleting a project only hides it: its chats, messages and images stay and go back to Recents", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const { projectId } = await owner.mutation(api.askAI.createProject, { name: "Uniswap", network: "sandbox" })
    const chat = await owner.mutation(api.askAI.create, { network: "sandbox", projectId })
    await owner.mutation(api.askAI.enqueueTurn, { threadId: chat.threadId, prompt: "Uniswap LP fees?", clientRequestId: "proj-1" })
    const archived = await owner.mutation(api.askAI.create, { network: "sandbox", projectId })
    await owner.mutation(api.askAI.archive, { threadId: archived.threadId })

    const result = await owner.mutation(api.askAI.deleteProject, { projectId })
    expect(result).toEqual({ deleted: true, released: 2 })
    expect(await owner.query(api.askAI.listProjects, { network: "sandbox" })).toEqual([])

    // The project row is kept as a record; both chats are still the owner's, out of the project.
    await t.run(async (ctx) => {
      const project = await ctx.db.get(projectId)
      expect(project).toMatchObject({ status: "deleted", name: "Uniswap" })
      expect(typeof project?.deletedAt).toBe("number")
    })
    for (const id of [chat.threadId, archived.threadId]) {
      const row = await threadRow(t, id)
      expect(row?.projectId).toBeUndefined()
      expect(row?.status).not.toBe("deleted")
    }
    const recents = await owner.query(api.askAI.listPage, { status: "active", paginationOpts: PAGE })
    expect(recents.page.map((row) => row.threadId)).toContain(chat.threadId)
    expect(await owner.query(api.askAI.turnQueue, { threadId: chat.threadId })).toEqual([
      expect.objectContaining({ prompt: "Uniswap LP fees?" }),
    ])
    // A deleted project takes no more chats, renames or deletes.
    await expect(owner.mutation(api.askAI.moveThreadToProject, { threadId: chat.threadId, projectId })).rejects.toThrow(
      "Project not found",
    )
    await expect(owner.mutation(api.askAI.renameProject, { projectId, name: "Again" })).rejects.toThrow("Project not found")
    await expect(owner.mutation(api.askAI.deleteProject, { projectId })).rejects.toThrow("Project not found")
  })

  test("a large project's chats all go back to Recents across scheduled runs", async () => {
    vi.useFakeTimers()
    try {
      const t = harness()
      const owner = t.withIdentity({ subject: OWNER })
      const { projectId } = await owner.mutation(api.askAI.createProject, { name: "Big", network: "sandbox" })
      await t.run(async (ctx) => {
        for (let i = 0; i < 450; i++)
          await ctx.db.insert("askAIThreads", {
            threadId: `big-${i}`,
            ownerSubject: OWNER,
            title: `Chat ${i}`,
            status: "active",
            network: "sandbox",
            projectId,
            createdAt: i,
            updatedAt: i,
          })
      })
      expect(await owner.mutation(api.askAI.deleteProject, { projectId })).toEqual({ deleted: true, released: 200 })
      await t.finishAllScheduledFunctions(vi.runAllTimers)
      const left = await t.run(async (ctx) =>
        ctx.db
          .query("askAIThreads")
          .withIndex("by_project_status_updated", (q) => q.eq("projectId", projectId))
          .collect(),
      )
      expect(left).toEqual([])
      expect(await t.run(async (ctx) => (await ctx.db.query("askAIThreads").collect()).length)).toBe(450)
    } finally {
      vi.useRealTimers()
    }
  })

  test("a live project keeps its chats if a stray release run reaches it", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const { projectId } = await owner.mutation(api.askAI.createProject, { name: "Live", network: "sandbox" })
    const chat = await owner.mutation(api.askAI.create, { network: "sandbox", projectId })
    expect(await t.mutation(internal.askAI.releaseProjectChats, { projectId })).toBe(0)
    expect((await threadRow(t, chat.threadId))?.projectId).toBe(projectId)
  })

  test("another person can neither see, rename, delete, fill nor read a project", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const other = t.withIdentity({ subject: OTHER })
    const { projectId } = await owner.mutation(api.askAI.createProject, { name: "Mine", network: "sandbox" })
    const ownerChat = await owner.mutation(api.askAI.create, { network: "sandbox" })
    const otherChat = await other.mutation(api.askAI.create, { network: "sandbox" })

    expect(await other.query(api.askAI.listProjects, { network: "sandbox" })).toEqual([])
    await expect(other.mutation(api.askAI.renameProject, { projectId, name: "Theirs" })).rejects.toThrow("Project not found")
    await expect(other.mutation(api.askAI.deleteProject, { projectId })).rejects.toThrow("Project not found")
    await expect(other.query(api.askAI.projectThreads, { projectId, paginationOpts: PAGE })).rejects.toThrow("Project not found")
    // Their own chat into my project: refused.
    await expect(other.mutation(api.askAI.moveThreadToProject, { threadId: otherChat.threadId, projectId })).rejects.toThrow(
      "Project not found",
    )
    await expect(other.mutation(api.askAI.create, { network: "sandbox", projectId })).rejects.toThrow("Project not found")
    // My chat moved by them, in or out: refused.
    await expect(other.mutation(api.askAI.moveThreadToProject, { threadId: ownerChat.threadId, projectId: null })).rejects.toThrow(
      "Thread not found",
    )
    // Without a session: refused.
    await expect(t.mutation(api.askAI.createProject, { name: "Anon", network: "sandbox" })).rejects.toThrow("session required")
    // The list a page asks for before its session exists is empty, never someone's projects.
    expect(await t.query(api.askAI.listProjects, { network: "sandbox" })).toEqual([])

    expect((await owner.query(api.askAI.listProjects, { network: "sandbox" })).map((p) => p.name)).toEqual(["Mine"])
  })

  test("a chat moves into a project made on either network", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const sepolia = await owner.mutation(api.askAI.createProject, { name: "Sepolia", network: "sepolia" })
    const sandbox = await owner.mutation(api.askAI.createProject, { name: "Sandbox", network: "sandbox" })
    const sandboxChat = await owner.mutation(api.askAI.create, { network: "sandbox" })
    await owner.mutation(api.askAI.moveThreadToProject, { threadId: sandboxChat.threadId, projectId: sepolia.projectId })
    expect((await threadRow(t, sandboxChat.threadId))?.projectId).toBe(sepolia.projectId)
    // A chat from before chats carried a network.
    const legacy = await owner.mutation(api.askAI.create, {})
    await owner.mutation(api.askAI.moveThreadToProject, { threadId: legacy.threadId, projectId: sepolia.projectId })
    await owner.mutation(api.askAI.moveThreadToProject, { threadId: legacy.threadId, projectId: sandbox.projectId })
    expect((await threadRow(t, legacy.threadId))?.projectId).toBe(sandbox.projectId)
  })

  test("a forgotten chat leaves its project's list", async () => {
    const t = harness()
    const owner = t.withIdentity({ subject: OWNER })
    const { projectId } = await owner.mutation(api.askAI.createProject, { name: "Uniswap", network: "sandbox" })
    const chat = await owner.mutation(api.askAI.create, { network: "sandbox", projectId })
    await owner.mutation(api.askAI.forget, { threadId: chat.threadId })
    expect((await owner.query(api.askAI.projectThreads, { projectId, paginationOpts: PAGE })).page).toEqual([])
    // Still stored.
    expect((await threadRow(t, chat.threadId))?.status).toBe("deleted")
  })

  test("a guest's projects follow its chats to the wallet that signs in", async () => {
    const SECRET = "claim-secret-for-tests"
    vi.stubEnv("ASK_AI_CLAIM_SECRET", SECRET)
    const t = harness()
    const guest = t.withIdentity({ subject: OWNER })
    const { projectId } = await guest.mutation(api.askAI.createProject, { name: "Uniswap", network: "sandbox" })
    const chat = await guest.mutation(api.askAI.create, { network: "sandbox", projectId })
    const expiresAt = Date.now() + 5 * 60 * 1000
    const proof = await hmacHex(SECRET, `${OWNER}.${WALLET}.${expiresAt}`)
    const wallet = t.withIdentity({ subject: WALLET })
    const claimed = await wallet.mutation(api.askAI.claimGuestThreads, { guestSubject: OWNER, expiresAt, proof })
    expect(claimed.done).toBe(true)

    expect((await wallet.query(api.askAI.listProjects, { network: "sandbox" })).map((p) => p.projectId)).toEqual([
      projectId as Id<"askAIProjects">,
    ])
    expect((await wallet.query(api.askAI.projectThreads, { projectId, paginationOpts: PAGE })).page.map((r) => r.threadId)).toEqual([
      chat.threadId,
    ])
    expect(await guest.query(api.askAI.listProjects, { network: "sandbox" })).toEqual([])
  })
})
