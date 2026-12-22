// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// S7-63: a swap and an Umbrella stake earn their quests as soon as the tracker finds them on chain. The indexer never
// exports either, so waiting for the intent to settle left them unearned for over 25 minutes.
import { convexTest } from "convex-test";
import { beforeEach, expect, test, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

const rpc = vi.hoisted(() => ({ getTransactionReceipt: vi.fn(), getBlock: vi.fn() }));
vi.mock("../../convex/lib/rpc.ts", () => ({ rpcClient: () => rpc }));
const modules = import.meta.glob("../../convex/**/*.*s");

const WALLET = `0x${"1".repeat(40)}`;
const HASH = `0x${"2".repeat(64)}`;
const BLOCK = `0x${"3".repeat(64)}`;

async function submitted(kind: string) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", { chainId: 1, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: WALLET, release: "local" });
    await ctx.db.insert("intents", { wallet: WALLET, chainId: 1, txHash: HASH, kind, status: "pending", submittedAt: Date.now(), open: true, checkedAt: 0, updatedAt: Date.now() });
  });
  const totals = () => t.run((ctx) => ctx.db.query("rewardTotals").withIndex("by_wallet", (q) => q.eq("wallet", WALLET)).unique());
  return { t, totals };
}

beforeEach(() => {
  // Mined in block 10 while the chain has finalized block 5: included, not settled.
  rpc.getBlock.mockResolvedValue({ number: 5n, hash: BLOCK });
  rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: WALLET, blockNumber: 10n, blockHash: BLOCK, logs: [] });
});

test.each([["swap", "first-swap", 125], ["stake", "stake-umbrella", 200]])("a mined %s earns its quest before it is final, once", async (kind, questId, points) => {
  const { t, totals } = await submitted(kind);
  await t.action(internal.intents.track, { chainId: 1 });
  expect(await totals()).toMatchObject({ questIds: ["connect-wallet", questId], questPoints: 25 + points });
  await t.action(internal.intents.track, { chainId: 1 });
  expect((await totals())?.questPoints).toBe(25 + points);
});

test("another wallet's transaction and a reverted one earn nothing", async () => {
  rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: `0x${"9".repeat(40)}`, blockNumber: 10n, blockHash: BLOCK, logs: [] });
  const foreign = await submitted("swap");
  await foreign.t.action(internal.intents.track, { chainId: 1 });
  expect(await foreign.totals()).toBeNull();
  rpc.getTransactionReceipt.mockResolvedValue({ status: "reverted", from: WALLET, blockNumber: 10n, blockHash: BLOCK, logs: [] });
  const reverted = await submitted("swap");
  await reverted.t.action(internal.intents.track, { chainId: 1 });
  expect(await reverted.totals()).toBeNull();
});
