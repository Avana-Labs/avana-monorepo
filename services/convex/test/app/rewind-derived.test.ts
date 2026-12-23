// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A rewind takes back everything the import derived from the logs it removes (B10, 23 Dec): the wallet's notifications,
// quest and fee points, supply volume and its quest, first sign, referral activation and the owner's "3 active" quest,
// and the "Rewards ready" notices those points sent. What a remaining log still earns stays, moved to that log's time.

import { convexTest } from "convex-test";
import { fixtureHubAsset } from "@avana/services-common/fixtures";
import { describe, expect, test } from "vitest";
import { internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.*s");

const LEND = "0x00000000000000000000000000000000000001e0";
const ADAPTER = "0x00000000000000000000000000000000000001a0";
const WALLET = "0x00000000000000000000000000000000000000c0";
const OWNER = "0x00000000000000000000000000000000000000d0";
const FRIENDS = ["0x00000000000000000000000000000000000000d1", "0x00000000000000000000000000000000000000d2"];
const HASH = `0x${"ab".repeat(32)}`;
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
// Recent blocks, so the import notifies (it skips logs older than a day).
const T0 = Math.floor(Date.now() / 1000) - 3_600;
const asset = { ...fixtureHubAsset, slug: "usdc", updatedAt: 0, decimals: 6, priceUsd8: "100000000", lend: { ...fixtureHubAsset.lend, spoke: LEND }, lendReserves: [{ ...fixtureHubAsset.lendReserves[0]!, spoke: LEND, reserveId: "0" }] };

type Rec = { kind: string; address: string; args: Record<string, unknown>; txHash: string };

async function setup(chains: number[] = [1]) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (const chainId of chains) {
      await ctx.db.insert("deployments", { chainId, chainSlug: `chain-${chainId}`, hubs: [], lendSpokes: [LEND], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: LEND, release: "test" });
      await ctx.db.insert("hubAssets", { ...asset, chainId, lendReserves: [...asset.lendReserves] });
    }
  });
  const after = new Map<number, string | null>();
  let logIndex = 0;
  const page = async (chainId: number, block: number, records: Rec[]) => {
    const n = String(block);
    const p = {
      schemaVersion: 1, pageHash: HASH, after: (after.get(chainId) ?? null) === null ? null : { throughBlock: after.get(chainId) }, fromBlock: n, toBlock: n, toBlockHash: HASH,
      blocks: [{ number: n, hash: HASH, timestamp: String(T0 + block * 12) }],
      records: records.map((r) => ({ key: `${chainId}:${r.txHash}:${logIndex}`, blockNumber: n, blockHash: HASH, logIndex: logIndex++, ...r })),
    };
    expect(await t.mutation(internal.ingest.apply.applyPage, { chainId, page: p })).toEqual({ applied: true });
    after.set(chainId, n);
  };
  const rewind = async (chainId: number, throughBlock: string) => {
    while (!(await t.mutation(internal.ingest.apply.rewind, { chainId, throughBlock, throughBlockHash: HASH, batch: 1 })).done);
  };
  // Every derived row, without ids and write times.
  const state = () =>
    t.run(async (ctx) => {
      const strip = <R extends Record<string, unknown>>(rows: R[]) =>
        rows.map(({ _id, _creationTime, updatedAt, ...rest }) => rest).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      return {
        notifications: strip(await ctx.db.query("notifications").collect()),
        rewardEvents: strip(await ctx.db.query("rewardEvents").collect()),
        rewardTotals: strip(await ctx.db.query("rewardTotals").collect()),
        rewardAlerts: strip(await ctx.db.query("rewardAlerts").collect()),
        memberships: strip(await ctx.db.query("memberships").collect()),
        referralAttributions: strip(await ctx.db.query("referralAttributions").collect()),
        referralTotals: strip(await ctx.db.query("referralTotals").collect()),
      };
    });
  return { t, page, rewind, state };
}

const supply = (wallet: string, usd: number, txHash: string): Rec => ({ kind: "AaveSpoke.Supply", address: LEND, txHash, args: { reserveId: "0", caller: wallet, user: wallet, suppliedShares: "1", suppliedAmount: String(usd * 1_000_000) } });
const borrowed = (wallet: string, txHash: string): Rec => ({ kind: "AaveAdapter.Borrowed", address: ADAPTER, txHash, args: { wallet, marketId: "1", reserveId: "0", amount: "1" } });

