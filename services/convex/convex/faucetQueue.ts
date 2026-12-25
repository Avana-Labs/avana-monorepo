// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The faucet's queue. A crowd is served side by side: a wallet joins once, its test funds become jobs, and each job sits
// in a lane. A lane is one sending wallet of the faucet (lane 0 sends the ETH, the others the tokens and LPs) and one
// worker of the web app's server at a time holds it (`lease`). A worker sends many wallets' jobs in one transaction, so
// what the queue takes grows with the crowd.
//
// Nobody is paid twice: a worker records a transaction (`sent`) before it broadcasts it, a lane has one transaction in
// flight, and what a mined transaction gave is read from that record (`settle`). A worker that stopped leaves its record
// behind; the next one looks the transaction up before it sends anything (`lease` answers "resume").
//
// The functions are public because their only caller is the web app's server through an external Convex client; each
// requires `CONVEX_FAUCET_SECRET` and fails closed without it.

import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { codedError } from "./codedError";
import { checkChainId, checkSecret, checkWallet, CHAIN, CLAIM_ID, isGrantLine, networkFull, networkHashOf, recordOf } from "./lib/faucetAccess.ts";
import { grantExplorer, recordGrantActivity } from "./lib/grantActivity.ts";
import { sendTeamEmail } from "./lib/supportEmail.ts";

/** How long a lane stays with a worker that says nothing: each transaction it records starts the time again. */
export const LEASE_MS = 90_000;
/** A job its worker could not send this often is recorded as failed; the wallet can ask for it again. */
export const MAX_ATTEMPTS = 4;
/** The most jobs one lease takes: ETH jobs are small, and one settle must stay within a mutation's limits. */
export const MAX_TAKE = 250;

/** `kept`: the wallet had it already, so the batch's transaction is not its own. */
const line = v.object({ step: v.string(), detail: v.string(), failed: v.optional(v.boolean()), kept: v.optional(v.boolean()) });
const jobPart = v.object({ id: v.id("faucetJobs"), steps: v.array(line), next: v.optional(v.array(v.string())) });
type Line = Infer<typeof line>;
type Step = NonNullable<Doc<"faucetGrants">["steps"]>[number];

const grantOf = (ctx: QueryCtx, chainId: number, wallet: string) =>
  ctx.db.query("faucetGrants").withIndex("by_wallet", (q) => q.eq("wallet", wallet).eq("chainId", chainId)).unique();
const jobsOf = (ctx: QueryCtx, chainId: number, wallet: string) =>
  ctx.db.query("faucetJobs").withIndex("by_wallet", (q) => q.eq("chainId", chainId).eq("wallet", wallet)).collect();
const laneOf = (ctx: QueryCtx, chainId: number, lane: number) =>
  ctx.db.query("faucetLanes").withIndex("by_lane", (q) => q.eq("chainId", chainId).eq("lane", lane)).unique();
const leasedJobs = (ctx: QueryCtx, chainId: number, lane: number, leaseId: string) =>
  ctx.db.query("faucetJobs").withIndex("by_lane", (q) => q.eq("chainId", chainId).eq("lane", lane).eq("leaseId", leaseId)).collect();

/** The recorded steps with new ones in place of the old, new names at the end: a step's place never changes. */
function merged(recorded: readonly Step[], next: readonly Step[]): Step[] {
  const byName = new Map(next.map((s) => [s.step, s]));
  const kept = recorded.map((s) => {
    const again = byName.get(s.step);
    byName.delete(s.step);
    // What arrived stays arrived.
    return again && (s.failed || !again.failed) ? again : s;
  });
  return [...kept, ...byName.values()];
}

/** A lane that sends tokens and LPs, picked at random so a crowd spreads over all of them. */
const anyLane = (lanes: number) => 1 + Math.floor(Math.random() * lanes);

/**
 * Queues a wallet's test funds. "queued": its jobs wait or run; "done": it has everything (the record); "full": the
 * wallet is new and its `network` had its new wallets of the day; "none": `lines` were asked for a wallet with no grant.
 * With `lines` (one market's LP) those are queued for a wallet that has its grant; otherwise the lines that failed are.
 */
