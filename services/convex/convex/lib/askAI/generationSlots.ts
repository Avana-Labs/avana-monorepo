// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { internal } from "../../_generated/api"
import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"

/**
 * How many answers are written at once, app-wide. An answer runs inside a scheduled job, and the Convex plan caps how
 * many of those run together (Free/Starter 8, Professional 256, a dedicated D1024 512). Past the cap a job does not
 * start at all, the ones that time out dead answers and clean up included, so Ask AI keeps under it: `jobs` below,
 * one row of askAIGenerationSlots each. While people wait, a job writes several answers side by side.
 *
 * Both numbers are deployment settings, for a plan other than Professional:
 *   ASK_AI_GENERATION_JOBS   jobs at once (200; 5 on Starter, 400 on D1024)
 *   ASK_AI_ANSWERS_PER_JOB   answers side by side in one job (4; they share the job's 64 MB)
 *
 * Never a refusal: a turn without a place waits in line (askAIWaitingTurns), oldest question first, until a running job
 * has room beside its answers or one of them ends. Slots and lines are spread over shards, so only turns that share one can meet.
 *
 * A shard is small on purpose (50 of them for 200 jobs). A new turn reads one shard's line and, only when that is
 * empty, its few job rows; a write to a row somebody else just read makes that one start over, so the fewer rows a
 * turn reads the fewer start over. With every job taken a new turn reads the head of one line and adds itself behind:
 * 10,000 messages in a minute are about 3 a second in each line, and none of them reads what another writes.
 */
export const JOBS_PER_SHARD = 4
/** Shards a new turn looks in before it waits, and a freed place looks in for someone waiting. */
const SHARDS_TRIED = 3
/** A turn quiet for this long is dead, whatever its row says: twice the watchdog's 90 s. */
export const SLOT_LOST_MS = 3 * 60_000
/** A job takes no further turn after this, so none comes near the 30 minutes an action may run. */
export const JOB_TAKES_TURNS_FOR_MS = 10 * 60_000

type Slot = Doc<"askAIGenerationSlots">

function setting(name: string, fallback: number, max: number) {
  const value = Number(process.env[name])
  return Number.isInteger(value) && value > 0 ? Math.min(value, max) : fallback
}
export const generationJobs = () => setting("ASK_AI_GENERATION_JOBS", 200, 1_000)
export const answersPerJob = () => setting("ASK_AI_ANSWERS_PER_JOB", 4, 8)
export const slotShards = () => Math.ceil(generationJobs() / JOBS_PER_SHARD)
const jobsIn = (shard: number) => Math.max(0, Math.min(JOBS_PER_SHARD, generationJobs() - shard * JOBS_PER_SHARD))
const turnsOf = (slot: Slot) => slot.turnIds ?? [slot.turnId]

const jobRows = (ctx: MutationCtx, shard: number) =>
  ctx.db
    .query("askAIGenerationSlots")
    .withIndex("by_shard", (q) => q.eq("shard", shard))
    .take(JOBS_PER_SHARD)
const firstInLine = (ctx: MutationCtx | QueryCtx, shard: number) =>
  ctx.db
    .query("askAIWaitingTurns")
    .withIndex("by_shard_asked", (q) => q.eq("shard", shard))
    .first()

/** The next turn waiting in a shard's line. Rows of turns stopped or started meanwhile are dropped on the way. */
async function takeFromLine(ctx: MutationCtx, shard: number): Promise<Doc<"askAITurns"> | null> {
  for (let row = await firstInLine(ctx, shard); row; row = await firstInLine(ctx, shard)) {
    await ctx.db.delete(row._id)
    const turn = await ctx.db.get(row.turnId)
    if (turn?.status === "queued" && turn.waitingSince !== undefined) return turn
  }
  return null
}

/** This shard's line, then the next shards': nobody waits beside a free place. */
async function takeWaiting(ctx: MutationCtx, shard: number) {
  const shards = slotShards()
  for (let step = 0; step < Math.min(SHARDS_TRIED, shards); step += 1) {
    const turn = await takeFromLine(ctx, (shard + step) % shards)
    if (turn) return turn
  }
  return null
}

/** Gives a waiting turn its place. `updatedAt` lets the sweep start it again if its job is lost. */
const placeTurn = (ctx: MutationCtx, turnId: Id<"askAITurns">, slotId: Id<"askAIGenerationSlots">) =>
  ctx.db.patch(turnId, { slotId, waitingSince: undefined, updatedAt: Date.now() })

/** Starts one job for the turns that waited longest; false when nobody waits. */
async function startJobForWaiting(ctx: MutationCtx, shard: number, now: number): Promise<boolean> {
  const turnIds: Id<"askAITurns">[] = []
  while (turnIds.length < answersPerJob()) {
    const turn = await takeWaiting(ctx, shard)
    if (!turn) break
    turnIds.push(turn._id)
    // Marked at once: a turn filed twice is never taken twice.
    await ctx.db.patch(turn._id, { waitingSince: undefined })
  }
  const [turnId, ...beside] = turnIds
  if (!turnId) return false
  const slotId = await ctx.db.insert("askAIGenerationSlots", { shard, turnId, turnIds, takenAt: now })
  for (const id of turnIds) await placeTurn(ctx, id, slotId)
  await ctx.scheduler.runAfter(0, internal.askAIAgent.generateTurn, { turnId, ...(beside.length ? { beside } : {}) })
  return true
}

/**
 * Takes a place for a turn whose job is already running, or files it in line and returns false. Someone who waits is
 * never passed by a newcomer: a shard with a line has no place to give.
 */
