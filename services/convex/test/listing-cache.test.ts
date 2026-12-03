// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";
const modules = import.meta.glob("../convex/**/*.*s");
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("invalidates once for a finalized listing batch and never again for its replay", async () => {
  vi.useFakeTimers();
  vi.stubEnv("MARKET_HISTORY_WEBAPP_ORIGIN", "http://localhost:3310");
  vi.stubEnv("MARKET_HISTORY_REVALIDATION_SECRET", "local-callback-test");
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);
  const t = convexTest(schema, modules);
  const address = "0x" + "1".repeat(40);
  const hash = "0x" + "2".repeat(64);
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", {
      chainId: 31337,
      chainSlug: "local",
      hubs: [],
      lendSpokes: [],
      cdpSpokes: [],
      firstLossReserves: [],
      explorerUrl: "",
      nativeUsdFeed: address,
      release: "local",
    });
  });
  const page = {
    schemaVersion: 1,
    pageHash: hash,
    after: null,
    fromBlock: "1",
    toBlock: "1",
    toBlockHash: hash,
    blocks: [{ number: "1", hash, timestamp: "1796000000" }],
    records: ["RiskModule.MarketListed", "RiskModule.PoolListed"].map(
      (kind, logIndex) => ({
        key: `31337:${hash}:${logIndex}`,
        kind,
        blockNumber: "1",
        blockHash: hash,
        txHash: hash,
        logIndex,
        address,
        args: {},
      }),
    ),
  };
  expect(
    await t.mutation(internal.ingest.apply.applyPage, { chainId: 31337, page }),
  ).toEqual({ applied: true });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    new URL("http://localhost:3310/api/internal/revalidate-market-history"),
    expect.objectContaining({
      method: "POST",
      headers: { Authorization: "Bearer local-callback-test" },
    }),
  );
  expect(
    await t.mutation(internal.ingest.apply.applyPage, { chainId: 31337, page }),
  ).toEqual({ applied: false });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
});