export const join = mutation({
  args: {
    secret: v.string(),
    chainId: v.number(),
    chain: v.string(),
    wallet: v.string(),
    lanes: v.number(),
    gas: v.boolean(),
    network: v.optional(v.string()),
    lines: v.optional(v.array(v.string())),
  },
  handler: async (ctx, { secret, chainId, chain, wallet, lanes, gas, network, lines }) => {
    checkSecret(secret);
    checkChainId(chainId);
    const w = checkWallet(wallet);
    if (!CHAIN.test(chain)) throw codedError("INVALID_GRANT: chain is a chain name");
    if (!Number.isInteger(lanes) || lanes < 1 || lanes > 256) throw codedError("INVALID_GRANT: lanes is 1 to 256");
    const row = await grantOf(ctx, chainId, w);
    const granted = row !== null && row.grantedAt !== undefined && row.status !== "failed";
    if (lines && !granted) return { state: "none" as const };
    const jobs = row ? await jobsOf(ctx, chainId, w) : [];
    if (jobs.length > 0 && !lines) return { state: "queued" as const };
    const add = (lane: number, stage: number, names?: string[]) =>
      ctx.db.insert("faucetJobs", { chainId, wallet: w, lane, stage, attempts: 0, ...(names ? { lines: names } : {}) });
    if (granted) {
      const waiting = new Set(jobs.flatMap((job) => job.lines ?? []));
      const wanted = (lines ?? (row.steps ?? []).filter((s) => s.failed && isGrantLine(s.step)).map((s) => s.step)).filter((name) => !waiting.has(name));
      if (wanted.length === 0) return jobs.length > 0 ? { state: "queued" as const } : { state: "done" as const, record: recordOf(row) };
      const rest = wanted.filter((name) => name !== "gas");
      if (gas && rest.length < wanted.length) await add(0, 0, ["gas"]);
      if (rest.length > 0) await add(anyLane(lanes), 1, rest);
      return { state: "queued" as const };
    }
    const networkHash = network ? await networkHashOf(secret, network) : undefined;
    if (!row && networkHash && (await networkFull(ctx, w, networkHash))) return { state: "full" as const };
    const now = Date.now();
    const queued = { status: "queued" as const, chain, claimId: "queue", claimedAt: now, lockedUntil: now };
    if (row) await ctx.db.patch(row._id, { ...queued, error: undefined, failedStep: undefined, steps: undefined, grantedAt: undefined });
    else await ctx.db.insert("faucetGrants", { chainId, wallet: w, ...queued, ...(networkHash ? { networkHash } : {}) });
    if (gas) await add(0, 0, ["gas"]);
    await add(anyLane(lanes), 0);
    return { state: "queued" as const };
  },
});

/** Where a wallet's funds stand: what is recorded, and each job with its lane, its transaction and what that gives. */
export const view = query({
  args: { secret: v.string(), chainId: v.number(), wallet: v.string() },
  handler: async (ctx, { secret, chainId, wallet }) => {
    checkSecret(secret);
    checkChainId(chainId);
    const w = checkWallet(wallet);
    const row = await grantOf(ctx, chainId, w);
    const jobs = await jobsOf(ctx, chainId, w);
    return {
      record: row ? recordOf(row) : null,
      granted: row !== null && row.grantedAt !== undefined && row.status !== "failed",
      jobs: await Promise.all(
        jobs.map(async (job) => {
          const lane = await laneOf(ctx, chainId, job.lane);
          const tx = lane && job.leaseId === lane.leaseId ? lane.txs.at(-1) : undefined;
          const part = tx?.jobs.find((p) => p.id === job._id);
          return {
            lane: job.lane,
            lines: job.lines,
            leasedUntil: lane?.leasedUntil ?? 0,
            ...(tx && part ? { txHash: tx.hash, sending: part.steps.filter((s) => !s.failed).map((s) => s.step), next: part.next } : {}),
          };
        }),
      ),
    };
  },
});

/**
 * Gives a lane to a worker with up to `take` of its waiting jobs, first shares before the rest, oldest first. "busy":
 * another worker has it. "resume": the last worker stopped with a transaction recorded; `txs` are what it may have sent,
 * and `jobs` are its jobs. The worker that holds the lane asks again with the same `leaseId` for its next jobs.
 */
