// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Reward points: quests awarded once from a wallet's first deposit, borrow, repay and pledge, tenure computed on read,
// and the fee slot summed with them.
import { convexTest } from "convex-test";
import { fixtureHubAsset } from "@avana/services-common/fixtures";
import { getAddress } from "viem";
import { describe, expect, test } from "vitest";
import { api } from "../../convex/_generated/api";
import { addSupplyVolume, awardPoints, awardQuestForIntent, awardQuestForLog, QUEST_OF_INTENT_KIND, QUEST_OF_LOG, QUEST_POINTS, supplyUsdOfLog, tenurePoints } from "../../convex/lib/rewards";
import { CLIENT_QUEST_POINTS } from "../../convex/lib/clientQuests";
import { DEFAULT_REDEMPTION } from "../../convex/lib/redemptionRules";
import { noteFirstSeen } from "../../convex/lib/membership";
import { shortWallet } from "../../convex/lib/format";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.*s");
const WALLET = "0xAbC0000000000000000000000000000000000001";
const DAY = 86_400_000;

describe("tenure points", () => {
  test("100 for each full 30 days, nothing before the first period", () => {
    const at = (days: number) => tenurePoints(0, days * DAY);
    expect([at(0), at(29.9), at(30), at(59.9), at(60), at(365)]).toEqual([0, 0, 100, 100, 200, 1200]);
    expect(tenurePoints(10 * DAY, 5 * DAY)).toBe(0);
  });
});

describe("quest points", () => {
  test("every quest of a log or an intent has points, and the five action quests are the app's", () => {
    for (const questId of [...Object.values(QUEST_OF_LOG), ...Object.values(QUEST_OF_INTENT_KIND)]) expect(QUEST_POINTS[questId]).toBeGreaterThan(0);
    expect(Object.keys(QUEST_POINTS).sort()).toEqual(["first-borrow", "first-lend-deposit", "first-loop", "first-repay", "first-swap", "pledge-uniswap-v3-position", "stake-umbrella", "supply-500-lend"]);
  });

  test("every quest a wallet can do alone adds up to the largest redemption", () => {
    const solo = ["connect-wallet", "review-risk-basics", "favorite-market", "favorite-lend-market", "share-referral-link"];
    const total = Object.values(QUEST_POINTS).reduce((sum, p) => sum + p, 0) + solo.reduce((sum, id) => sum + CLIENT_QUEST_POINTS[id]!, 0);
    expect(total).toBeGreaterThanOrEqual((DEFAULT_REDEMPTION.pointsPerStep * DEFAULT_REDEMPTION.maxBps) / DEFAULT_REDEMPTION.bpsPerStep);
  });

  test("a swap, a loop and an Umbrella stake each complete their quest, a loop its first loan too", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      for (const kind of ["swap", "loop", "stake", "swap"]) await awardQuestForIntent(ctx, WALLET, kind, 1_000);
    });
    const summary = await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.summary, { wallet: WALLET });
    // A loop borrows its debt: it is the wallet's first loan too.
    expect([...summary.completedQuests].sort()).toEqual(["connect-wallet", "first-borrow", "first-loop", "first-swap", "stake-umbrella"]);
    expect(summary.questPoints).toBe(25 + 125 + 300 + 50 + 200);
  });
});

