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