export const lease = mutation({
  args: { secret: v.string(), chainId: v.number(), lane: v.number(), leaseId: v.string(), take: v.number() },
  handler: async (ctx, { secret, chainId, lane, leaseId, take }) => {
    checkSecret(secret);
    checkChainId(chainId);
    if (!CLAIM_ID.test(leaseId)) throw codedError("INVALID_GRANT: leaseId is a UUID");
    const now = Date.now();
    const row = await laneOf(ctx, chainId, lane);
    if (row?.leaseId && row.leaseId !== leaseId && row.leasedUntil > now) return { state: "busy" as const };
    const held = row?.leaseId ? await leasedJobs(ctx, chainId, lane, row.leaseId) : [];
    if (row && row.txs.length > 0 && row.leaseId !== leaseId) {
      for (const job of held) await ctx.db.patch(job._id, { leaseId });
      await ctx.db.patch(row._id, { leaseId, leasedUntil: now + LEASE_MS });
      return { state: "resume" as const, txs: row.txs, jobs: held.map(jobOf) };
    }
    for (const job of held) await ctx.db.patch(job._id, { leaseId: undefined });
    const jobs: Doc<"faucetJobs">[] = [];
    for (const stage of [0, 1]) {
      const room = Math.min(Math.max(1, take), MAX_TAKE) - jobs.length;
      if (room <= 0) break;
      // Jobs added from now on are left out of the read, so a crowd joining never makes a lease start over.
      jobs.push(
        ...(await ctx.db
          .query("faucetJobs")
          .withIndex("by_lane", (q) => q.eq("chainId", chainId).eq("lane", lane).eq("leaseId", undefined).eq("stage", stage).lte("_creationTime", now))
          .take(room)),
      );
    }
    for (const job of jobs) await ctx.db.patch(job._id, { leaseId });
    const fields = { leaseId, leasedUntil: now + LEASE_MS, txs: [] };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert("faucetLanes", { chainId, lane, ...fields });
    return { state: "leased" as const, jobs: jobs.map(jobOf) };
  },
});

const jobOf = (job: Doc<"faucetJobs">) => ({ id: job._id, wallet: job.wallet, stage: job.stage, lines: job.lines });

async function heldLane(ctx: MutationCtx, chainId: number, lane: number, leaseId: string) {
  const row = await laneOf(ctx, chainId, lane);
  return row?.leaseId === leaseId ? row : null;
}

/** Records a signed transaction before it is broadcast: what each job gets from it, and the lines left for later. */
export const sent = mutation({
  args: { secret: v.string(), chainId: v.number(), lane: v.number(), leaseId: v.string(), hash: v.string(), nonce: v.number(), jobs: v.array(jobPart) },
  handler: async (ctx, { secret, chainId, lane, leaseId, hash, nonce, jobs }) => {
    checkSecret(secret);
    const row = await heldLane(ctx, chainId, lane, leaseId);
    if (!row) return { ok: false };
    await ctx.db.patch(row._id, { txs: [...row.txs, { hash, nonce, jobs }], leasedUntil: Date.now() + LEASE_MS });
    return { ok: true };
  },
});

/** Records a job's lines on its wallet's grant; the grant is given once no job of a first share is left. */
async function record(ctx: MutationCtx, job: Doc<"faucetJobs">, steps: Line[], explorer: string | undefined, now: number, txHash?: string, next?: string[]) {
  await ctx.db.delete(job._id);
  if (next && next.length > 0) {
    await ctx.db.insert("faucetJobs", { chainId: job.chainId, wallet: job.wallet, lane: job.lane, stage: 1, attempts: 0, lines: next });
  }
  const row = await grantOf(ctx, job.chainId, job.wallet);
  if (!row) return;
  const given = steps.map(({ kept, ...s }): Step => (s.failed || kept || !txHash ? s : { ...s, txHash }));
  const all = merged(row.steps ?? [], given);
  const first = (await jobsOf(ctx, job.chainId, job.wallet)).some((other) => other.stage === 0);
  await ctx.db.patch(row._id, {
    steps: all,
    ...(row.status === "queued" && !first ? { status: "done" as const, grantedAt: now } : {}),
  });
  await recordGrantActivity(ctx, job.chainId, job.wallet, all, now, { explorer, only: new Set(given.map((s) => s.step)) });
}

/** A recorded transaction was mined: its lines are the wallets', from the record written before it was sent. */
export const settle = mutation({
  args: { secret: v.string(), chainId: v.number(), lane: v.number(), leaseId: v.string(), hash: v.string() },
  handler: async (ctx, { secret, chainId, lane, leaseId, hash }) => {
    checkSecret(secret);
    const row = await heldLane(ctx, chainId, lane, leaseId);
    const tx = row?.txs.find((t) => t.hash === hash);
    if (!row || !tx) return { ok: false };
    const now = Date.now();
    const explorer = await grantExplorer(ctx, chainId);
    for (const part of tx.jobs) {
      const job = await ctx.db.get(part.id);
      if (job) await record(ctx, job, part.steps, explorer, now, hash, part.next);
    }
    const funded = tx.jobs.filter((part) => part.steps.some((s) => s.step === "gas" && !s.failed)).length;
    await ctx.db.patch(row._id, { txs: [], leasedUntil: now + LEASE_MS, ...(funded ? { funded: (row.funded ?? 0) + funded } : {}) });
    return { ok: true };
  },
});

