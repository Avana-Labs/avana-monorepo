// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Oracle details (convex/oracle.ts): an asset's AaveOracle price source with its round and governance, an LP vault
// token's LPOracle with its two token sources, the recorded price history, the manifest's governance executor, and
// the pool balances behind a concentrated pool's TVL (convex/poolBalances.ts).

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { sampleManifest } from "@avana/protocol/manifest/sample";
import { FIXTURE_LEND, FIXTURE_U, FIXTURE_USDC, fixtureHubAsset, fixtureMarkets, fixtureSpokeReserves } from "@avana/services-common/fixtures";
import { api, internal } from "../convex/_generated/api";
import { deploymentOfManifest } from "../convex/deployments.ts";
import { LP_METHOD, firstStaleLeg, olderRound, providerOf } from "../convex/oracle.ts";
import { contractPools, heldTvlUsd, poolAddressOfKey, poolHeldAmounts } from "../convex/poolBalances.ts";
import schema from "../convex/schema";

const ORACLE = "0x00000000000000000000000000000000000000e1";
const FEED = "0x00000000000000000000000000000000000000f1";
const FEED1 = "0x00000000000000000000000000000000000000f2";
const MANAGER = "0x00000000000000000000000000000000000000a9";
const EXECUTOR = "0x00000000000000000000000000000000000000ee";
const USDT = "0xdac17f958d2ee523a2206206994597c13d831ec7";
const governedBy = { spoke: FIXTURE_LEND, accessManager: MANAGER, roleId: "301", holder: EXECUTOR };

describe("sources", () => {
  it("names the provider from the proxy's aggregator or a fixed source's description", () => {
    expect(providerOf(true, "USDC / USD primary")).toBe("Chainlink");
    expect(providerOf(false, "GHO / USD fixed")).toBe("Fixed price");
    expect(providerOf(false, "something else")).toBeNull();
  });

  it("dates an LP price by its older leg, a fixed leg not ageing it", () => {
    expect(olderRound([200, 100])).toBe(100);
    expect(olderRound([null, 150])).toBe(150);
    expect(olderRound([null, undefined])).toBeNull();
  });

  it("copies the manifest's Aave governance executor into the deployment", () => {
    const m = sampleManifest() as unknown as Record<string, any>;
    const settings = { explorerUrl: "https://example.org", nativeUsdFeed: FEED };
    expect(deploymentOfManifest({ ...m, roles: { ...m.roles, aaveGovernanceExecutor: EXECUTOR } }, settings).aaveGovernanceExecutor).toBe(EXECUTOR);
  });
});

