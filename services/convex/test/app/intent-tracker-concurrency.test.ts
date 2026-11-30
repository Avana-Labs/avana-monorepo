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
      firstLossReserves: [],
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
