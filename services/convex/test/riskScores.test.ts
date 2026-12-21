// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The hourly market risk score job (convex/riskScores.ts) over stored rows: what it reads for each market
// (convex/lib/riskInputs.ts) and what it stores.

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { fixtureHubAsset, fixtureMarkets, fixtureSpokeReserves } from "@avana/services-common/fixtures";
import { internal } from "../convex/_generated/api";
import { ammProtocolOf } from "../convex/ingest/apply.ts";
import { RISK_MODEL } from "../convex/lib/riskScore.ts";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.*s");

describe("riskScores.score", () => {
  it("stores one v2 score per market, never a dead zero, and replaces it on the next run", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert("hubAssets", { ...fixtureHubAsset, slug: "lend-usdc", updatedAt: 0 } as never);
      for (const [i, r] of fixtureSpokeReserves.entries()) await ctx.db.insert("spokeReserves", { ...r, slug: `asset-${i}`, updatedAt: 0 } as never);
      for (const [i, m] of fixtureMarkets.entries()) await ctx.db.insert("markets", { ...m, tickLower: m.bandLower, tickUpper: m.bandUpper, ammProtocol: ammProtocolOf("uniswap-v3"), slug: `pool-${i}`, updatedAt: 0 } as never);
    });
    await t.mutation(internal.riskScores.score, {});
    await t.mutation(internal.riskScores.score, {});
    const rows = await t.run((ctx) => ctx.db.query("riskScores").collect());
    expect(rows).toHaveLength(fixtureMarkets.length);
    for (const row of rows) {
      expect(row.model).toBe(RISK_MODEL);
      expect(row.score).toBeGreaterThan(0);
      expect(row.factors.map((f) => f.id)).toContain("pairVolatility");
    }
  });
});
