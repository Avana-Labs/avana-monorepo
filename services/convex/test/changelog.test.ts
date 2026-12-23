// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { fixtureHubAsset, fixtureMarkets } from "@avana/services-common/fixtures";
import schema from "../convex/schema";
import { loadWorld } from "../convex/model.ts";
import { readChangelog } from "../convex/details.ts";
import type { QueryCtx } from "../convex/_generated/server";

const TX = `0x${"ab".repeat(32)}`;

/** A Lend page with one parameter change, on a chain whose deployments row names `explorerUrl`. */
function database(explorerUrl: string) {
  const asset = { ...fixtureHubAsset, slug: "lend-usdc", updatedAt: 0 };
  const key = `${asset.chainId}:${asset.hub}:${asset.assetId}`;
  const rows: Record<string, object[]> = {
    hubs: [],
    hubAssets: [asset],
    hubAssetSpokes: [],
    spokeReserves: [],
    markets: [],
    marketReserveDebt: [],
    marketContent: [],
    parameterChanges: [
      { _id: "c1", _creationTime: 1, scope: "lend", chainId: asset.chainId, key, parameter: "Supply cap", previous: "—", current: "1000", at: 1_767_225_600_000, txHash: TX, source: "AaveHub.UpdateAssetConfig" },
    ],
    deployments: [{ chainId: asset.chainId, explorerUrl }],
  };
  const ctx = {
    db: {
      query(table: string) {
        const filters: [string, unknown][] = [];
        const all = async () =>
          (rows[table] ?? []).filter((row) => filters.every(([field, value]) => (row as Record<string, unknown>)[field] === value));
        const query = {
          withIndex(_name: string, select: (q: unknown) => unknown) {
            const builder = {
              eq(field: string, value: unknown) {
                filters.push([field, value]);
                return builder;
              },
            };
            select(builder);
            return query;
          },
          order() {
            return query;
          },
          take: async (n: number) => (await all()).slice(0, n),
          collect: all,
          unique: async () => (await all())[0] ?? null,
        };
        return query;
      },
    },
  } as unknown as QueryCtx;
  return ctx;
}

describe("governance changelog links", () => {
  it("links a change to the chain's explorer", async () => {
    const ctx = database("https://sepolia.etherscan.io");
    const [row] = await readChangelog(ctx, await loadWorld(ctx), "lend", "lend-usdc");
    expect(row?.href).toBe(`https://sepolia.etherscan.io/tx/${TX}`);
  });

  it("gives no link on a local chain whose row holds its RPC URL, never a 404 on the RPC", async () => {
    const ctx = database("http://127.0.0.1:8546");
    const [row] = await readChangelog(ctx, await loadWorld(ctx), "lend", "lend-usdc");
    expect(row?.parameter).toBe("Deposit cap");
    expect(row?.href).toBeUndefined();
  });
});

// Reviewer, 22 Dec: a pool page's Governance Activity showed the collateral-risk change but not the freeze of the
// pool's old band, which the page covers with its other bands.
describe("a pool page's band freezes", () => {
  it("lists the freeze and unfreeze of every band of its pair, by band, and not a config update that left it active", async () => {
    const t = convexTest(schema, import.meta.glob("../convex/**/*.*s"));
    const { tokenPricesUsd8: _prices, ...m } = fixtureMarkets[0]!;
    const full = { ...m, tokens: [...m.tokens], tokenDecimals: [...m.tokenDecimals], borrow: [...m.borrow], slug: "pool-full", tickLower: -887_270, tickUpper: 887_270, ammProtocol: "0x00", updatedAt: 0 };
    const old = { ...full, marketId: "9", kind: "custom-range" as const, slug: "pool-old", reserveId: "9", frozen: true };
    let i = 0;
    const config = (reserveId: string, frozen: boolean, at: number) => {
      i += 1;
      const txHash = `0x${String(i).padStart(64, "0")}`;
      return {
        key: `${full.chainId}:${txHash}:1`, chainId: full.chainId, kind: "AaveSpoke.UpdateReserveConfig", blockNumber: String(i), blockHash: txHash, txHash, logIndex: 1,
        address: full.spoke, at, args: { reserveId, config: { collateralRisk: 1200, paused: false, frozen, borrowable: false } },
      };
    };
    await t.run(async (ctx) => {
      await ctx.db.insert("markets", full);
      await ctx.db.insert("markets", old);
      await ctx.db.insert("ingestedLogs", config("9", false, 1_000));
      await ctx.db.insert("ingestedLogs", config("9", true, 2_000));
      await ctx.db.insert("ingestedLogs", config("9", false, 3_000));
      await ctx.db.insert("ingestedLogs", config(full.reserveId, false, 4_000));
    });
    const rows = await t.run(async (ctx) => readChangelog(ctx, await loadWorld(ctx), "pool", "pool-full"));
    expect(rows.map((r) => [r.parameter, r.previous, r.current, r.source])).toEqual([
      ["Custom range", "frozen", "active", "Reserve configuration update"],
      ["Custom range", "active", "frozen", "Reserve configuration update"],
    ]);
    // One pool: no fee tier on the rows; each row carries its time for the page's ordering.
    expect(rows.every((r) => r.band === undefined)).toBe(true);
    expect(rows.map((r) => r.at)).toEqual([3_000, 2_000]);
  });

  // 23 Dec: USDC/GHO's 0.01% and 0.05% pools each froze their old Custom range; the page showed two identical rows.
  it("names each band row's pool fee tier when the pair has bands in two pools", async () => {
    const t = convexTest(schema, import.meta.glob("../convex/**/*.*s"));
    const { tokenPricesUsd8: _prices, ...m } = fixtureMarkets[0]!;
    const base = { ...m, tokens: [...m.tokens], tokenDecimals: [...m.tokenDecimals], borrow: [...m.borrow], tickLower: -887_270, tickUpper: 887_270, ammProtocol: "0x00", updatedAt: 0 };
    const full = { ...base, slug: "pool-full", name: "univ4-USDC-GHO-100", pool: `0x${"1".repeat(64)}` };
    const low = { ...base, marketId: "8", reserveId: "8", kind: "custom-range" as const, slug: "pool-low", name: "univ4-USDC-GHO-100", pool: full.pool, frozen: true };
    const high = { ...base, marketId: "9", reserveId: "9", kind: "custom-range" as const, slug: "pool-high", name: "univ4-USDC-GHO-500", pool: `0x${"2".repeat(64)}`, frozen: true };
    await t.run(async (ctx) => {
      for (const x of [full, low, high]) await ctx.db.insert("markets", x);
      for (const [reserveId, at] of [["8", 1_000], ["9", 2_000]] as const) {
        const txHash = `0x${reserveId.repeat(64)}`;
        await ctx.db.insert("ingestedLogs", {
          key: `${full.chainId}:${txHash}:1`, chainId: full.chainId, kind: "AaveSpoke.UpdateReserveConfig", blockNumber: "1", blockHash: txHash, txHash, logIndex: 1,
          address: full.spoke, at, args: { reserveId, config: { collateralRisk: 1200, paused: false, frozen: true, borrowable: false } },
        });
      }
    });
    const rows = await t.run(async (ctx) => readChangelog(ctx, await loadWorld(ctx), "pool", "pool-full"));
    expect(rows.map((r) => [r.parameter, r.band, r.current])).toEqual([
      ["Custom range", "0.05%", "frozen"],
      ["Custom range", "0.01%", "frozen"],
    ]);
  });
});
