// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A swap and an Umbrella stake earn their quests as soon as the tracker finds them on chain. The indexer never
// exports either, so waiting for the intent to settle left them unearned for over 25 minutes. The kind is the client's
// word, so the transaction itself must be that call: a transfer to oneself named "swap" earns nothing.
import { avanaActionRouterAbi, avanaBorrowRouterAbi } from "@avana/protocol/abis";
import { convexTest } from "convex-test";
import { type Abi, type AbiFunction, toEventSelector, toFunctionSelector } from "viem";
import { beforeEach, expect, test, vi } from "vitest";
import { fixtureHubAsset } from "@avana/services-common/fixtures";
import { FEE_PAID_TOPIC } from "../../convex/lib/feePoints";
import { internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

const rpc = vi.hoisted(() => ({ getTransactionReceipt: vi.fn(), getTransaction: vi.fn(), getBlock: vi.fn() }));
const rpcClient = vi.hoisted(() => vi.fn((_chainId: number, _opts?: { history?: boolean }) => rpc));
vi.mock("../../convex/lib/rpc.ts", () => ({ rpcClient }));
const modules = import.meta.glob("../../convex/**/*.*s");

const WALLET = `0x${"1".repeat(40)}`;
const HASH = `0x${"2".repeat(64)}`;
const BLOCK = `0x${"3".repeat(64)}`;
const [ACTION, BORROW, SWAP, QUOTER] = ["a", "b", "c", "d"].map((c) => `0x${c.repeat(40)}`) as [string, string, string, string];

const POOL_MANAGER = `0x${"e".repeat(40)}`;

const pad = (a: string) => `0x${"0".repeat(24)}${a.slice(2)}`;
/** A v4 pool's Swap event, called by `router`. */
const swapLog = (router: string, address = POOL_MANAGER) => ({ address, topics: ["0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f", HASH, pad(router)], data: "0x" });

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
      external: [["UniversalRouter", SWAP], ["V4Quoter", QUOTER], ["PoolManager", POOL_MANAGER]].map(([name, address]) => ({ group: "uniswap-v4", name: name!, address: address!, standIn: true })),
    });
    await ctx.db.insert("intents", { wallet: WALLET, chainId: 1, txHash: HASH, kind, status: "pending", submittedAt: Date.now(), open: true, checkedAt: 0, updatedAt: Date.now() });
  });
  const totals = () => t.run((ctx) => ctx.db.query("rewardTotals").withIndex("by_wallet", (q) => q.eq("wallet", WALLET)).unique());
  return { t, totals };
}

beforeEach(() => {
  // Mined in block 10 while the chain has finalized block 5: included, not settled.
  rpc.getBlock.mockResolvedValue({ number: 5n, hash: BLOCK });
  rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: WALLET, blockNumber: 10n, blockHash: BLOCK, logs: [swapLog(SWAP)] });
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
  if (kind === "swap") rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: WALLET, blockNumber: 10n, blockHash: BLOCK, logs: [swapLog(SWAP, QUOTER)] });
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

// The swap router also moves tokens without swapping: only a pool it called makes the transaction a swap.
test("a call to the swap router that swaps nothing earns no swap quest", async () => {
  rpc.getTransaction.mockResolvedValue(CALLS.swap);
  for (const logs of [[], [swapLog(ACTION)]]) {
    rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: WALLET, to: SWAP, blockNumber: 10n, blockHash: BLOCK, logs });
    const { t, totals } = await submitted("swap");
    await t.action(internal.intents.track, { chainId: 1 });
    expect(await totals()).toBeNull();
  }
});

// Anyone can send the fee wallet a token, through any contract: only a fee an Avana router states earns points.
test("a fee an Avana router states earns points, and tokens sent to the fee wallet earn none", async () => {
  const FEE_WALLET = `0x${"f".repeat(40)}`;
  const amount = (12_500_000n).toString(16).padStart(64, "0");
  const token = fixtureHubAsset.underlying;
  const stated = (router: string) => ({ address: router, topics: [FEE_PAID_TOPIC, pad(WALLET), `0x${"0".repeat(64)}`, pad(token)], data: `0x${amount}${pad(FEE_WALLET).slice(2)}` });
  const sent = { address: token, topics: [toEventSelector("event Transfer(address indexed from, address indexed to, uint256 value)"), pad(WALLET), pad(FEE_WALLET)], data: `0x${amount}` };
  const pointsFor = async (kind: string, to: string, logs: unknown[]) => {
    rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: WALLET, to, blockNumber: 10n, blockHash: BLOCK, logs });
    rpc.getTransaction.mockResolvedValue({ to, input: "0x" });
    const { t } = await submitted(kind);
    await t.run(async (ctx) => {
      await ctx.db.insert("hubAssets", { ...fixtureHubAsset, chainId: 1, slug: "usdc", updatedAt: 0, decimals: 6, priceUsd8: "100000000", lendReserves: [...fixtureHubAsset.lendReserves] });
    });
    await t.action(internal.intents.track, { chainId: 1 });
    return (await t.run((ctx) => ctx.db.query("rewardTotals").collect())).reduce((sum, row) => sum + (row.feePoints ?? 0), 0);
  };
  expect(await pointsFor("borrow", BORROW, [sent, stated(BORROW)])).toBe(12);
  expect(await pointsFor("borrow", token, [sent])).toBe(0);
  expect(await pointsFor("swap", SWAP, [sent, swapLog(SWAP)])).toBe(0);
  expect(await pointsFor("swap", SWAP, [stated(SWAP)])).toBe(0);
});

