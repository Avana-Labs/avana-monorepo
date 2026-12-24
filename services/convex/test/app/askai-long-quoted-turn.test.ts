// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import { ASK_AI_RUNNING_TIMEOUT_MS } from "../../convex/askAI"
import { ASK_AI_PROGRESS_INTERVAL_MS } from "../../convex/askAIAgent"
import { ASK_AI_CONFIG } from "../../convex/lib/askAI/config"
import { classifyAskAIDomain, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { questionWords, splitQuotedPrompt } from "../../convex/lib/askAI/quotes"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")

// The message that failed (23 Dec): two quote-replies from an answer, then a long question; about 900 characters.
const FIRST_QUOTE =
  "Your lowest health factor is 1.42 on the WETH / GHO loop at 2.55x. If ETH falls 20%, it drops to 1.13, still above 1, so that loop is not liquidated; the USDC / DAI borrow keeps a health factor of 2.10 because its collateral is stablecoins."
const SECOND_QUOTE =
  "Earn pays 4.20% deposit APY on USDC with a +0.55% risk premium, and the GHO borrow costs 5.02% APY plus a risk premium of 0.51% to 2.54%, depending on the collateral pledged."
const QUESTION =
  "Thanks, that helps. I want to understand both of these better before I change anything. For the loop, how far would ETH have to fall before the health factor reaches 1, and would adding more collateral or repaying part of the GHO debt move it further? For the Earn side, is the premium paid on top of the APY every day, and does it change when more people deposit? Please keep it short, with the figures for each, and say what you would do first."
const quoted = (body: string) => `> ${FIRST_QUOTE}\n\n> ${SECOND_QUOTE}\n\n${body}`

function setup(subject: string) {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return { t, owner: t.withIdentity({ subject }) }
}

async function runningTurn(subject: string, prompt = quoted(QUESTION)) {
  const { t, owner } = setup(subject)
  const thread = await owner.mutation(api.askAI.create, {})
  const turn = await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt, clientRequestId: `${subject}-turn` })
  await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
  return { t, owner, thread, turn }
}

const pendingWatchdogs = (t: ReturnType<typeof convexTest>) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter(
      (row) => row.name.includes("timeoutRunningTurn") && row.state.kind === "pending",
    ),
  )

describe("a long quoted question (23 Dec: 'The response stopped')", () => {
  test("the message is the size that failed: about 900 characters, two quotes", () => {
    const prompt = quoted(QUESTION)
    expect(prompt.length).toBeGreaterThan(850)
    expect(prompt.length).toBeLessThan(1_000)
    expect(splitQuotedPrompt(prompt)).toEqual({ quotes: [FIRST_QUOTE, SECOND_QUOTE], body: QUESTION })
  })

  test("is taken whole by the send: no length check meets it short of the storage bound", async () => {
    const { t, turn } = await runningTurn("ask-guest:long-quoted-send")
    const stored = await t.run((ctx) => ctx.db.get(turn.turnId))
    expect(stored).toMatchObject({ status: "running", prompt: quoted(QUESTION) })
  })

  test("the router's own check is the storage bound, not 2,000: a long real question keeps its tools", () => {
    const long = `${"Walk me through my positions one by one, with every figure. ".repeat(60)}What is my health factor?`
    expect(long.length).toBeGreaterThan(2_000)
    expect(classifyAskAIDomain(long)).toMatchObject({ allowed: true, intent: "risk" })
    expect(routeAskAITurn(long).tools).toContain("read_position_risk")
    // Quotes over 2,000 characters before a short question: still a real question.
    const longQuote = `> ${FIRST_QUOTE.repeat(10)}\n\nWhat is my health factor now?`
    expect(longQuote.length).toBeGreaterThan(2_000)
    expect(routeAskAITurn(longQuote).tools).toContain("read_position_risk")
    expect(classifyAskAIDomain("x".repeat(ASK_AI_CONFIG.maxInputCharacters + 1)).allowed).toBe(false)
  })

  test("is routed on the person's own words, so a request behind a quote still opens its card", () => {
    expect(routeAskAITurn(quoted("Borrow 100 USDC")).tools).toEqual(["propose_action"])
    expect(routeAskAITurn(quoted("Swap 1 ETH to USDC")).tools).toEqual(["propose_swap"])
    expect(questionWords(quoted("Borrow 100 USDC"))).toBe("Borrow 100 USDC")
    // Words that need no tools alone read the quotes too.
    expect(routeAskAITurn(`> ${FIRST_QUOTE}\n\nWhy?`).tools.length).toBeGreaterThan(0)
    // A quote with no words of its own is the question.
    expect(questionWords(`> ${FIRST_QUOTE}`)).toBe(FIRST_QUOTE)
    // No quote: as before.
    expect(routeAskAITurn("Borrow 100 USDC").tools).toEqual(["propose_action"])
  })

  test("a turn still answering past 90 s from its claim is not failed: the watchdog counts from its last progress", async () => {
    const { t, turn } = await runningTurn("ask-guest:long-quoted-streaming")
    // Claimed 2 minutes ago, still streaming: its last sign of life just now.
    await t.run((ctx) => ctx.db.patch(turn.turnId, { updatedAt: Date.now() - 120_000 }))
    expect(await t.mutation(internal.askAI.touchRunningTurn, { turnId: turn.turnId })).toBe(true)
    const before = (await pendingWatchdogs(t)).length

    expect(await t.mutation(internal.askAI.timeoutRunningTurn, { turnId: turn.turnId })).toBe(false)
    expect((await t.run((ctx) => ctx.db.get(turn.turnId)))?.status).toBe("running")
    // It looks again later instead of never.
    expect((await pendingWatchdogs(t)).length).toBe(before + 1)

    // The answer lands and is kept.
    await t.mutation(internal.askAI.completeGeneratedTurn, {
      turnId: turn.turnId,
      assistantMessageId: "message:long-quoted",
      model: "gpt-6-luna",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    })
    expect((await t.run((ctx) => ctx.db.get(turn.turnId)))?.status).toBe("complete")
  })

  test("a turn quiet for the whole window still fails (and gives its message back)", async () => {
    const { t, turn } = await runningTurn("ask-guest:long-quoted-stalled")
    await t.mutation(internal.askAI.touchRunningTurn, { turnId: turn.turnId })
    await t.run((ctx) =>
      ctx.db.patch(turn.turnId, { updatedAt: Date.now() - 200_000, lastProgressAt: Date.now() - ASK_AI_RUNNING_TIMEOUT_MS - 1 }),
    )
    expect(await t.mutation(internal.askAI.timeoutRunningTurn, { turnId: turn.turnId })).toBe(true)
    expect(await t.run((ctx) => ctx.db.get(turn.turnId))).toMatchObject({ status: "failed", timeoutOutcome: "timed_out" })
  })

  test("progress is only recorded on a running turn, and often enough for the watchdog", async () => {
    const { t, owner, thread } = await runningTurn("ask-guest:long-quoted-touch")
    const queued = await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Next", clientRequestId: "touch-next" })
    expect(await t.mutation(internal.askAI.touchRunningTurn, { turnId: queued.turnId })).toBe(false)
    expect((await t.run((ctx) => ctx.db.get(queued.turnId)))?.lastProgressAt).toBeUndefined()
    expect(ASK_AI_PROGRESS_INTERVAL_MS * 3).toBeLessThan(ASK_AI_RUNNING_TIMEOUT_MS)
  })
})