describe("points leaderboard", () => {
  const A = "0x00000000000000000000000000000000000000a1";
  const B = "0x00000000000000000000000000000000000000b2";
  const C = "0x00000000000000000000000000000000000000c3";

  test("ranks every wallet by points and always places the asking wallet", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await awardQuestForIntent(ctx, A, "loop", 1_000);
      await awardQuestForIntent(ctx, B, "swap", 1_000);
      // A row from before `points` was kept still ranks by its sum.
      await ctx.db.insert("rewardTotals", { wallet: C, questPoints: 200, feePoints: 30, questIds: ["x", "y"], updatedAt: 1 });
    });
    const board = await t.withIdentity({ subject: B }).query(api.wallet.rewards.leaderboard, { wallet: B });
    expect(board.rows.map((r) => [r.rank, r.wallet, r.points, r.quests])).toEqual([
      [1, shortWallet(getAddress(A)), 375, 3],
      [2, shortWallet(getAddress(C)), 230, 2],
      [3, shortWallet(getAddress(B)), 150, 2],
    ]);
    // Public: no full address leaves.
    expect(JSON.stringify(board)).not.toMatch(/0x[0-9a-f]{40}/);
    expect(board.me).toEqual({ rank: 3, points: 150, quests: 2, invited: 0 });
    // A wallet with no points yet is placed after every listed wallet: the board is never empty to it.
    expect((await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.leaderboard, { wallet: WALLET })).me).toEqual({ rank: 4, points: 0, quests: 0, invited: 0 });
    expect((await t.query(api.wallet.rewards.leaderboard, {})).me).toBeNull();
  });

  test("a log completes its quest once, whichever log of the quest comes again", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await awardQuestForLog(ctx, WALLET, "AaveSpoke.Supply", 1_000);
      await awardQuestForLog(ctx, WALLET, "AaveSpoke.Supply", 2_000);
      await awardQuestForLog(ctx, WALLET, "AaveAdapter.Repaid", 3_000);
      await awardQuestForLog(ctx, WALLET, "AaveAdapter.RepaidWithCollateral", 4_000);
      await awardQuestForLog(ctx, WALLET, "AaveSpoke.Withdraw", 5_000);
      await awardQuestForLog(ctx, WALLET, "AaveAdapter.Borrowed", 0);
    });
    const [events, totals] = await t.run(async (ctx) => [await ctx.db.query("rewardEvents").collect(), await ctx.db.query("rewardTotals").collect()] as const);
    expect(events.map((e) => [e.key, e.points]).sort()).toEqual([["quest:connect-wallet", 25], ["quest:first-lend-deposit", 40], ["quest:first-repay", 30]]);
    expect(totals).toHaveLength(1);
    expect(totals[0]).toMatchObject({ wallet: WALLET.toLowerCase(), questPoints: 95, feePoints: 0 });
    expect([...totals[0]!.questIds].sort()).toEqual(["connect-wallet", "first-lend-deposit", "first-repay"]);
  });

  test("awarding the same key twice, or no points, changes nothing", async () => {
    const t = convexTest(schema, modules);
    const results = await t.run(async (ctx) => [
      await awardPoints(ctx, { wallet: WALLET, kind: "fee", key: "fee:1:0xaa", points: 12, at: 1 }),
      await awardPoints(ctx, { wallet: WALLET, kind: "fee", key: "fee:1:0xaa", points: 12, at: 2 }),
      await awardPoints(ctx, { wallet: WALLET, kind: "fee", key: "fee:1:0xbb", points: 0, at: 3 }),
    ]);
    expect(results).toEqual([true, false, false]);
    expect(await t.run((ctx) => ctx.db.query("rewardTotals").collect())).toMatchObject([{ feePoints: 12, questPoints: 0 }]);
  });
});

