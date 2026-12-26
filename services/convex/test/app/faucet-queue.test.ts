// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The faucet's queue (faucetQueue.ts): a wallet's funds become jobs once, one worker holds a lane, what a mined
// transaction gave is read from the record written before it was sent, and a stopped worker's lane is taken over with it.

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import schema from "../../convex/schema";
import { api } from "../../convex/_generated/api";
import { LEASE_MS, MAX_ATTEMPTS } from "../../convex/faucetQueue";

const modules = import.meta.glob("../../convex/**/*.*s");
const chainId = 999;
const WALLET = "0x00000000000000000000000000000000000000a1";
const walletOf = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
let secret = "";

beforeEach(() => {
  secret = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  vi.stubEnv("CONVEX_FAUCET_SECRET", secret);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function setup() {
  const t = convexTest(schema, modules);
  const lane = (n: number, worker: number) => ({ secret, chainId, lane: n, leaseId: id(worker) });
  return {
    t,
    join: (wallet = WALLET, more: { network?: string; lines?: string[]; gas?: boolean } = {}) =>
      t.mutation(api.faucetQueue.join, { secret, chainId, chain: "ethereum", wallet, lanes: 1, gas: true, ...more }),
    view: (wallet = WALLET) => t.query(api.faucetQueue.view, { secret, chainId, wallet }),
    lease: async (n: number, worker: number, take = 10) => {
      vi.setSystemTime(Date.now() + 1);
      return t.mutation(api.faucetQueue.lease, { ...lane(n, worker), take });
    },
    sent: (n: number, worker: number, tx: { hash: string; nonce: number; jobs: { id: string; steps: { step: string; detail: string; failed?: boolean; kept?: boolean }[]; next?: string[] }[] }) =>
      t.mutation(api.faucetQueue.sent, { ...lane(n, worker), ...tx, jobs: tx.jobs as never }),
    settle: (n: number, worker: number, h: string) => t.mutation(api.faucetQueue.settle, { ...lane(n, worker), hash: h }),
    release: (n: number, worker: number, how: { failed?: never[]; tried?: boolean; keep?: boolean } = {}) =>
      t.mutation(api.faucetQueue.release, { ...lane(n, worker), failed: [], tried: false, keep: false, ...how }),
  };
}
type Setup = ReturnType<typeof setup>;
async function leased(q: Setup, lane: number, worker: number) {
  const got = await q.lease(lane, worker);
  if (got.state !== "leased") throw new Error(got.state);
  return got.jobs;
}
/** Gives a wallet its ETH and first share, with `next` left for later. */
async function grant(q: Setup, next: string[] = []) {
  await q.join();
  const [gas] = await leased(q, 0, 1);
  await q.sent(0, 1, { hash: hash(1), nonce: 0, jobs: [{ id: gas!.id, steps: [{ step: "gas", detail: "topped up to 0.025 ETH (1 wei)" }] }] });
  await q.settle(0, 1, hash(1));
  const [share] = await leased(q, 1, 2);
  await q.sent(1, 2, { hash: hash(2), nonce: 0, jobs: [{ id: share!.id, steps: [{ step: "token USDC", detail: "10 USDC (1 units) sent" }], ...(next.length ? { next } : {}) }] });
  await q.settle(1, 2, hash(2));
}

describe("faucetQueue", () => {
  test("a wallet joins once, is granted when its ETH and first share are in, and its later lines follow", async () => {
    const q = setup();
    expect(await q.join()).toEqual({ state: "queued" });
    expect(await q.join(WALLET.toUpperCase().replace("0X", "0x"))).toEqual({ state: "queued" });
    const [gas, ...more] = await leased(q, 0, 1);
    expect([gas, more]).toMatchObject([{ wallet: WALLET, stage: 0, lines: ["gas"] }, []]);
    await q.sent(0, 1, { hash: hash(1), nonce: 0, jobs: [{ id: gas!.id, steps: [{ step: "gas", detail: "topped up to 0.025 ETH (1 wei)" }] }] });
    expect((await q.view()).jobs.find((j) => j.lane === 0)).toMatchObject({ txHash: hash(1), sending: ["gas"] });
    expect(await q.settle(0, 1, hash(1))).toEqual({ ok: true });
    // A second settle of the same transaction gives nothing more.
    expect(await q.settle(0, 1, hash(1))).toEqual({ ok: false });
    expect(await q.view()).toMatchObject({ granted: false, jobs: [{ lane: 1 }] });

    const [share] = await leased(q, 1, 2);
    expect(share!.lines).toBeUndefined();
    await q.sent(1, 2, { hash: hash(2), nonce: 0, jobs: [{ id: share!.id, steps: [{ step: "token USDC", detail: "10 USDC (1 units) sent" }], next: ["Loop LP"] }] });
    await q.settle(1, 2, hash(2));
    const view = await q.view();
    expect(view).toMatchObject({ granted: true, jobs: [{ lines: ["Loop LP"] }] });
    expect(view.record!.steps.map((s) => [s.step, s.txHash])).toEqual([["gas", hash(1)], ["token USDC", hash(2)]]);
    const [rest] = await leased(q, 1, 2);
    expect(rest).toMatchObject({ stage: 1, lines: ["Loop LP"] });
    // Each line sent is a row of the wallet's Activity.
    expect((await q.t.run((ctx) => ctx.db.query("walletActivity").collect())).map((row) => row.txHash).sort()).toEqual([hash(1), hash(2)]);
  });

  test("a finished wallet gets its record; its failed lines are queued again, what arrived never is", async () => {
    const q = setup();
    await grant(q);
    expect(await q.join()).toMatchObject({ state: "done", record: { wallet: WALLET, steps: [{ step: "gas" }, { step: "token USDC" }] } });
    await q.t.run(async (ctx) => {
      const row = (await ctx.db.query("faucetGrants").first())!;
      await ctx.db.patch(row._id, { steps: [...row.steps!, { step: "Loop LP", detail: "Network is busy", failed: true }, { step: "check chain", detail: "x", failed: true }] });
    });
    expect(await q.join()).toEqual({ state: "queued" });
    expect((await q.view()).jobs.map((j) => j.lines)).toEqual([["Loop LP"]]);
    const [job] = await leased(q, 1, 2);
    await q.sent(1, 2, { hash: hash(3), nonce: 1, jobs: [{ id: job!.id, steps: [{ step: "Loop LP", detail: "minted" }, { step: "gas", detail: "late", failed: true }] }] });
    await q.settle(1, 2, hash(3));
    expect((await q.view()).record!.steps.map((s) => [s.step, s.failed ?? false])).toEqual([["gas", false], ["token USDC", false], ["Loop LP", false], ["check chain", true]]);
    expect(await q.join()).toMatchObject({ state: "done" });
  });

  test("a line the wallet had already names no transaction", async () => {
    const q = setup();
    await q.join();
    const [gas] = await leased(q, 0, 1);
    await q.sent(0, 1, { hash: hash(1), nonce: 0, jobs: [{ id: gas!.id, steps: [{ step: "gas", detail: "0.025 ETH already held", kept: true }] }] });
    await q.settle(0, 1, hash(1));
    expect((await q.view()).record!.steps).toEqual([{ step: "gas", detail: "0.025 ETH already held" }]);
  });

  test("Get LP adds one market's LP to a granted wallet only, once at a time", async () => {
    const q = setup();
    expect(await q.join(WALLET, { lines: ["Market 3-105 LP"], gas: false })).toEqual({ state: "none" });
    await grant(q);
    for (let i = 0; i < 2; i++) expect(await q.join(WALLET, { lines: ["Market 3-105 LP"], gas: false })).toEqual({ state: "queued" });
    expect((await q.view()).jobs).toHaveLength(1);
  });

  test("one worker holds a lane; a stopped one's transaction is handed to the next, never dropped", async () => {
    const q = setup();
    await q.join();
    const [share] = await leased(q, 1, 1);
    expect(await q.lease(1, 2)).toEqual({ state: "busy" });
    const jobs = [{ id: share!.id, steps: [{ step: "token USDC", detail: "10 USDC (1 units) sent" }] }];
    await q.sent(1, 1, { hash: hash(1), nonce: 5, jobs });
    await q.sent(1, 1, { hash: hash(2), nonce: 5, jobs });
    vi.setSystemTime(Date.now() + LEASE_MS + 1);
    expect(await q.lease(1, 2)).toMatchObject({ state: "resume", txs: [{ hash: hash(1), nonce: 5 }, { hash: hash(2), nonce: 5 }], jobs: [{ wallet: WALLET }] });
    // The first worker lost the lane: nothing it says counts any more.
    expect(await q.sent(1, 1, { hash: hash(3), nonce: 6, jobs })).toEqual({ ok: false });
    expect(await q.settle(1, 1, hash(1))).toEqual({ ok: false });
    expect(await q.release(1, 1)).toEqual({ ok: false });
    expect(await q.settle(1, 2, hash(1))).toEqual({ ok: true });
    expect((await q.view()).record!.steps).toEqual([{ step: "token USDC", detail: "10 USDC (1 units) sent", txHash: hash(1) }]);
    expect(await leased(q, 1, 2)).toEqual([]);
  });

  test("a hold takes the lane without a job and never a stopped worker's transactions", async () => {
    const q = setup();
    await q.join();
    const hold = (worker: number) => {
      vi.setSystemTime(Date.now() + 1);
      return q.t.mutation(api.faucetQueue.lease, { secret, chainId, lane: 0, leaseId: id(worker), take: 1, hold: true });
    };
    expect(await hold(9)).toEqual({ state: "leased", jobs: [] });
    expect(await q.lease(0, 1)).toEqual({ state: "busy" });
    await q.release(0, 9);
    // The gas job was never taken: the next worker gets it.
    const [gas] = await leased(q, 0, 1);
    expect(gas).toMatchObject({ wallet: WALLET, stage: 0 });
    await q.sent(0, 1, { hash: hash(1), nonce: 0, jobs: [{ id: gas!.id, steps: [{ step: "gas", detail: "sent" }] }] });
    vi.setSystemTime(Date.now() + LEASE_MS + 1);
    // The stopped worker's transaction waits for a worker, not for the hold.
    expect(await hold(9)).toEqual({ state: "busy" });
    expect(await q.lease(0, 2)).toMatchObject({ state: "resume", txs: [{ hash: hash(1) }] });
  });

  test("first shares go before anyone's rest", async () => {
    const q = setup();
    await grant(q, ["Loop LP"]);
    await q.join(walletOf(7));
    expect((await leased(q, 1, 2)).map((job) => [job.wallet, job.stage])).toEqual([[walletOf(7), 0], [WALLET, 1]]);
  });

  test("lines tried too often are recorded as failed; a first share waits until it goes", async () => {
    const q = setup();
    await grant(q, ["Loop LP"]);
    await q.release(1, 2);
    await q.join(walletOf(7));
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await leased(q, 1, 10 + i);
      await q.release(1, 10 + i, { tried: true });
    }
    expect(await q.view()).toMatchObject({ granted: true, jobs: [] });
    expect((await q.view()).record!.steps.at(-1)).toEqual({ step: "Loop LP", detail: "Network is busy", failed: true });
    expect((await q.view(walletOf(7))).jobs).toHaveLength(2);
  });

  test("a hundred wallets asking at once: each is queued once and gets its ETH once", async () => {
    const q = setup();
    const wallets = Array.from({ length: 100 }, (_, i) => walletOf(i + 1));
    // Twenty of them press twice.
    const joined = await Promise.all([...wallets, ...wallets.slice(0, 20)].map((wallet) => q.join(wallet)));
    expect(joined.every((answer) => answer.state === "queued")).toBe(true);
    const funded: string[] = [];
    for (let round = 0; round < 30; round++) {
      const got = await q.lease(0, 1);
      if (got.state !== "leased" || got.jobs.length === 0) break;
      funded.push(...got.jobs.map((job) => job.wallet));
      const tx = hash(1_000 + round);
      await q.sent(0, 1, { hash: tx, nonce: round, jobs: got.jobs.map((job) => ({ id: job.id, steps: [{ step: "gas", detail: "topped up to 0.025 ETH (1 wei)" }] })) });
      await q.settle(0, 1, tx);
    }
    expect(funded).toHaveLength(100);
    expect([...funded].sort()).toEqual([...wallets].sort());
  });

  test("every new wallet from one network is queued, however many", async () => {
    const q = setup();
    const network = "203.0.113.7";
    for (let n = 1; n <= 40; n++) expect(await q.join(walletOf(n), { network })).toEqual({ state: "queued" });
    expect(await q.join(walletOf(1), { network })).toEqual({ state: "queued" });
  });

  test("the team is told once as the stock falls past a level and as people come, and again after a refill runs low", async () => {
    const q = setup();
    const report = (ethLeft: number, tokenLeft: number) => q.t.mutation(api.faucetQueue.report, { secret, chainId, ethLeft, tokenLeft, token: "WETH", wallet: WALLET });
    expect(await report(5_000, 5_000)).toEqual({ told: false });
    await q.lease(0, 1);
    expect(await report(5_000, 5_000)).toEqual({ told: false });
    expect(await report(990, 5_000)).toEqual({ told: true });
    expect(await report(980, 5_000)).toEqual({ told: false });
    expect(await report(5_000, 5_000)).toEqual({ told: false });
    expect(await report(990, 5_000)).toEqual({ told: true });
    await q.t.run(async (ctx) => {
      const lane = (await ctx.db.query("faucetLanes").first())!;
      await ctx.db.patch(lane._id, { funded: 400 });
    });
    expect(await report(990, 5_000)).toEqual({ told: true });
    expect(await report(990, 5_000)).toEqual({ told: false });
  });

  test("people funded counts every lane, not only the first", async () => {
    const q = setup();
    const report = () => q.t.mutation(api.faucetQueue.report, { secret, chainId, ethLeft: 5_000, tokenLeft: 5_000, token: "WETH", wallet: WALLET });
    await q.lease(0, 1);
    expect(await report()).toEqual({ told: false });
    await q.t.run(async (ctx) => {
      for (const [lane, funded] of [[1, 60], [2, 50]] as const) await ctx.db.insert("faucetLanes", { chainId, lane, funded, txs: [], leasedUntil: 0 });
    });
    expect(await report()).toEqual({ told: true });
    // The email states the sum too, not only the level it passed.
    const emails = await q.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("emailStock")));
    expect(emails.map((job) => (job.args[0] as { funded: number }).funded)).toEqual([110]);
  });

  test("every function refuses a caller without the server's secret", async () => {
    const q = setup();
    const right = secret;
    secret = "x".repeat(64);
    const calls = [() => q.join(), () => q.view(), () => q.lease(0, 1), () => q.sent(0, 1, { hash: hash(1), nonce: 0, jobs: [] }), () => q.settle(0, 1, hash(1)), () => q.release(0, 1)];
    for (const call of calls) await expect(call()).rejects.toThrow(/UNAUTHORIZED/);
    await expect(q.t.mutation(api.faucetQueue.report, { secret, chainId, ethLeft: 1, tokenLeft: 1, token: "x", wallet: WALLET })).rejects.toThrow(/UNAUTHORIZED/);
    vi.stubEnv("CONVEX_FAUCET_SECRET", "");
    secret = "";
    await expect(q.join()).rejects.toThrow(/UNAUTHORIZED/);
    expect(right).toHaveLength(64);
  });
});
