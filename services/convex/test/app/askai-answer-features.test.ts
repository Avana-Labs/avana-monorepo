// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, describe, expect, test, vi } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { citedNumbers, createCitationBook, PASSAGE_BREAK } from "../../convex/lib/askAI/citations"
import { createThinkingClock } from "../../convex/lib/askAI/thinking"
import { answerPlan, finishedPlan, settledPlan } from "../../convex/lib/askAI/answerPlan"
import { cleanMentions, mentionsNote } from "../../convex/lib/askAI/mentions"
import { speechParts, spokenAnswer } from "../../convex/lib/askAI/speech"
import { ASK_AI_AGENT_INSTRUCTIONS } from "../../convex/lib/askAI/agentInstructions"

const modules = import.meta.glob("../../convex/**/*.*s")
const originalKey = process.env.OPENAI_API_KEY

afterEach(() => {
  vi.restoreAllMocks()
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY
  else process.env.OPENAI_API_KEY = originalKey
})

const docs = (titles: string[]) => ({
  status: "available" as const,
  text: titles.map((title) => `${title} passage`).join(PASSAGE_BREAK),
  sources: titles.map((title) => ({ domain: "avana", title, locator: title, url: `https://avana.cc/docs/${title}` })),
})

describe("inline citations", () => {
  test("each document gets one number across the turn's reads, and its passages carry it", () => {
    const book = createCitationBook()
    const first = book.cite(docs(["fees", "umbrella"]))
    const second = book.cite(docs(["umbrella", "leverage"]))
    expect(first.sources.map((source) => (source as { n?: number }).n)).toEqual([1, 2])
    expect(first.text.startsWith("[1] fees passage")).toBe(true)
    expect(second.sources.map((source) => (source as { n?: number }).n)).toEqual([2, 3])
    expect(second.text.split(PASSAGE_BREAK).map((passage) => passage.slice(0, 3))).toEqual(["[2]", "[3]"])
  })

  test("a search that found nothing is left as it is", () => {
    const none = { status: "no_match" as const, message: "none", sources: [] }
    expect(createCitationBook().cite(none)).toBe(none)
  })

  test("the numbers an answer cites, never a link's", () => {
    expect(citedNumbers("Fees are 0.1% [1]. Umbrella pays stakers [2, 3]. See [the docs](/earn) [1].")).toEqual([1, 2, 3])
  })

  test("the model is told to cite only the numbers it was given", () => {
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/Docs passages come numbered \(\[1\], \[2\]\).*using only numbers you were given/)
  })
})

describe("thinking time", () => {
  test("sums each stretch of reasoning up to the first word or its own end", () => {
    let clock = 0
    const thinking = createThinkingClock(() => clock)
    expect(thinking.ms()).toBeNull()
    thinking.chunk("reasoning-start")
    clock = 4_000
    thinking.chunk("reasoning-delta")
    clock = 6_000
    thinking.chunk("text-delta")
    clock = 9_000
    thinking.chunk("reasoning-start")
    clock = 10_000
    thinking.chunk("reasoning-end")
    expect(thinking.ms()).toBe(7_000)
  })
})

describe("plan checklist", () => {
  test("a multi-step ask gets its steps in order; a one-read question none", () => {
    expect(answerPlan({ tools: ["read_portfolio", "propose_action"], maxSteps: 3 })).toEqual([{ tool: "read_portfolio" }, { tool: "propose_action" }])
    expect(answerPlan({ tools: ["search_markets"], maxSteps: 2 })).toEqual([])
    expect(answerPlan({ tools: ["web_search", "search_markets"], maxSteps: 3 })).toEqual([])
  })

  test("steps read ahead or called are done; the rest stay open", () => {
    const plan = answerPlan({ tools: ["read_position_risk", "stress_position"], maxSteps: 4 })
    expect(settledPlan(plan, { readAhead: true, called: [] }).every((step) => step.done)).toBe(true)
    expect(settledPlan(plan, { readAhead: false, called: ["read_position_risk"] })).toEqual([{ tool: "read_position_risk", done: true }, { tool: "stress_position" }])
  })

  // A finished answer read "1/2": the card step it did not need stayed open.
  test("a finished answer lists only the steps that ran, each done", () => {
    const plan = answerPlan({ tools: ["read_portfolio", "propose_action"], maxSteps: 3 })
    expect(finishedPlan(plan, { readAhead: false, called: ["read_portfolio"] })).toEqual([{ tool: "read_portfolio", done: true }])
    expect(finishedPlan(plan, { readAhead: true, called: [] })).toEqual([{ tool: "read_portfolio", done: true }, { tool: "propose_action", done: true }])
  })
})