describe("rewards summary", () => {
  test("is zero for a wallet with no activity, and rejects a malformed wallet", async () => {
    const t = convexTest(schema, modules);
    expect(await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.summary, { wallet: WALLET })).toMatchObject({ earnedPoints: 0, tenurePoints: 0, questPoints: 0, feePoints: 0, completedQuests: [], historyChecked: true });
    await expect(t.query(api.wallet.rewards.summary, { wallet: "0x12" })).rejects.toThrow(/20-byte address/);
  });

  test("is read by the wallet's own session only: anyone else sees a wallet with no activity", async () => {
    const t = convexTest(schema, modules);
    await t.run((ctx) => awardQuestForIntent(ctx, WALLET, "swap", 1_000));
    const [mine, stranger, nobody] = [WALLET, "0x00000000000000000000000000000000000000d4", null].map((subject) => (subject ? t.withIdentity({ subject }) : t));
    const page = { wallet: WALLET, paginationOpts: { numItems: 10, cursor: null } };
    expect((await mine!.query(api.wallet.rewards.summary, { wallet: WALLET })).completedQuests).toContain("first-swap");
    expect((await mine!.query(api.wallet.rewards.history, page)).page.length).toBeGreaterThan(0);
    for (const other of [stranger!, nobody!]) {
      expect(await other.query(api.wallet.rewards.summary, { wallet: WALLET })).toMatchObject({ earnedPoints: 0, completedQuests: [], activeRedemptions: [] });
      expect(await other.query(api.wallet.rewards.history, page)).toMatchObject({ page: [], isDone: true });
      expect((await other.query(api.wallet.rewards.leaderboard, { wallet: WALLET })).me).toBeNull();
    }
  });

  test("adds tenure, quest and fee points, with the completed quests", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await noteFirstSeen(ctx, WALLET, Date.now() - 65 * DAY, "onchain");
      await awardQuestForLog(ctx, WALLET, "AaveAdapter.Borrowed", 1_000);
      await awardPoints(ctx, { wallet: WALLET, kind: "fee", key: "fee:1:0xaa", points: 7, at: 2 });
    });
    expect(await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.summary, { wallet: WALLET.toLowerCase() })).toMatchObject({
      earnedPoints: 200 + 75 + 7,
      tenurePoints: 200,
      questPoints: 75,
      feePoints: 7,
      completedQuests: ["connect-wallet", "first-borrow"],
      historyChecked: true,
    });
  });
});

const asset = { ...fixtureHubAsset, slug: "usdc", updatedAt: 0, decimals: 6, priceUsd8: "100000000" };
const assetKey = `${asset.chainId}:${asset.hub}:${asset.assetId}`;
const supplyLog = (units: string) => ({ kind: "AaveSpoke.Supply", hubAssetKey: assetKey, args: { suppliedAmount: units } });

describe("intent and volume quests", () => {
  test("a confirmed transaction completes the quest of its kind once, together with the log of the same action", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await awardQuestForIntent(ctx, WALLET, "borrow", 1_000);
      await awardQuestForIntent(ctx, WALLET, "repayWithCollateral", 2_000);
      await awardQuestForIntent(ctx, WALLET, "withdraw", 3_000);
      await awardQuestForLog(ctx, WALLET, "AaveAdapter.Borrowed", 4_000);
    });
    const totals = await t.run((ctx) => ctx.db.query("rewardTotals").collect());
    expect(totals[0]).toMatchObject({ questPoints: 105 });
    expect([...totals[0]!.questIds].sort()).toEqual(["connect-wallet", "first-borrow", "first-repay"]);
  });

  test("values a supply at the Hub asset's price, and 0 for another log, an unknown asset or a bad amount", async () => {
    const t = convexTest(schema, modules);
    const values = await t.run(async (ctx) => {
      await ctx.db.insert("hubAssets", { ...asset, lendReserves: [...asset.lendReserves] });
      return [
        await supplyUsdOfLog(ctx, supplyLog("250000000")),
        await supplyUsdOfLog(ctx, { ...supplyLog("1"), kind: "AaveSpoke.Withdraw" }),
        await supplyUsdOfLog(ctx, { ...supplyLog("1"), hubAssetKey: `${asset.chainId}:${asset.hub}:99999` }),
        await supplyUsdOfLog(ctx, supplyLog("abc")),
      ];
    });
    expect(values).toEqual([250, 0, 0, 0]);
  });

  test("the volume quest is awarded once the supplied total reaches $500, and only once", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await addSupplyVolume(ctx, WALLET, 300, 1_000);
      await addSupplyVolume(ctx, WALLET, 0, 1_500);
    });
    expect((await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.summary, { wallet: WALLET })).completedQuests).toEqual([]);
    await t.run(async (ctx) => {
      await addSupplyVolume(ctx, WALLET, 200, 2_000);
      await addSupplyVolume(ctx, WALLET, 900, 3_000);
    });
    const totals = await t.run((ctx) => ctx.db.query("rewardTotals").collect());
    expect(totals).toHaveLength(1);
    expect(totals[0]).toMatchObject({ supplyUsd: 1400, questPoints: 100, questIds: ["supply-500-lend"] });
  });
});
