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
import { PROVIDER_RETRIES } from "../../convex/askAI"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const WORDS = "Avana lends against liquidity positions so your fees keep coming while you borrow against them today".split(" ")

type Reply = { status: number; code: string } | { wordEveryMs: number }

/** A model provider that streams WORDS, or refuses, and counts what it was asked. */
function provider(replyTo: (question: string, call: number) => Reply) {
  const seen = { answers: 0, titles: 0, now: 0, most: 0, order: [] as string[] }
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
      if ("status" in reply) return Response.json({ error: { message: "busy", type: reply.code, param: null, code: reply.code } }, { status: reply.status })
      seen.order.push(question)
      seen.now += 1
      seen.most = Math.max(seen.most, seen.now)
      const stream = new ReadableStream({
        async start(controller) {
          const send = (event: object) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`))
          send({ type: "response.created", response: { id: "r", created_at: 1, model: "m" } })
          send({ type: "response.output_item.added", output_index: 0, item: { type: "message", id: "a" } })
          for (const word of WORDS) {
            await new Promise((resolve) => setTimeout(resolve, reply.wordEveryMs))
            send({ type: "response.output_text.delta", item_id: "a", output_index: 0, content_index: 0, delta: `${word} ` })
          }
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

test("a provider that stays busy ends the message after its tries", async () => {
  provider(() => ({ wordEveryMs: 1 }))
  const { t, turn } = app()
  const turnId = await t.run((ctx) =>
    ctx.db.insert("askAITurns", { threadId: "x", ownerSubject: "ask-guest:x", promptMessageId: "x", prompt: "Hello", status: "running", attempt: 6, providerRetries: PROVIDER_RETRIES, createdAt: 1, updatedAt: 1 }),
  )
  expect(await t.mutation(internal.askAI.waitForProvider, { turnId, attempt: 6 })).toBe(false)
  expect((await turn(turnId))?.status).toBe("running")
})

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
