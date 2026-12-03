import { describe, expect, it } from "vitest";
import { fixtureHubAsset } from "@avana/services-common/fixtures";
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
    expect(row?.parameter).toBe("Supply cap");
    expect(row?.href).toBeUndefined();
  });
});
