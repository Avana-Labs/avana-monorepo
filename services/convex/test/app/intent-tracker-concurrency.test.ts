// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";
import schema from "../../convex/schema";
import { internal } from "../../convex/_generated/api";
const rpc = vi.hoisted(() => ({
  getTransactionReceipt: vi.fn(),
  getBlock: vi.fn(),
}));
vi.mock("../../convex/lib/rpc.ts", () => ({ rpcClient: () => rpc }));
const modules = import.meta.glob("../../convex/**/*.*s");

test("a full batch reads its receipts a few at a time, and each block once", async () => {
  const t = convexTest(schema, modules);
  let reading = 0;
  let most = 0;
  rpc.getTransactionReceipt.mockImplementation(async () => {
    most = Math.max(most, ++reading);
    await new Promise((resolve) => setTimeout(resolve, 1));
    reading--;
    throw new Error("no receipt yet");
  });
  rpc.getBlock.mockReset().mockResolvedValue({ number: 5n, hash: "0x" + "a".repeat(64) });
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", { chainId: 1, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: "0x" + "1".repeat(40), release: "local" });
    for (let i = 1; i <= 120; i++)
      await ctx.db.insert("intents", {
        wallet: `0x${i.toString(16).padStart(40, "0")}`, chainId: 1, txHash: `0x${i.toString(16).padStart(64, "0")}`, kind: "approve",
        status: "included", blockNumber: "9", blockHash: "0x" + "a".repeat(64), submittedAt: Date.now(), open: true, checkedAt: 0, updatedAt: 0,
      });
  });
  await t.action(internal.intents.track, { chainId: 1 });
  expect(rpc.getTransactionReceipt).toHaveBeenCalledTimes(120);
  expect(most).toBe(25);
  // The finalized block, and block 9 once for all 120.
  expect(rpc.getBlock).toHaveBeenCalledTimes(2);
  expect(await t.run(async (ctx) => (await ctx.db.query("intents").collect()).filter((i) => i.checkedAt === 0))).toHaveLength(0);
  rpc.getTransactionReceipt.mockReset();
});

test("a delayed receipt cannot hold up another wallet's mined transaction", async () => {
  const t = convexTest(schema, modules);
  const wallet = "0x" + "1".repeat(40);
  const otherWallet = "0x" + "4".repeat(40);
  const hash = "0x" + "2".repeat(64);
  const otherHash = "0x" + "3".repeat(64);
  const receipt = {
    status: "success",
    from: wallet,
    blockNumber: 10n,
    blockHash: hash,
    logs: [],
  };
  let release!: (value: typeof receipt) => void;
  const delayed = new Promise<typeof receipt>((resolve) => {
    release = resolve;
  });
  rpc.getTransactionReceipt.mockImplementation(({ hash: requested }) =>
    requested === hash ? delayed : Promise.resolve({ ...receipt, from: otherWallet }),
  );
  rpc.getBlock.mockResolvedValue({ number: 20n, hash });
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", {
      chainId: 1,
      chainSlug: "ethereum",
      hubs: [],
      lendSpokes: [],
      cdpSpokes: [],
     
      explorerUrl: "",
      nativeUsdFeed: wallet,
      release: "local",
    });
    for (const [txHash, owner] of [[hash, wallet], [otherHash, otherWallet]] as const)
      await ctx.db.insert("intents", {
        wallet: owner,
        chainId: 1,
        txHash,
        kind: "approve",
        status: "pending",
        submittedAt: Date.now(),
        open: true,
        checkedAt: 0,
        updatedAt: Date.now(),
      });
  });
  const run = t.action(internal.intents.track, { chainId: 1 });
  try {
    await vi.waitFor(async () => {
      const row = await t.run((ctx) =>
        ctx.db
          .query("intents")
          .withIndex("by_wallet_tx", (q) =>
            q.eq("wallet", otherWallet).eq("chainId", 1).eq("txHash", otherHash),
          )
          .unique(),
      );
      expect(row?.status).toBe("included");
    }, { timeout: 4_000 });
    const first = await t.run((ctx) =>
      ctx.db
        .query("intents")
        .withIndex("by_wallet_tx", (q) =>
          q.eq("wallet", wallet).eq("chainId", 1).eq("txHash", hash),
        )
        .unique(),
    );
    expect(first?.status).toBe("pending");
  } finally {
    release(receipt);
    await run;
  }
});