describe("oracle queries", () => {
  const asset = { ...fixtureHubAsset, lendReserves: [...fixtureHubAsset.lendReserves], slug: "lend-usdc", updatedAt: 0 };
  const reserve = { ...fixtureSpokeReserves[0]!, slug: "asset-usdc", updatedAt: 0 };
  const { tokenPricesUsd8: _prices, ...fixtureMarket } = fixtureMarkets[0]!;
  const market = { ...fixtureMarket, tokens: [...fixtureMarket.tokens], tokenDecimals: [...fixtureMarket.tokenDecimals], borrow: [...fixtureMarket.borrow], slug: "pool-full", tickLower: -887_270, tickUpper: 887_270, ammProtocol: "0x00", updatedAt: 0 };
  const round = (address: string, answer: string, time: number | null, description: string, provider: string | null) =>
    ({ chainId: 1, address, kind: "feed" as const, answer, decimals: 8, roundUpdatedAt: time, description, provider, blockNumber: "9", updatedAt: 0 });

  async function seeded() {
    const t = convexTest(schema, import.meta.glob("../convex/**/*.*s"));
    await t.run(async (ctx) => {
      await ctx.db.insert("hubAssets", asset);
      await ctx.db.insert("spokeReserves", reserve);
      await ctx.db.insert("markets", market);
      await ctx.db.insert("marketContent", { scope: "token", chainId: 1, key: FIXTURE_USDC, slug: "usdc", name: "USD Coin", symbol: "USDC", description: "", stats: [], history: [], faqs: [], contentHash: "0x", operationId: "0x", loadedAt: 0 });
      await ctx.db.insert("oracleSources", { chainId: 1, spoke: FIXTURE_LEND, reserveId: "0", aaveOracle: ORACLE, source: FEED, governedBy, blockNumber: "9", updatedAt: 0 });
      await ctx.db.insert("oracleRounds", round(FEED, "100010000", 1_700_000_000, "USDC / USD primary", "Chainlink"));
      await ctx.db.insert("oracleRounds", round(FEED1, "99990000", 1_699_999_000, "USDT / USD primary", "Chainlink"));
      await ctx.db.insert("oracleRounds", {
        ...round(market.lpOracle, "200000000", 1_699_999_000, "Avana USDC/USDT", "Avana LP oracle"),
        kind: "lp",
        aaveOracle: ORACLE,
        legs: [{ token: FIXTURE_USDC, reserveId: "0", source: FEED }, { token: USDT, reserveId: "1", source: FEED1 }],
        governedBy,
      });
      for (const [start, price] of [[3_600, "100000000"], [7_200, "100100000"], [10_800, "0"]] as const) {
        await ctx.db.insert("series", { chainId: 1, scopeKind: "hubAsset", scopeKey: `1:${asset.hub}:${asset.assetId}`, resolution: "hour", bucketStart: start, source: "live", blockNumber: "1", values: { priceUsd8: price } });
      }
      await ctx.db.insert("series", { chainId: 1, scopeKind: "market", scopeKey: `1:${market.integrationId}:${market.marketId}`, resolution: "day", bucketStart: 86_400, source: "live", blockNumber: "1", values: { acceptedPrice: "199000000" } });
    });
    return t;
  }

  // Sepolia's ETH/USD is a 1 h feed: the manifest's heartbeat, not a day, decides when its price is stale.
  it("serves each source's heartbeat from the release manifest, and an LP's shortest leg", async () => {
    const t = await seeded();
    await t.mutation(internal.deployments.setDeployment, {
      chainId: 1,
      hubs: [{ address: FIXTURE_LEND, label: "Stable LP Hub", tier: 1 }],
      lendSpokes: [FIXTURE_LEND],
      cdpSpokes: [],
      explorerUrl: "https://etherscan.io",
      nativeUsdFeed: FEED,
      release: "v1.0.0",
      feeds: [
        { feed: FEED.toLowerCase(), heartbeatSeconds: 3_600 },
        { feed: FEED1.toLowerCase(), heartbeatSeconds: 86_400 },
      ],
    });
    expect(await t.query(api.oracle.config, { chainId: 1, scope: "lend", slug: "lend-usdc" })).toMatchObject({
      heartbeatSeconds: 3_600,
    });
    const lp = await t.query(api.oracle.config, { chainId: 1, scope: "loop", slug: market.slug ?? "" });
    if (lp && lp.kind === "lp") {
      expect(lp.heartbeatSeconds).toBe(3_600);
      expect(lp.tokens.map((x) => x.heartbeatSeconds)).toEqual([3_600, 86_400]);
    }
  });

  // Fable round 3 (22 Dec 2026): USDC/WETH said "Stale price · 22h ago" though both feeds were inside their heartbeats.
  it("times an LP's price by the leg that goes stale first, against that leg's own heartbeat", () => {
    const now = 1_800_000_000_000;
    const usdc = { updatedAt: now - 22 * 3_600_000, heartbeatSeconds: 86_400 }; // daily feed, 22 h old: fresh
    const weth = { updatedAt: now - 10 * 60_000, heartbeatSeconds: 3_600 }; // hourly feed, 10 min old: fresh
    // USDC goes stale in 2 h, WETH in 50 min: WETH's time and hour are the ones shown.
    expect(firstStaleLeg([usdc, weth])).toEqual(weth);
    // A WETH read 2 h old is past its hour, whatever USDC's age.
    const late = { updatedAt: now - 2 * 3_600_000, heartbeatSeconds: 3_600 };
    expect(firstStaleLeg([usdc, late])).toEqual(late);
    expect(firstStaleLeg([{ updatedAt: null, heartbeatSeconds: 60 }, { updatedAt: now, heartbeatSeconds: null }])).toBeNull();
  });

  it("describes an asset's price source on its Spoke's AaveOracle", async () => {
    const t = await seeded();
    expect(await t.query(api.oracle.config, { chainId: 1, scope: "lend", slug: "lend-usdc" })).toEqual({
      kind: "asset",
      aaveOracle: ORACLE,
      priceSource: FEED,
      provider: "Chainlink",
      description: "USDC / USD primary",
      priceUsd: 1.0001,
      updatedAt: 1_700_000_000_000,
      // No deployment lists this feed: the app falls back to its default heartbeat.
      heartbeatSeconds: null,
      governedBy,
    });
    // The debt reserve's source has not been read yet.
    expect(await t.query(api.oracle.config, { chainId: 1, scope: "borrowAsset", slug: "asset-usdc" })).toBeNull();
    expect(await t.query(api.oracle.config, { chainId: 1, scope: "lend", slug: "nope" })).toBeNull();
  });

  it("describes an LP vault token's LPOracle and its two token sources", async () => {
    const t = await seeded();
    const c = await t.query(api.oracle.config, { chainId: 1, scope: "loop", slug: "pool-full" });
    expect(c).toMatchObject({ kind: "lp", lpOracle: market.lpOracle, priceUsd: 2, aaveOracle: ORACLE, method: LP_METHOD, updatedAt: 1_699_999_000_000, governedBy });
    expect(c!.kind === "lp" && c!.tokens.map((x) => [x.symbol, x.priceSource, x.provider, x.priceUsd])).toEqual([
      ["USDC", FEED, "Chainlink", 1.0001],
      [null, FEED1, "Chainlink", 0.9999],
    ]);
  });

  it("returns the recorded oracle price over the range, oldest first", async () => {
    const t = await seeded();
    expect(await t.query(api.oracle.history, { chainId: 1, scope: "lend", slug: "lend-usdc", range: "24h" })).toEqual([
      { t: 3_600, priceUsd: 1 },
      { t: 7_200, priceUsd: 1.001 },
    ]);
    expect(await t.query(api.oracle.history, { chainId: 1, scope: "borrowAsset", slug: "asset-usdc", range: "24h" })).toHaveLength(2);
    expect(await t.query(api.oracle.history, { chainId: 1, scope: "borrowPool", slug: "pool-full", range: "30d" })).toEqual([{ t: 86_400, priceUsd: 1.99 }]);
  });
});