export async function takeGenerationSlot(ctx: MutationCtx, turn: Doc<"askAITurns">, now = Date.now()): Promise<boolean> {
  const given = turn.slotId && (await ctx.db.get(turn.slotId))
  if (given && turnsOf(given).includes(turn._id)) return true
  const shards = slotShards()
  const first = Math.floor(Math.random() * shards)
  for (let step = 0; step < Math.min(SHARDS_TRIED, shards); step += 1) {
    const shard = (first + step) % shards
    // The line is read first: where one stands the turn joins it, and the job rows (written at every answer's start
    // and end) are not read at all.
    if (await firstInLine(ctx, shard)) {
      if (step === 0) break
      continue
    }
    if ((await jobRows(ctx, shard)).length >= jobsIn(shard)) continue
    const slotId = await ctx.db.insert("askAIGenerationSlots", { shard, turnId: turn._id, turnIds: [turn._id], takenAt: now })
    await ctx.db.patch(turn._id, { slotId })
    return true
  }
  await ctx.db.insert("askAIWaitingTurns", { shard: first, askedAt: turn.createdAt, turnId: turn._id })
  await ctx.db.patch(turn._id, { waitingSince: now })
  return false
}

/**
 * Gives the turn's place back; called wherever a turn that holds one ends. While other answers of the job go on, the
 * job itself asks for the next turn (takeNextTurn). The last one closes the job, and a new one starts for the line.
 */
export async function releaseGenerationSlot(ctx: MutationCtx, turnId: Id<"askAITurns">, now = Date.now()) {
  const turn = await ctx.db.get(turnId)
  const slot = turn?.slotId
    ? await ctx.db.get(turn.slotId)
    : // Turns started before a turn knew its slot.
      await ctx.db
        .query("askAIGenerationSlots")
        .withIndex("by_turn", (q) => q.eq("turnId", turnId))
        .first()
  if (turn?.slotId) await ctx.db.patch(turnId, { slotId: undefined })
  if (!slot) return
  const others = turnsOf(slot).filter((id) => id !== turnId)
  if (others.length > 0) return await ctx.db.patch(slot._id, { turnIds: others })
  await ctx.db.delete(slot._id)
  await startJobForWaiting(ctx, slot.shard, now)
}

const takesMore = (slot: Slot | null, now: number): slot is Slot =>
  slot !== null && now - slot.takenAt <= JOB_TAKES_TURNS_FOR_MS && turnsOf(slot).length < answersPerJob()

/** Whether a job has room beside its answers and someone waits for it: read often, so it writes nothing. */
export async function jobHasTakers(ctx: QueryCtx, slotId: Id<"askAIGenerationSlots">, now: number): Promise<boolean> {
  const slot = await ctx.db.get(slotId)
  if (!takesMore(slot, now)) return false
  const shards = slotShards()
  for (let step = 0; step < Math.min(SHARDS_TRIED, shards); step += 1) if (await firstInLine(ctx, (slot.shard + step) % shards)) return true
  return false
}

/** The next turn in line for a job with room, now holding its place; null when nobody waits or the job has run long enough. */
export async function takeNextTurn(ctx: MutationCtx, slotId: Id<"askAIGenerationSlots">, now = Date.now()): Promise<Id<"askAITurns"> | null> {
  const slot = await ctx.db.get(slotId)
  if (!takesMore(slot, now)) return null
  const turn = await takeWaiting(ctx, slot.shard)
  if (!turn) return null
  await ctx.db.patch(slotId, { turnIds: [...turnsOf(slot), turn._id] })
  await placeTurn(ctx, turn._id, slotId)
  return turn._id
}

/**
 * One shard's minute check: frees the places of turns that ended or died without giving theirs back, then starts jobs
 * for whoever waits while there is room. A line of a shard no longer in use moves to one that is.
 */
export async function tidyShard(ctx: MutationCtx, shard: number, now = Date.now()): Promise<void> {
  const room = jobsIn(shard)
  if (room === 0) {
    const rows = await ctx.db.query("askAIWaitingTurns").withIndex("by_shard_asked", (q) => q.eq("shard", shard)).take(200)
    for (const [index, row] of rows.entries()) await ctx.db.patch(row._id, { shard: index % slotShards() })
    return
  }
  let jobs = 0
  for (const slot of await jobRows(ctx, shard)) {
    const live: Id<"askAITurns">[] = []
    for (const id of turnsOf(slot)) {
      const turn = await ctx.db.get(id)
      const mine = turn && (turn.slotId === undefined || turn.slotId === slot._id)
      const working = turn?.status === "running" || (turn?.status === "queued" && turn.slotId === slot._id)
      if (mine && working && now - Math.max(turn.updatedAt, turn.lastProgressAt ?? 0) < SLOT_LOST_MS) live.push(id)
    }
    if (live.length === 0) await ctx.db.delete(slot._id)
    else {
      jobs += 1
      if (live.length < turnsOf(slot).length) await ctx.db.patch(slot._id, { turnIds: live })
    }
  }
  while (jobs < room && (await startJobForWaiting(ctx, shard, now))) jobs += 1
}

/** The shards with a job or a line, for the minute check: none on a quiet app. */
export async function shardsInUse(ctx: MutationCtx): Promise<number[]> {
  const used = new Set<number>()
  for (let shard = -1; ; ) {
    const [job, waiting] = await Promise.all([
      ctx.db.query("askAIGenerationSlots").withIndex("by_shard", (q) => q.gt("shard", shard)).first(),
      ctx.db.query("askAIWaitingTurns").withIndex("by_shard_asked", (q) => q.gt("shard", shard)).first(),
    ])
    const next = Math.min(job?.shard ?? Infinity, waiting?.shard ?? Infinity)
    if (next === Infinity) return [...used]
    used.add(next)
    shard = next
  }
}