// Anyone may repay for a wallet, which names it in a protocol event: only the router's word shows the wallet did it.
test("in a transaction another address sent, a quest needs the router to name the wallet and the call", async () => {
  const selector = (router: string, name: string) => callOf((router === ACTION ? avanaActionRouterAbi : avanaBorrowRouterAbi) as Abi, name).slice(0, 10);
  const stated = (router: string, name: string, wallet = WALLET) => ({
    address: router,
    topics: [FEE_PAID_TOPIC, pad(wallet), `${selector(router, name)}${"0".repeat(56)}`, pad(fixtureHubAsset.underlying)],
    data: `0x${"0".repeat(128)}`,
  });
  const questsFor = async (kind: string, logs: unknown[], indexed = true) => {
    rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: `0x${"9".repeat(40)}`, to: `0x${"8".repeat(40)}`, blockNumber: 10n, blockHash: BLOCK, logs });
    const { t, totals } = await submitted(kind);
if (indexed) await t.run((ctx) => ctx.db.insert("ingestedLogs", { key: "log", chainId: 1, kind: "Repay", blockNumber: "10", blockHash: BLOCK, txHash: HASH, logIndex: 0, address: BORROW, at: 0, args: {}, wallet: WALLET }));
    await t.action(internal.intents.track, { chainId: 1 });
    return (await totals())?.questIds ?? [];
  };
  expect(await questsFor("loop", [stated(BORROW, "loop")])).not.toEqual([]);
  expect(await questsFor("stake", [stated(ACTION, "stake")])).toContain("stake-umbrella");
  // The indexer exports no Umbrella event: the router's own names the wallet.
  expect(await questsFor("stake", [stated(ACTION, "stake")], false)).toContain("stake-umbrella");
  expect(await questsFor("loop", [stated(BORROW, "repay")])).toEqual([]);
  expect(await questsFor("loop", [stated(BORROW, "loop", `0x${"7".repeat(40)}`)])).toEqual([]);
  expect(await questsFor("stake", [])).toEqual([]);
  expect(await questsFor("swap", [swapLog(SWAP)])).toEqual([]);
});

test("a smart wallet's swap, sent by its bundler, is not reported as failed", async () => {
  const moved = { address: fixtureHubAsset.underlying, topics: [toEventSelector("event Transfer(address indexed from, address indexed to, uint256 value)"), pad(WALLET), pad(SWAP)], data: `0x${"0".repeat(64)}` };
  const statusWith = async (logs: unknown[]) => {
    rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: `0x${"9".repeat(40)}`, to: `0x${"8".repeat(40)}`, blockNumber: 10n, blockHash: BLOCK, logs });
    const { t } = await submitted("swap");
    await t.action(internal.intents.track, { chainId: 1 });
    return t.run(async (ctx) => (await ctx.db.query("intents").first())?.status);
  };
  expect(await statusWith([moved, swapLog(SWAP)])).toBe("included");
  expect(await statusWith([swapLog(SWAP)])).toBe("pending");
});

const V3_SWAP_TOPIC = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";

test("a batch the wallet sends to itself earns the quest of what it did, and no other", async () => {
  const stated = (address: string, abi: Abi, name: string, wallet = WALLET) => ({
    address,
    topics: [FEE_PAID_TOPIC, pad(wallet), `${callOf(abi, name).slice(0, 10)}${"0".repeat(56)}`, pad(fixtureHubAsset.underlying)],
    data: `0x${"0".repeat(128)}`,
  });
  const stake = (address = ACTION, wallet = WALLET) => stated(address, avanaActionRouterAbi as Abi, "stake", wallet);
  const loop = stated(BORROW, avanaBorrowRouterAbi as Abi, "loop");
  const questsFor = async (kind: string, logs: unknown[], to = WALLET) => {
    rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: WALLET, to, blockNumber: 10n, blockHash: BLOCK, logs });
    rpc.getTransaction.mockResolvedValue({ to, input: "0x99e1d016" });
    const { t, totals } = await submitted(kind);
    await t.action(internal.intents.track, { chainId: 1 });
    return (await totals())?.questIds ?? [];
  };
  expect(await questsFor("swap", [swapLog(SWAP)])).toContain("first-swap");
  expect(await questsFor("stake", [stake()])).toContain("stake-umbrella");
  expect(await questsFor("loop", [loop])).toContain("first-loop");

  const OTHER = `0x${"7".repeat(40)}`;
  expect(await questsFor("swap", [])).toEqual([]);
  expect(await questsFor("swap", [swapLog(OTHER)])).toEqual([]);
  expect(await questsFor("swap", [swapLog(SWAP, OTHER)])).toEqual([]);
  expect(await questsFor("swap", [{ address: POOL_MANAGER, topics: [V3_SWAP_TOPIC, pad(SWAP), pad(WALLET)], data: "0x" }])).toEqual([]);
  expect(await questsFor("swap", [swapLog(SWAP)], OTHER)).toEqual([]);
  expect(await questsFor("stake", [stake(OTHER)])).toEqual([]);
  expect(await questsFor("stake", [stake(ACTION, OTHER)])).toEqual([]);
  expect(await questsFor("loop", [stake(), swapLog(SWAP)])).toEqual([]);
});