describe("pool balances", () => {
  const dep = (kind: string) =>
    ({
      chainId: 1,
      integrations: [{ integrationId: 1, kind, lpVault: "0x1", riskModule: "0x2", liquidationModule: "0x3", aaveAdapter: "0x4", flashloanRepay: "0x5" }],
      markets: [{ ...fixtureMarkets[0]!, tokens: [FIXTURE_USDC, USDT] }, { ...fixtureMarkets[1]!, tokens: [FIXTURE_USDC, USDT] }],
    }) as never;

  it("lists each v3 or Slipstream pool once by address, and no v4 pool", () => {
    expect(poolAddressOfKey("0x000000000000000000000000AbCdEf0000000000000000000000000000000001")).toBe("0xabcdef0000000000000000000000000000000001");
    expect(contractPools(dep("uniswap-v3"))).toEqual([{ pool: "0x000000000000000000000000000000000000000a", tokens: [FIXTURE_USDC, USDT] }]);
    expect(contractPools(dep("uniswap-v4"))).toEqual([]);
  });

  it("reads a v3 pool's balances and a v4 pool's indexed amounts, and values them", async () => {
    const t = convexTest(schema, import.meta.glob("../convex/**/*.*s"));
    const integration = (kind: string) => ({ integrationId: 1, kind, lpVault: "0x1", riskModule: "0x2", liquidationModule: "0x3", aaveAdapter: "0x4", flashloanRepay: "0x5" });
    const row = { chainSlug: "x", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: FEED, release: "r" };
    const v4Pool = `0x${"ab".repeat(32)}`;
    const amounts = await t.run(async (ctx) => {
      await ctx.db.insert("deployments", { chainId: 1, ...row, integrations: [integration("uniswap-v3")] });
      await ctx.db.insert("deployments", { chainId: 2, ...row, integrations: [integration("uniswap-v4")] });
      await ctx.db.insert("poolBalances", { chainId: 1, pool: "0x000000000000000000000000000000000000000a", balance0: "5000000", balance1: "3000000", blockNumber: "1", updatedAt: 0 });
      const point = (bucketStart: number, values: Record<string, string>) => ({ chainId: 2, scopeKind: "pool", scopeKey: `2:${v4Pool}`, resolution: "hour" as const, bucketStart, source: "live" as const, blockNumber: "1", values });
      await ctx.db.insert("series", point(3_600, { tvl0: "7", tvl1: "9" }));
      await ctx.db.insert("series", point(7_200, { swaps: "1" }));
      return [
        await poolHeldAmounts(ctx, { chainId: 1, integrationId: 1, pool: fixtureMarkets[0]!.pool }),
        await poolHeldAmounts(ctx, { chainId: 2, integrationId: 1, pool: v4Pool }),
      ];
    });
    expect(amounts).toEqual([["5000000", "3000000"], ["7", "9"]]);
    expect(heldTvlUsd(amounts[0]!, { decimals: [6, 6], priceUsd: [1, 2] })).toBe(11);
    expect(heldTvlUsd(null, { decimals: [6, 6], priceUsd: [1, 2] })).toBeNull();
  });
});
