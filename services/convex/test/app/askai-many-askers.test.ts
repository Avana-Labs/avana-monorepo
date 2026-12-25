// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Many people asking at the same moment, through the real send, claim, stream and save, with the model's provider
// played by a local one: everyone is answered, never more at once than the jobs hold, oldest question first.
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { api, components, internal } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { ANSWER_RESTARTS } from "../../convex/askAI"
import { PROVIDER_WAIT_MAX_MS } from "../../convex/lib/askAI/queueBackoff"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const WORDS = "Avana lends against liquidity positions so your fees keep coming while you borrow against them today".split(" ")

type Reply = { status: number; code: string; retryAfterMs?: number } | { wordEveryMs: number; breaksAfterWords?: number }

/** A model provider that streams WORDS, or refuses, and counts what it was asked. */
function provider(replyTo: (question: string, call: number) => Reply) {
  const seen = { answers: 0, titles: 0, now: 0, most: 0, refused: 0, order: [] as string[], written: new Map<string, number>() }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { stream?: boolean; input: unknown }
      if (!body.stream) {
        seen.titles += 1
        return Response.json({
          id: "t", created_at: 1, model: "m", output: [{ type: "message", role: "assistant", id: "m", content: [{ type: "output_text", text: "Lending basics", annotations: [] }] }],
          usage: { input_tokens: 1, output_tokens: 1 }, incomplete_details: null,
        })
      }
      const question = /Hello number \d+/.exec(JSON.stringify(body.input))?.[0] ?? ""
      seen.answers += 1
      const reply = replyTo(question, seen.answers)
      if ("status" in reply) {
        seen.refused += 1
        return Response.json(
          { error: { message: "busy", type: reply.code, param: null, code: reply.code } },
          { status: reply.status, headers: reply.retryAfterMs === undefined ? {} : { "retry-after-ms": String(reply.retryAfterMs) } },
        )
      }
      seen.order.push(question)
      seen.now += 1
      seen.most = Math.max(seen.most, seen.now)
      const stream = new ReadableStream({
        async start(controller) {
          const send = (event: object) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`))
          send({ type: "response.created", response: { id: "r", created_at: 1, model: "m" } })
          send({ type: "response.output_item.added", output_index: 0, item: { type: "message", id: "a" } })
          for (const [index, word] of WORDS.entries()) {
            if (index === reply.breaksAfterWords) {
              send({ type: "error", sequence_number: index, error: { type: "server_error", code: "server_error", message: "The server had an error", param: null } })
              seen.now -= 1
              return controller.close()
            }
            await new Promise((resolve) => setTimeout(resolve, reply.wordEveryMs))
            send({ type: "response.output_text.delta", item_id: "a", output_index: 0, content_index: 0, delta: `${word} ` })
          }
          seen.written.set(question, (seen.written.get(question) ?? 0) + 1)
          send({ type: "response.output_item.done", output_index: 0, item: { type: "message", id: "a" } })
          send({ type: "response.completed", response: { incomplete_details: null, usage: { input_tokens: 100, output_tokens: 20 } } })
          seen.now -= 1
          controller.close()
        },
      })
      return new Response(stream, { headers: { "content-type": "text/event-stream" } })
    }),
  )
  return seen
}

function app() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  const ask = async (index: number) => {
    const owner = t.withIdentity({ subject: `ask-guest:${index}` })
    const { turnId, threadId } = await owner.mutation(api.askAI.enqueueTurn, { newThread: {}, prompt: `Hello number ${index}`, clientRequestId: `ask-${index}` })
    return { turnId, threadId, owner }
  }
  const turn = (turnId: Id<"askAITurns">) => t.run((ctx) => ctx.db.get(turnId))
  const statuses = () => t.run(async (ctx) => (await ctx.db.query("askAITurns").collect()).map((row) => row.status))
  const left = () => t.run(async (ctx) => [...(await ctx.db.query("askAIGenerationSlots").collect()), ...(await ctx.db.query("askAIWaitingTurns").collect())])
  return { t, ask, turn, statuses, left }
}

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "test")
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  vi.spyOn(console, "error").mockImplementation(() => undefined)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test("thirty people at once on two jobs: all answered, six at a time, in the order they asked", async () => {
  vi.stubEnv("ASK_AI_GENERATION_JOBS", "2")
  vi.stubEnv("ASK_AI_ANSWERS_PER_JOB", "3")
  const seen = provider(() => ({ wordEveryMs: 10 }))
  const { t, ask, statuses, left } = app()
  const asked = []
  for (let index = 0; index < 30; index += 1) asked.push(await ask(index))
  await vi.waitFor(async () => expect((await statuses()).filter((status) => status === "complete")).toHaveLength(30), { timeout: 60_000, interval: 100 })
  expect(seen.answers).toBe(30)
  expect(seen.titles).toBe(30)
  // Two jobs, three answers in each: never more, and the second place in a job is really used.
  expect(seen.most).toBeLessThanOrEqual(6)
  expect(seen.most).toBeGreaterThan(2)
  // Nobody is passed by more than the ones answered beside them.
  const order = seen.order.map((question) => Number(question.split(" ").at(-1)))
  for (const [place, index] of order.entries()) expect(Math.abs(place - index)).toBeLessThanOrEqual(8)
  await vi.waitFor(async () => expect(await left()).toEqual([]))
  const { threadId, owner } = asked[29]!
  const page = await owner.query(api.askAI.messages, { threadId, paginationOpts: { cursor: null, numItems: 10 } })
  expect(page.page.at(-1)?.text.trim()).toBe(WORDS.join(" "))
  expect(await t.run(async (ctx) => (await ctx.db.query("askAIThreads").collect()).every((thread) => thread.title === "Lending basics"))).toBe(true)
}, 90_000)

test("a job in the middle of a long answer takes in who waits, without waiting for its end", async () => {
  vi.stubEnv("ASK_AI_GENERATION_JOBS", "1")
  vi.stubEnv("ASK_AI_ANSWERS_PER_JOB", "2")
  provider((question) => ({ wordEveryMs: question === "Hello number 1" ? 300 : 10 }))
  const { ask, turn } = app()
  const long = await ask(1)
  await vi.waitFor(async () => expect((await turn(long.turnId))?.status).toBe("running"), { timeout: 5_000 })
  const waiting = await ask(2)
  await vi.waitFor(async () => expect((await turn(waiting.turnId))?.status).toBe("complete"), { timeout: 15_000, interval: 50 })
  expect((await turn(long.turnId))?.status).toBe("running")
  await vi.waitFor(async () => expect((await turn(long.turnId))?.status).toBe("complete"), { timeout: 15_000, interval: 50 })
}, 40_000)

test("a busy provider makes a message wait and be asked again, never an error and never a second message spent", async () => {
  const seen = provider((_question, call) => (call <= 3 ? { status: 429, code: "rate_limit_exceeded" } : { wordEveryMs: 1 }))
  const { ask, turn, left } = app()
  const { turnId, threadId, owner } = await ask(1)
  await vi.waitFor(async () => expect(await turn(turnId)).toMatchObject({ status: "queued", providerRetries: 1 }), { timeout: 20_000, interval: 50 })
  // It holds no place meanwhile, and the page can say that it waits.
  expect(await left()).toEqual([])
  expect(await owner.query(api.askAI.turnQueue, { threadId })).toMatchObject([{ id: turnId, status: "queued", waiting: true }])
  await vi.waitFor(async () => expect(await turn(turnId)).toMatchObject({ status: "complete", attempt: 2 }), { timeout: 20_000, interval: 50 })
  expect(seen.answers).toBe(4)
  expect(await owner.query(api.askAI.quota, {})).toMatchObject({ used: 1 })
}, 60_000)

test("a spent provider account fails at once: waiting would not help", async () => {
  provider(() => ({ status: 429, code: "insufficient_quota" }))
  const { ask, turn } = app()
  const { turnId, owner } = await ask(1)
  await vi.waitFor(async () => expect((await turn(turnId))?.status).toBe("failed"), { timeout: 20_000, interval: 50 })
  expect(await turn(turnId)).not.toHaveProperty("providerRetries")
  expect(await owner.query(api.askAI.quota, {})).toMatchObject({ used: 0 })
}, 30_000)

test("a provider that stays busy never ends the message: it waits again, a minute at most between tries", async () => {
  provider(() => ({ wordEveryMs: 1 }))
  const { t, turn } = app()
  const { threadId } = await t.withIdentity({ subject: "ask-guest:x" }).mutation(api.askAI.create, {})
  const turnId = await t.run((ctx) =>
    ctx.db.insert("askAITurns", { threadId, ownerSubject: "ask-guest:x", promptMessageId: "x", prompt: "Hello", status: "running", attempt: 501, providerRetries: 500, createdAt: 1, updatedAt: 1 }),
  )
  const before = Date.now()
  expect(await t.mutation(internal.askAI.waitForProvider, { turnId, attempt: 501 })).toBe(true)
  const waiting = (await turn(turnId))!
  expect(waiting).toMatchObject({ status: "queued", providerRetries: 501 })
  expect(waiting.nextCapacityRetryAt! - before).toBeGreaterThanOrEqual(PROVIDER_WAIT_MAX_MS)
  expect(waiting.nextCapacityRetryAt! - before).toBeLessThanOrEqual(PROVIDER_WAIT_MAX_MS * 1.2 + 1_000)
  const next = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.startsWith("askAIAgent")))
  expect(next).toHaveLength(1)
  await t.run((ctx) => ctx.scheduler.cancel(next[0]!._id))
})

test("the provider's own Retry-After is the least a refused message waits", async () => {
  // The request's own three tries inside one run are refused; then the turn goes back to wait.
  provider((_question, call) => (call <= 3 ? { status: 429, code: "rate_limit_exceeded", retryAfterMs: 4_000 } : { wordEveryMs: 1 }))
  const { ask, turn } = app()
  const { turnId } = await ask(1)
  await vi.waitFor(async () => expect(await turn(turnId)).toMatchObject({ status: "queued", providerRetries: 1 }), { timeout: 30_000, interval: 50 })
  const waiting = (await turn(turnId))!
  // Our own first wait is 2.5 to 3 s: 4 s and over is the provider's.
  expect(waiting.nextCapacityRetryAt! - waiting.updatedAt).toBeGreaterThanOrEqual(4_000)
  expect(waiting.nextCapacityRetryAt! - waiting.updatedAt).toBeLessThanOrEqual(4_800)
  await vi.waitFor(async () => expect((await turn(turnId))?.status).toBe("complete"), { timeout: 20_000, interval: 100 })
}, 60_000)

test("an answer the provider breaks off after its first words is written afresh once, and shown once", async () => {
  expect(ANSWER_RESTARTS).toBe(1)
  const seen = provider((_question, call) => (call === 1 ? { wordEveryMs: 20, breaksAfterWords: 6 } : { wordEveryMs: 1 }))
  const { t, ask, turn, left } = app()
  const { turnId, threadId, owner } = await ask(1)
  await vi.waitFor(async () => expect(await turn(turnId)).toMatchObject({ status: "queued", answerRestarts: 1 }), { timeout: 20_000, interval: 20 })
  // Back to waiting with no place held, and the page is told.
  expect(await left()).toEqual([])
  expect(await owner.query(api.askAI.turnQueue, { threadId })).toMatchObject([{ id: turnId, status: "queued", waiting: true }])
  await vi.waitFor(async () => expect(await turn(turnId)).toMatchObject({ status: "complete", attempt: 2 }), { timeout: 20_000, interval: 50 })
  expect(seen.answers).toBe(2)
  const { page } = await t.run((ctx) => ctx.runQuery(components.agent.messages.listMessagesByThreadId, { threadId, order: "asc", paginationOpts: { cursor: null, numItems: 20 } }))
  const answers = page.filter((message) => message.message?.role === "assistant")
  expect(answers.map((message) => message.text?.trim())).toEqual([WORDS.join(" ")])
  expect(await t.run((ctx) => ctx.runQuery(components.agent.streams.list, { threadId, statuses: ["streaming"] }))).toEqual([])
  expect(await owner.query(api.askAI.quota, {})).toMatchObject({ used: 1 })
}, 60_000)

test("an answer broken off a second time ends as failed, with its message given back", async () => {
  const seen = provider(() => ({ wordEveryMs: 5, breaksAfterWords: 4 }))
  const { ask, turn, left } = app()
  const { turnId, owner } = await ask(1)
  await vi.waitFor(async () => expect((await turn(turnId))?.status).toBe("failed"), { timeout: 30_000, interval: 50 })
  expect(seen.answers).toBe(2)
  expect(await turn(turnId)).toMatchObject({ answerRestarts: 1 })
  expect(await left()).toEqual([])
  expect(await owner.query(api.askAI.quota, {})).toMatchObject({ used: 0 })
}, 40_000)

type Syscalls = { asyncSyscall: (op: string, args: string) => Promise<string> }

/** Counts the backend's rows read and written from here on, and their size. */
function countBackend() {
  const scope = globalThis as unknown as { Convex: Syscalls }
  const inner = scope.Convex
  const seen: Record<string, number> = {}
  const add = (name: string, by = 1) => (seen[name] = (seen[name] ?? 0) + by)
  scope.Convex = new Proxy(inner, {
    get: (target, key) =>
      key === "asyncSyscall"
        ? async (op: string, args: string) => {
            add(op)
            if (op === "1.0/insert" || op === "1.0/shallowMerge" || op === "1.0/replace") add("bytesWritten", args.length)
            const result = await target.asyncSyscall(op, args)
            if (op === "1.0/get" || op === "1.0/queryStreamNext" || op === "1.0/queryPage") add("bytesRead", result.length)
            return result
          }
        : Reflect.get(target, key),
  })
  return { seen, stop: () => (scope.Convex = inner) }
}

test("one answer's cost: one job, one model request and its title's, a few stream saves a second", async () => {
  const asked = provider(() => ({ wordEveryMs: 100 }))
  const { t, ask, turn } = app()
  const { seen, stop } = countBackend()
  const { turnId, threadId, owner } = await ask(1)
  const sent = { ...seen }
  await vi.waitFor(async () => expect((await turn(turnId))?.status).toBe("complete"), { timeout: 20_000, interval: 500 })
  stop()
  const streams = await t.run((ctx) => ctx.runQuery(components.agent.streams.list, { threadId, statuses: ["streaming", "finished", "aborted"] }))
  const deltas = await t.run((ctx) => ctx.runQuery(components.agent.streams.listDeltas, { threadId, cursors: streams.map(({ streamId }) => ({ streamId, cursor: 0 })) }))
  expect(asked).toMatchObject({ answers: 1, titles: 1 })
  // 16 words over 1.6 s: at most one save every 300 ms, plus the first and the last.
  expect(deltas.length).toBeGreaterThan(1)
  expect(deltas.length).toBeLessThanOrEqual(8)
  // Rows added and changed for the whole answer beside its stream saves, and the kilobytes behind them.
  expect(seen["1.0/insert"]! + seen["1.0/shallowMerge"]! - deltas.length).toBeLessThanOrEqual(40)
  expect(seen.bytesWritten).toBeLessThan(20_000)
  expect(seen.bytesRead).toBeLessThan(60_000)
  const jobs = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.startsWith("askAIAgent")))
  expect(jobs).toHaveLength(1)

  // The page asks for the stream twice per save, with no messages: none are read for it.
  const read = async (numItems: number) => {
    const counted = countBackend()
    await owner.query(api.askAI.messages, { threadId, paginationOpts: { cursor: null, numItems }, streamArgs: { kind: "deltas", cursors: [{ streamId: streams[0]!.streamId, cursor: 0 }] } })
    counted.stop()
    return counted.seen
  }
  const [streamOnly, withMessages] = [await read(0), await read(10)]
  expect(streamOnly.bytesRead).toBeLessThan(withMessages.bytesRead!)
}, 30_000)

// Last in the file: its thousand watchdogs still fire after it, and would be counted by a test that counts reads.
test("a thousand people at once while the provider refuses most calls: everyone is answered once, nobody fails, no place stays held", async () => {
  vi.stubEnv("ASK_AI_GENERATION_JOBS", "10")
  vi.stubEnv("ASK_AI_ANSWERS_PER_JOB", "4")
  const PEOPLE = 1_000
  // Four people in five are refused four times before the provider recovers for them: the three tries of their first
  // run, so the message goes back to wait, and the first try of the next.
  const calls = new Map<string, number>()
  const seen = provider((question) => {
    const call = (calls.get(question) ?? 0) + 1
    calls.set(question, call)
    return Number(question.split(" ").at(-1)) % 5 !== 0 && call <= 4 ? { status: 429, code: "rate_limit_exceeded", retryAfterMs: 50 } : { wordEveryMs: 1 }
  })
  const { t, ask, left } = app()
  const asked: Awaited<ReturnType<typeof ask>>[] = []
  for (let index = 0; index < PEOPLE; index += 1) asked.push(await ask(index))
  const turns = () => t.run((ctx) => ctx.db.query("askAITurns").collect())
  let sawLine = 0
  await vi.waitFor(
    async () => {
      const rows = await turns()
      sawLine = Math.max(sawLine, rows.filter((row) => row.status === "queued" && (row.waitingSince !== undefined || row.providerRetries)).length)
      // Nothing ever ends a message here but its answer.
      expect(rows.filter((row) => row.status === "failed" || row.status === "cancelled")).toEqual([])
      expect(rows.filter((row) => row.status === "complete")).toHaveLength(PEOPLE)
    },
    { timeout: 540_000, interval: 1_000 },
  )
  const rows = await turns()
  expect(rows.every((row) => row.status === "complete" && row.timeoutOutcome === "completed" && row.slotId === undefined && row.waitingSince === undefined)).toBe(true)
  // Most were refused at least once and waited; the page had them as waiting, not failed.
  expect(seen.refused).toBe(3_200)
  expect(rows.filter((row) => (row.providerRetries ?? 0) > 0)).toHaveLength(800)
  expect(sawLine).toBeGreaterThan(100)
  // Never more answers at once than the jobs hold.
  expect(seen.most).toBeLessThanOrEqual(40)
  // Each question was answered by the provider exactly once, and each chat holds exactly one answer.
  expect(seen.written.size).toBe(PEOPLE)
  expect([...seen.written.values()].every((count) => count === 1)).toBe(true)
  expect(seen.answers).toBe(seen.refused + PEOPLE)
  for (const { threadId } of asked) {
    const { page } = await t.run((ctx) => ctx.runQuery(components.agent.messages.listMessagesByThreadId, { threadId, order: "asc", paginationOpts: { cursor: null, numItems: 10 } }))
    const answers = page.filter((message) => message.message?.role === "assistant")
    expect(answers.map((message) => message.text?.trim())).toEqual([WORDS.join(" ")])
  }
  // No place and no line row is left, and every message counted once for its sender.
  await vi.waitFor(async () => expect(await left()).toEqual([]), { timeout: 10_000 })
  for (const index of [0, 499, 999]) expect(await asked[index]!.owner.query(api.askAI.quota, {})).toMatchObject({ used: 1 })
}, 600_000)