/**
 * Nothing of the lane is in flight: `failed` jobs are recorded with their reasons, the lane's other jobs wait again
 * (`tried`: they count one more try, and one tried too often is recorded as failed). `keep` holds on to the lane.
 */
export const release = mutation({
  args: {
    secret: v.string(),
    chainId: v.number(),
    lane: v.number(),
    leaseId: v.string(),
    failed: v.array(jobPart),
    tried: v.boolean(),
    keep: v.boolean(),
  },
  handler: async (ctx, { secret, chainId, lane, leaseId, failed, tried, keep }) => {
    checkSecret(secret);
    const row = await heldLane(ctx, chainId, lane, leaseId);
    if (!row) return { ok: false };
    const now = Date.now();
    const explorer = failed.length > 0 ? await grantExplorer(ctx, chainId) : undefined;
    for (const part of failed) {
      const job = await ctx.db.get(part.id);
      if (job?.leaseId === leaseId) await record(ctx, job, part.steps, explorer, now, undefined, part.next);
    }
    for (const job of await leasedJobs(ctx, chainId, lane, leaseId)) {
      const attempts = job.attempts + (tried ? 1 : 0);
      if (attempts >= MAX_ATTEMPTS && job.lines) {
        await record(ctx, job, job.lines.map((step) => ({ step, detail: "Network is busy", failed: true })), explorer, now);
      } else await ctx.db.patch(job._id, { leaseId: undefined, attempts });
    }
    await ctx.db.patch(row._id, { txs: [], ...(keep ? { leasedUntil: now + LEASE_MS } : { leaseId: undefined, leasedUntil: 0 }) });
    return { ok: true };
  },
});

/** People the faucet can still fund at which the team is told, and people funded at which it is told too. */
const LEFT_AT = [2_000, 1_000, 500, 250, 100, 50, 0];
const FUNDED_AT = [100, 250, 400, 500, 750, 1_000, 1_500, 2_000, 3_000, 5_000, 7_500, 10_000];
const levelLeft = (left: number) => LEFT_AT.filter((n) => left <= n).at(-1);
const levelFunded = (funded: number) => FUNDED_AT.filter((n) => funded >= n).at(-1);

/** The faucet's stock as its worker read it; the team is emailed when it falls past a level or enough people came. */
export const report = mutation({
  args: { secret: v.string(), chainId: v.number(), ethLeft: v.number(), tokenLeft: v.number(), token: v.string(), wallet: v.string() },
  handler: async (ctx, { secret, chainId, ethLeft, tokenLeft, token, wallet }) => {
    checkSecret(secret);
    const row = await laneOf(ctx, chainId, 0);
    if (!row) return { told: false };
    const told = row.told ?? {};
    const now = { eth: levelLeft(ethLeft), token: levelLeft(tokenLeft), funded: levelFunded(row.funded ?? 0) };
    // A refill raises the level again; only a lower one is news.
    const lower = (next?: number, before?: number) => next !== undefined && (before === undefined || next < before);
    const news = lower(now.eth, told.eth) || lower(now.token, told.token) || (now.funded ?? 0) > (told.funded ?? 0);
    if (now.eth !== told.eth || now.token !== told.token || now.funded !== told.funded) await ctx.db.patch(row._id, { told: now });
    if (news) await ctx.scheduler.runAfter(0, internal.faucetQueue.emailStock, { chainId, funded: row.funded ?? 0, ethLeft, tokenLeft, token, wallet });
    return { told: news };
  },
});

export const emailStock = internalAction({
  args: { chainId: v.number(), funded: v.number(), ethLeft: v.number(), tokenLeft: v.number(), token: v.string(), wallet: v.string() },
  handler: async (_ctx, { chainId, funded, ethLeft, tokenLeft, token, wallet }) => {
    const count = (n: number) => n.toLocaleString("en-US");
    await sendTeamEmail({
      subject: `Avana faucet: ${count(funded)} people funded, test ETH for ${count(ethLeft)} more`,
      text: [
        `People funded so far: ${count(funded)}`,
        `Test ETH left for: ${count(ethLeft)} people`,
        `Test tokens left for: ${count(tokenLeft)} people (${token} runs out first)`,
        "",
        `Faucet wallet (chain ${chainId}): ${wallet}`,
        "Send test ETH to that address to refill it.",
      ].join("\n"),
    });
  },
});
export type FaucetJobId = Id<"faucetJobs">;
