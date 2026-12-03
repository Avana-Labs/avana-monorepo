/// <reference types="vite/client" />
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// anvil QA F-052 (2 Dec 2026), Josue's call: the sampler writes the prices it read, and an asset whose oracle read failed
// keeps its last price, marked stale with the failure time, so only that asset reads "Price unavailable".
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { fixtureHubAsset, fixtureSpokeReserves } from "@avana/services-common/fixtures";
import schema from "../../convex/schema";
import { internal } from "../../convex/_generated/api";
import { keptPrice } from "../../convex/ingest/apply";
import { lendSnapshot } from "../../convex/lib/pages";

const modules = import.meta.glob("../../convex/**/*.*s");
const reserve = fixtureSpokeReserves[0]!;
const snapshot = (hubAssets: unknown[], spokeReserves: unknown[]) => ({
  chainId: fixtureHubAsset.chainId,
  blockNumber: fixtureHubAsset.blockNumber,
  timestamp: 0,
  hubs: [],
  hubAssets,
  slices: [],
  spokeReserves,
  markets: [],
});

describe("a failed price read", () => {
  test("keeps the asset's last price, stale since the first failure, and a good read clears it", async () => {
    const t = convexTest(schema, modules);
    const apply = (hubAssets: unknown[], spokeReserves: unknown[]) =>
      t.mutation(internal.ingest.apply.applySnapshot, { snapshot: snapshot(hubAssets, spokeReserves) });
    const rows = () =>
      t.run(async (ctx) => ({
        asset: (await ctx.db.query("hubAssets").collect())[0]!,
        reserve: (await ctx.db.query("spokeReserves").collect()).find((r) => r.reserveId === reserve.reserveId)!,
      }));

    await apply([fixtureHubAsset], [reserve]);
    const good = await rows();
    expect(good.asset.priceStaleSince).toBeUndefined();

    await apply([{ ...fixtureHubAsset, priceUsd8: "0", priceFailed: true }], [{ ...reserve, debtPrice: "0", priceFailed: true }]);
    const failed = await rows();
    expect(failed.asset.priceUsd8).toBe(fixtureHubAsset.priceUsd8);
    expect(failed.asset.priceStaleSince).toEqual(expect.any(Number));
    expect(failed.reserve.debtPrice).toBe(reserve.debtPrice);
    expect(failed.reserve.priceStaleSince).toEqual(expect.any(Number));
    expect("priceFailed" in failed.asset).toBe(false);

    // A second failure keeps the first failure's time.
    await apply([{ ...fixtureHubAsset, priceUsd8: "0", priceFailed: true }], [reserve]);
    expect((await rows()).asset.priceStaleSince).toBe(failed.asset.priceStaleSince);

    await apply([fixtureHubAsset], [reserve]);
    const recovered = await rows();
    expect(recovered.asset.priceStaleSince).toBeUndefined();
    expect(recovered.reserve.priceStaleSince).toBeUndefined();
  });

  test("writes a never-priced asset at 0, stale", () => {
    expect(keptPrice(true, null, "priceUsd8", 5)).toEqual({ priceStaleSince: 5 });
    expect(keptPrice(false, { priceUsd8: "7", priceStaleSince: 1 }, "priceUsd8", 5)).toEqual({});
  });

  test("serves a stale-marked price as unavailable, with its failure time, for that asset only", () => {
    const stale = lendSnapshot({ ...fixtureHubAsset, slug: "usdc", priceStaleSince: 123 } as never, null, "USDC");
    expect(stale).toMatchObject({ assetPriceUsd: 0, priceUpdatedAt: 123, priceUnavailable: true });
    const fresh = lendSnapshot({ ...fixtureHubAsset, slug: "usdc" } as never, null, "USDC");
    expect(fresh.assetPriceUsd).toBeGreaterThan(0);
    expect(fresh).not.toHaveProperty("priceUnavailable");
  });
});