describe("rewind of derived rows", () => {
  test("takes back the notifications, points, volume, first sign and referral a rewound log made, to the exact state before", async () => {
    const { t, page, rewind, state } = await setup();
    // The wallet was invited by an owner with two active invitees: its first action makes the third.
    await t.run(async (ctx) => {
      await ctx.db.insert("referralCodes", { wallet: OWNER, code: "abcdefgh" });
      await ctx.db.insert("referralAttributions", { referred: WALLET, owner: OWNER, code: "abcdefgh", capturedAt: 1 });
      for (const f of FRIENDS) await ctx.db.insert("referralAttributions", { referred: f, owner: OWNER, code: "abcdefgh", capturedAt: 1, activatedAt: 2 });
      await ctx.db.insert("referralTotals", { owner: OWNER, invited: 3, active: 2, updatedAt: 0 });
      // A member for under 30 days: no tenure points, so only the quest makes the owner's points redeemable.
      await ctx.db.insert("memberships", { wallet: OWNER, firstSeenAt: Date.now() - 60_000, source: "profile", updatedAt: 0 });
    });
    await page(1, 10, []);
    const before = await state();

    await page(1, 11, [supply(WALLET, 600, tx(1)), borrowed(WALLET, tx(2))]);
    // The tracker's fee award for the borrow's transaction, with no intent left on chain for it.
    await t.mutation(internal.intents.awardFee, { wallet: WALLET, chainId: 1, txHash: tx(2), transfers: [{ token: asset.underlying, amount: "5000000" }] });
    const ingested = await state();
    expect(ingested.notifications.map((n) => `${n.wallet}:${n.kind}:${n.dedupeKey.replace(/:\d+$/, "")}`).sort()).toEqual([
      `${OWNER}:rewards-ready:rewards-ready`,
      `${WALLET}:rewards-ready:rewards-ready`,
      `${WALLET}:tx:tx:${tx(1)}:confirmed`,
      `${WALLET}:tx:tx:${tx(2)}:confirmed`,
    ].sort());
    expect(ingested.rewardEvents.map((e) => `${e.wallet}:${e.key}`).sort()).toEqual([
      `${OWNER}:quest:bring-3-active-users`,
      `${WALLET}:fee:1:${tx(2)}`,
      `${WALLET}:quest:connect-wallet`,
      `${WALLET}:quest:first-borrow`,
      `${WALLET}:quest:first-lend-deposit`,
      `${WALLET}:quest:supply-500-lend`,
    ].sort());
    expect(ingested.rewardTotals.find((r) => r.wallet === WALLET)).toMatchObject({ supplyUsd: 600, questPoints: 215, feePoints: 5, points: 220 });
    expect(ingested.referralTotals).toEqual([{ owner: OWNER, invited: 3, active: 3 }]);
    expect(ingested.memberships.map((m) => m.wallet).sort()).toEqual([WALLET, OWNER].sort());

    await rewind(1, "10");
    expect(await state()).toEqual(before);
    // Idempotent: a second rewind to the same block changes nothing.
    await rewind(1, "10");
    expect(await state()).toEqual(before);
    await t.run(async (ctx) => {
      expect(await ctx.db.query("ingestedLogs").collect()).toEqual([]);
      expect((await ctx.db.query("ingestCheckpoints").collect())[0]?.throughBlock).toBe("10");
    });
  });

  test("keeps what a remaining log still earns: an earlier log keeps the quest, a later one on another chain takes it over", async () => {
    const { page, rewind, state } = await setup([1, 2]);
    // Chain 1: a borrow at block 10 (kept) and one at block 11 (rewound).
    await page(1, 10, [borrowed(WALLET, tx(10))]);
    const before = await state();
    await page(1, 11, [borrowed(WALLET, tx(11))]);
    await rewind(1, "10");
    const kept = await state();
    expect(kept).toEqual(before);
    expect(kept.rewardEvents.find((e) => e.key === "quest:first-borrow")).toMatchObject({ at: (T0 + 120) * 1000, points: 50 });
    expect(kept.notifications.map((n) => n.dedupeKey)).toContain(`tx:${tx(10)}:confirmed`);

    // Chain 1's first borrow is rewound, chain 2's later borrow stays: the quest, its points and the first sign move to it.
    const second = await setup([1, 2]);
    await second.page(1, 10, []);
    await second.page(2, 10, []);
    await second.page(1, 20, [borrowed(WALLET, tx(20))]);
    await second.page(2, 30, [borrowed(WALLET, tx(30))]);
    await second.rewind(1, "10");
    const moved = await second.state();
    const at2 = (T0 + 30 * 12) * 1000;
    expect(moved.rewardEvents.map((e) => [e.key, e.at, e.points]).sort()).toEqual([["quest:connect-wallet", at2, 25], ["quest:first-borrow", at2, 50]]);
    expect(moved.rewardTotals).toEqual([expect.objectContaining({ wallet: WALLET, questPoints: 75, feePoints: 0, points: 75, questIds: ["connect-wallet", "first-borrow"] })]);
    expect(moved.memberships).toEqual([{ wallet: WALLET, firstSeenAt: at2, source: "onchain" }]);
    // Chain 2's notification stays; chain 1's is gone.
    expect(moved.notifications.filter((n) => n.kind === "tx").map((n) => n.dedupeKey)).toEqual([`tx:${tx(30)}:confirmed`]);
  });

  test("keeps fee points and a quest that an on-chain intent of the wallet still earns", async () => {
    const { t, page, rewind, state } = await setup();
    await page(1, 10, []);
    await t.run(async (ctx) => {
      await ctx.db.insert("intents", { wallet: WALLET, chainId: 1, txHash: tx(40), kind: "borrow", status: "confirmed", submittedAt: (T0 + 100) * 1000, open: false, checkedAt: 0, updatedAt: 0 });
    });
    await page(1, 11, [borrowed(WALLET, tx(40))]);
    await t.mutation(internal.intents.awardFee, { wallet: WALLET, chainId: 1, txHash: tx(40), transfers: [{ token: asset.underlying, amount: "3000000" }] });
    await rewind(1, "10");
    const s = await state();
    expect(s.rewardEvents.map((e) => e.key).sort()).toEqual([`fee:1:${tx(40)}`, "quest:connect-wallet", "quest:first-borrow"]);
    expect(s.rewardTotals[0]).toMatchObject({ questPoints: 75, feePoints: 3, points: 78 });
    // The intent owns the transaction's notification (none was written by the import), and the first sign goes with the log.
    expect(s.memberships).toEqual([]);
  });
});
