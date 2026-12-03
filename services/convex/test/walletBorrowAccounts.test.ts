// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What the app needs to read a wallet's Borrow accounts from the chain: each account's pool slug and its Spoke's debt
// reserves with their asset slug, decimals and USD price.

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { fixtureHubAsset, fixtureMarkets, fixtureSpokeReserves } from "@avana/services-common/fixtures";
import { hubAssetKey } from "../convex/lib/pages.ts";
import type { World } from "../convex/model.ts";
import { borrowAccountRefs } from "../convex/wallet/positions.ts";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";

const asset = { ...fixtureHubAsset, slug: "ethereum-usdc", updatedAt: 0 };
const market = { ...fixtureMarkets[0]!, slug: "ethereum-usdc-usdt", updatedAt: 0 };
const reserves = fixtureSpokeReserves.map((r) => ({ ...r, slug: `asset-${r.reserveId}`, updatedAt: 0 }));
const world = {
  markets: [market],
  reserves,
  hubAssets: [asset],
  assetsByKey: new Map([[hubAssetKey(asset), asset]]),
  hubsByKey: new Map(),
  content: [],
} as unknown as World;
const account = { chainId: market.chainId, integrationId: market.integrationId, marketId: market.marketId, spoke: market.spoke, proxy: "0x00000000000000000000000000000000000000b1" };

describe("indexed borrow principal", () => {
  it("reconciles a partial repayment and retains the first open time", async () => {
    const t = convexTest(schema, import.meta.glob("../convex/**/*.*s"));
    const wallet = "0x00000000000000000000000000000000000000a1";
    const txHash = `0x${"11".repeat(32)}`;
    await t.run(async (ctx) => {
      const log = { chainId: account.chainId, blockNumber: "5", blockHash: txHash, txHash, address: account.spoke, wallet };
      const args = { reserveId: "1", user: account.proxy };
      await ctx.db.insert("ingestedLogs", { ...log, key: "borrow", kind: "AaveSpoke.Borrow", logIndex: 1, at: 1000, args: { ...args, drawnAmount: "1000", drawnShares: "100" } });
      await ctx.db.insert("ingestedLogs", { ...log, key: "repay", kind: "AaveSpoke.Repay", logIndex: 2, at: 2000, args: { ...args, drawnShares: "25" } });
    });
    await expect(t.query(api.wallet.positions.borrowPrincipal, { wallet })).resolves.toEqual([]);
    await expect(t.withIdentity({ subject: wallet }).query(api.wallet.positions.borrowPrincipal, { wallet })).resolves.toEqual([
      { key: `${account.chainId}:${account.spoke.toLowerCase()}:${account.proxy}:1`, shares: "75", principal: "750", openedAt: 1000 },
    ]);
  });
});

describe("wallet borrow accounts", () => {
  it("names each account's pool and its Spoke's debt reserves", () => {
    const refs = borrowAccountRefs(world, [account]);
    expect(refs.accounts).toEqual([{ ...account, poolSlug: market.slug }]);
    const own = reserves.filter((r) => r.chainId === market.chainId && r.spoke === market.spoke);
    expect(refs.debtReserves.map((r) => r.assetSlug)).toEqual(own.map((r) => r.slug));
    const priced = refs.debtReserves.find((r) => r.asset === asset.underlying);
    if (priced) expect(priced.priceUsd8).toBe(asset.priceUsd8);
  });

  it("names every listed market and its Spoke's reserves without an account, for a first pledge", () => {
    const refs = borrowAccountRefs(world, []);
    expect(refs.accounts).toEqual([]);
    expect(refs.markets).toEqual([
      {
        chainId: market.chainId,
        integrationId: market.integrationId,
        marketId: market.marketId,
        collateralReserveId: market.reserveId,
        vaultDecimals: market.vaultDecimals,
        spoke: market.spoke,
        poolSlug: market.slug,
        tokens: market.tokens,
        tokenSymbols: ["0xa0b8…", "0xdac1…"],
        tokenDecimals: market.tokenDecimals,
      },
    ]);
    for (const p of refs.tokenPrices) expect(market.tokens).toContain(p.token);
    const own = reserves.filter((r) => r.chainId === market.chainId && r.spoke === market.spoke);
    expect(refs.debtReserves).toHaveLength(own.length);
  });

  it("keeps an account whose market is not listed yet, without a pool slug", () => {
    const refs = borrowAccountRefs(world, [{ ...account, marketId: "999" }]);
    expect(refs.accounts[0]!.poolSlug).toBeNull();
  });

  it("does not give an account another integration's market of the same ID", () => {
    const refs = borrowAccountRefs(world, [{ ...account, integrationId: market.integrationId + 1 }]);
    expect(refs.accounts[0]!.poolSlug).toBeNull();
  });
});