test("a batched swap mined before its quest could be credited earns it when the intent settles", async () => {
  rpc.getBlock.mockResolvedValue({ number: 20n, hash: BLOCK });
  rpc.getTransactionReceipt.mockResolvedValue({ status: "success", from: WALLET, to: WALLET, blockNumber: 10n, blockHash: BLOCK, logs: [swapLog(SWAP)] });
  rpc.getTransaction.mockResolvedValue({ to: WALLET, input: "0x99e1d016" });
  const { t, totals } = await submitted("swap");
  const settle = (finalizedAt: number) => t.run(async (ctx) => {
    const row = (await ctx.db.query("intents").first())!;
    await ctx.db.patch(row._id, { status: "included", blockNumber: "10", blockHash: BLOCK, finalizedAt });
  });
  await settle(Date.now());
  await t.action(internal.intents.track, { chainId: 1 });
  expect(await totals()).toBeNull();
  await settle(Date.now() - 11 * 60_000);
  await t.action(internal.intents.track, { chainId: 1 });
  expect((await totals())?.questIds).toContain("first-swap");
});

// A swap and a stake the wallet batched to itself closed as confirmed before a batch counted: the quest never came.
test("closed intents read again earn the quests they earn today, once, and at the time they were sent", async () => {
  const stakeFee = {
    address: ACTION,
    topics: [FEE_PAID_TOPIC, pad(WALLET), `${callOf(avanaActionRouterAbi as Abi, "stake").slice(0, 10)}${"0".repeat(56)}`, pad(fixtureHubAsset.underlying)],
    data: `0x${"0".repeat(128)}`,
  };
  const SWAP_HASH = `0x${"4".repeat(64)}`;
  const STAKE_HASH = `0x${"5".repeat(64)}`;
  const NOTHING_HASH = `0x${"6".repeat(64)}`;
  const receipts: Record<string, unknown[]> = { [SWAP_HASH]: [swapLog(SWAP)], [STAKE_HASH]: [stakeFee], [NOTHING_HASH]: [] };
  rpc.getTransactionReceipt.mockImplementation(async ({ hash }: { hash: string }) => ({ status: "success", from: WALLET, to: WALLET, blockNumber: 10n, blockHash: BLOCK, logs: receipts[hash] ?? [] }));
  rpc.getTransaction.mockResolvedValue({ to: WALLET, input: "0x99e1d016" });
  const { t, totals } = await submitted("swap");
  const sentAt = Date.UTC(2026, 11, 30, 14, 19);
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("intents").collect()) await ctx.db.delete(row._id);
    const closed = { wallet: WALLET, chainId: 1, status: "confirmed" as const, submittedAt: sentAt, open: false, checkedAt: sentAt, updatedAt: sentAt };
    await ctx.db.insert("intents", { ...closed, txHash: SWAP_HASH, kind: "swap" });
    await ctx.db.insert("intents", { ...closed, txHash: STAKE_HASH, kind: "stake" });
    await ctx.db.insert("intents", { ...closed, txHash: NOTHING_HASH, kind: "loop" });
  });
  expect(await totals()).toBeNull();

  rpcClient.mockClear();
  expect(await t.action(internal.intents.recheckQuests, { chainId: 1 })).toEqual({ credited: 2, done: true });
  // Days-old receipts: read past the free nodes, which keep only recent blocks and answer "not found".
  expect(rpcClient).toHaveBeenCalledWith(1, { history: true });
  expect(await totals()).toMatchObject({ questPoints: 25 + 125 + 200 });
  expect((await totals())?.questIds).toEqual(expect.arrayContaining(["first-swap", "stake-umbrella"]));
  expect((await totals())?.questIds).not.toContain("first-loop");
  const swapAward = await t.run((ctx) => ctx.db.query("rewardEvents").withIndex("by_wallet_key", (q) => q.eq("wallet", WALLET).eq("key", "quest:first-swap")).unique());
  expect(swapAward?.at).toBe(sentAt);

  // A second run reads only the loop again, which still earns nothing.
  rpc.getTransactionReceipt.mockClear();
  expect(await t.action(internal.intents.recheckQuests, { chainId: 1 })).toEqual({ credited: 0, done: true });
  expect(rpc.getTransactionReceipt).toHaveBeenCalledTimes(1);
  expect((await totals())?.questPoints).toBe(25 + 125 + 200);
});
