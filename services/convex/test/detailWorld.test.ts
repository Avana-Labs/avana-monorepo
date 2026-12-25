import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fixtureHubAsset,
  fixtureMarkets,
  fixtureSlices,
  fixtureSpokeReserves,
  fixtureMarketDebt,
} from "@avana/services-common/fixtures";
import { loadWorld, loadWorldOf } from "../convex/model.ts";
import { loadDetailWorld } from "../convex/detailWorld.ts";
import {
  readAllocationForAsset,
  readPoolBorrowables,
  readRisk,
  readRiskParameters,
} from "../convex/details.ts";
import type { QueryCtx } from "../convex/_generated/server";

function database() {
  const markets = fixtureMarkets.map((m, i) => ({
    ...m,
    slug: `pool-${i}`,
    updatedAt: 0,
  }));
  const reserves = fixtureSpokeReserves.map((r, i) => ({
    ...r,
    slug: `asset-${i}`,
    updatedAt: 0,
  }));
  const rows: Record<string, object[]> = {
    hubs: [],
    hubAssets: [{ ...fixtureHubAsset, slug: "lend-usdc", updatedAt: 0 }],
    hubAssetSpokes: [...fixtureSlices],
    spokeReserves: reserves,
    markets: [...markets, { ...markets[0], chainId: 99999, slug: "unrelated" }],
    marketReserveDebt: [...fixtureMarketDebt],
    marketContent: [],
    marketVisuals: [],
    chainGas: [],
  };
  const reads: { table: string; indexed: boolean; count: number }[] = [];
  const ctx = {
    db: {
      query(table: string) {
        const filters: [string, unknown][] = [];
        let indexed = false;
        const query = {
          withIndex(_name: string, select: (q: unknown) => unknown) {
            indexed = true;
            const builder = {
              eq(field: string, value: unknown) {
                filters.push([field, value]);
                return builder;
              },
            };
            select(builder);
            return query;
          },
          async collect() {
            const result = rows[table]!.filter((row) =>
              filters.every(
                ([field, value]) =>
                  (row as Record<string, unknown>)[field] === value,
              ),
            );
            reads.push({ table, indexed, count: result.length });
            return result;
          },
          async unique() {
            return (await query.collect())[0] ?? null;
          },
          async first() {
            return (await query.collect())[0] ?? null;
          },
        };
        return query;
      },
    },
  } as unknown as QueryCtx;
  return { ctx, reads, markets, reserves };
}

describe("market-scoped detail reads", () => {
  beforeEach(() => vi.spyOn(Date, "now").mockReturnValue(1_767_225_600_000));
  afterEach(() => vi.restoreAllMocks());

  it("preserves shared Hub credit, risk and allocations while using indexed reads", async () => {
    const { ctx, reads, markets, reserves } = database();
    const full = await loadWorld(ctx);
    reads.length = 0;
    for (const market of markets) {
      const scoped = await loadDetailWorld(ctx, "pool", market.slug);
      expect(readPoolBorrowables(scoped, market.slug)).toEqual(
        readPoolBorrowables(full, market.slug),
      );
      expect(readRiskParameters(scoped, "pool", market.slug)).toEqual(
        readRiskParameters(full, "pool", market.slug),
      );
      expect(
        scoped.markets.every(
          (m) => m.chainId === market.chainId && m.spoke === market.spoke,
        ),
      ).toBe(true);
    }
    for (const reserve of reserves) {
      const scoped = await loadDetailWorld(ctx, "asset", reserve.slug);
      expect(readRisk(scoped, "asset", reserve.slug)).toEqual(
        readRisk(full, "asset", reserve.slug),
      );
      expect(readAllocationForAsset(scoped, reserve.slug)).toEqual(
        readAllocationForAsset(full, reserve.slug),
      );
    }
    const lend = await loadDetailWorld(ctx, "lend", "lend-usdc");
    expect(readRiskParameters(lend, "lend", "lend-usdc")).toEqual(
      readRiskParameters(full, "lend", "lend-usdc"),
    );
    expect(reads.every((read) => read.indexed)).toBe(true);
  });
  it("stops after the indexed lookup for a missing listing", async () => {
    const { ctx, reads } = database();
    expect((await loadDetailWorld(ctx, "pool", "missing")).markets).toEqual([]);
    expect(reads).toEqual([{ table: "markets", indexed: true, count: 0 }]);
  });
});

describe("a query that names something nothing has", () => {
  it("reads one row of each page table, never a whole one", async () => {
    const { ctx, reads } = database();
    const world = await loadWorldOf(ctx, { slugs: ["made-up"] });
    expect(world.markets).toEqual([]);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((read) => read.indexed)).toBe(true);
  });

  it("opens the whole world for a page that exists", async () => {
    const { ctx } = database();
    for (const slug of ["pool-0", "asset-0", "lend-usdc"]) expect((await loadWorldOf(ctx, { slugs: ["made-up", slug] })).markets.length).toBeGreaterThan(1);
  });
});