describe("@ mentions", () => {
  test("kept as plain text, each once, and read to the model as exact references", () => {
    const kept = cleanMentions([
      { kind: "market", label: " USDC / GHO\n", id: "/borrow/sepolia/x" },
      { kind: "market", label: "USDC / GHO", id: "/borrow/sepolia/x" },
      { kind: "token", label: "ETH" },
      { kind: "token", label: "  " },
    ])
    expect(kept).toEqual([
      { kind: "market", label: "USDC / GHO", id: "/borrow/sepolia/x" },
      { kind: "token", label: "ETH" },
    ])
    expect(mentionsNote(kept)).toMatch(/exact references from the app: market "USDC \/ GHO" \("\/borrow\/sepolia\/x"\); token "ETH"/)
    expect(mentionsNote([])).toBe("")
  })
})

describe("read aloud", () => {
  test("reads the words, not the marks, numbers or addresses", () => {
    const spoken = spokenAnswer("**Fees** are low [1].\n\n| Market | APY |\n| --- | --- |\n| USDC | 4% |\n\nSee [the docs](https://avana.cc/docs).\n→ What about GHO?")
    expect(spoken).toBe("Fees are low.\nMarket, APY\nUSDC, 4%\nSee the docs.\nWhat about GHO?")
  })

  test("a long answer is read in parts cut at sentence ends", () => {
    const parts = speechParts("One sentence here. ".repeat(500), 1_000)
    expect(parts.length).toBeGreaterThan(5)
    expect(parts.every((part) => part.length <= 1_000 && part.endsWith("."))).toBe(true)
  })

  test("needs a session, and reads only an answer in the caller's own chat", async () => {
    const t = convexTest(schema, modules)
    registerRateLimiter(t)
    const args = { threadId: "not-mine", messageId: "nope" }
    await expect(t.action(api.askAIVoice.speak, args)).resolves.toEqual({ error: "Sign in to use voice." })
    process.env.OPENAI_API_KEY = "test-key"
    const sent = vi.spyOn(globalThis, "fetch")
    await expect(t.withIdentity({ subject: "ask-guest:reader" }).action(api.askAIVoice.speak, args)).resolves.toEqual({ error: "That answer can't be read aloud." })
    expect(sent).not.toHaveBeenCalled()
  })
})

describe("the plan a running turn shows", () => {
  test("is written to the running turn only, and the turn's queue shows it", async () => {
    const t = convexTest(schema, modules)
    registerRateLimiter(t)
    const turnId = await t.run((ctx) =>
      ctx.db.insert("askAITurns", {
        threadId: "plan-thread",
        ownerSubject: "ask-guest:planner",
        promptMessageId: "m1",
        prompt: "Move my Leverage position to the safest pool",
        status: "running",
        attempt: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    )
    const plan = [{ tool: "read_portfolio" }, { tool: "propose_action" }]
    await expect(t.mutation(internal.askAI.setTurnPlan, { turnId, attempt: 2, plan })).resolves.toBe(false)
    await expect(t.mutation(internal.askAI.setTurnPlan, { turnId, attempt: 1, plan })).resolves.toBe(true)
    await expect(t.run(async (ctx) => (await ctx.db.get(turnId))?.plan)).resolves.toEqual(plan)
  })
})
