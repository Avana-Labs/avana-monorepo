// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// S7-63: a swap and an Umbrella stake earn their quests as soon as the tracker finds them on chain. The indexer never
// exports either, so waiting for the intent to settle left them unearned for over 25 minutes. The kind is the client's
// word, so the transaction itself must be that call: a transfer to oneself named "swap" earns nothing.
import { avanaActionRouterAbi, avanaBorrowRouterAbi } from "@avana/protocol/abis";
import { convexTest } from "convex-test";
import { type Abi, type AbiFunction, toFunctionSelector } from "viem";
import { beforeEach, expect, test, vi } from "vitest";
import { fixtureHubAsset } from "@avana/services-common/fixtures";
import { TRANSFER_TOPIC } from "../../convex/lib/feePoints";
import { internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

const rpc = vi.hoisted(() => ({ getTransactionReceipt: vi.fn(), getTransaction: vi.fn(), getBlock: vi.fn() }));
vi.mock("../../convex/lib/rpc.ts", () => ({ rpcClient: () => rpc }));
const modules = import.meta.glob("../../convex/**/*.*s");

const WALLET = `0x${"1".repeat(40)}`;
const HASH = `0x${"2".repeat(64)}`;
const BLOCK = `0x${"3".repeat(64)}`;
const [ACTION, BORROW, SWAP, QUOTER] = ["a", "b", "c", "d"].map((c) => `0x${c.repeat(40)}`) as [string, string, string, string];

const callOf = (abi: Abi, name: string) => `${toFunctionSelector(abi.find((i): i is AbiFunction => i.type === "function" && i.name === name)!)}${"0".repeat(64)}`;
const CALLS: Record<string, { to: string; input: string }> = {
  swap: { to: SWAP, input: "0x3593564c" },
  stake: { to: ACTION, input: callOf(avanaActionRouterAbi as Abi, "stake") },
  loop: { to: BORROW, input: callOf(avanaBorrowRouterAbi as Abi, "loop") },
};

async function submitted(kind: string) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", { chainId: 1, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: WALLET, release: "local",
      routers: { actionRouter: ACTION, borrowRouter: BORROW, permit2: WALLET },
      external: [["UniversalRouter", SWAP], ["V4Quoter", QUOTER]].map(([name, address]) => ({ group: "uniswap-v4", name: name!, address: address!, standIn: true })),
    });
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
  rpc.getTransaction.mockResolvedValue(CALLS[kind]);
  const { t, totals } = await submitted(kind);
  await t.action(internal.intents.track, { chainId: 1 });
  expect(await totals()).toMatchObject({ questIds: ["connect-wallet", questId], questPoints: 25 + points });
  await t.action(internal.intents.track, { chainId: 1 });
  expect((await totals())?.questPoints).toBe(25 + points);
});

test.each(["swap", "stake", "loop", "borrow", "supply", "repay", "pledge"])("a transaction that is not a %s earns nothing by saying so", async (kind) => {
  const others = [{ to: WALLET, input: "0x" }, { to: null, input: "0x6000" }, ...Object.entries(CALLS).filter(([name]) => name !== kind).map(([, call]) => call)];
  for (const call of others) {
    rpc.getTransaction.mockResolvedValue(call);
    const { t, totals } = await submitted(kind);
    await t.action(internal.intents.track, { chainId: 1 });
    expect(await totals(), `${kind} as ${call.to} ${call.input.slice(0, 10)}`).toBeNull();
  }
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

// Anyone can send the fee wallet a token and name the transaction "borrow": only an action of the app earns points.
test("a fee paid by an action of the app earns points, a bare transfer to the fee wallet earns none", async () => {
  const FEE_WALLET = `0x${"f".repeat(40)}`;
  const pad = (a: string) => `0x${"0".repeat(24)}${a.slice(2)}`;
  const logs = [{ address: fixtureHubAsset.underlying, topics: [TRANSFER_TOPIC, pad(WALLET), pad(FEE_WALLET)], data: `0x${(12_500_000n).toString(16).padStart(64, "0")}` }];
  const pointsFor = async (to: string) => {
    rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: WALLET, to, blockNumber: 10n, blockHash: BLOCK, logs });
    rpc.getTransaction.mockResolvedValue({ to, input: "0x" });
    const { t } = await submitted("borrow");
    await t.run(async (ctx) => {
      const deployment = await ctx.db.query("deployments").first();
      await ctx.db.patch(deployment!._id, { feeRecipient: FEE_WALLET });
      await ctx.db.insert("hubAssets", { ...fixtureHubAsset, chainId: 1, slug: "usdc", updatedAt: 0, decimals: 6, priceUsd8: "100000000", lendReserves: [...fixtureHubAsset.lendReserves] });
    });
    await t.action(internal.intents.track, { chainId: 1 });
    return (await t.run((ctx) => ctx.db.query("rewardTotals").collect())).reduce((sum, row) => sum + (row.feePoints ?? 0), 0);
  };
  expect(await pointsFor(BORROW)).toBe(12);
  expect(await pointsFor(fixtureHubAsset.underlying)).toBe(0);
});
