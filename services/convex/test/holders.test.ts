// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The Spoke share ledger (convex/lib/holders.ts) and the top-holder lists (convex/holders.ts): share movements per
// Spoke log, the fold with deficit resets, the ranking, each scope's valuation, a log applied once, and the rewind.

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { FIXTURE_LEND, FIXTURE_U, fixtureHubAsset, fixtureMarkets, fixtureSpokeReserves } from "@avana/services-common/fixtures";
import { api } from "../convex/_generated/api";
import { foldShares, rankHolders, recordShareLog, rewindShareRows, shareMovesOf, tokenUnits } from "../convex/lib/holders.ts";
import schema from "../convex/schema";

const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000a2";
const PROXY = "0x00000000000000000000000000000000000000b1";
const WALLET = "0x00000000000000000000000000000000000000c1";
const LIQUIDATOR = "0x00000000000000000000000000000000000000d1";

describe("share movements", () => {
  it("reads supplied and drawn shares from each Spoke log", () => {
    const at = (kind: string, args: Record<string, unknown>) => shareMovesOf({ kind, address: FIXTURE_U.toUpperCase(), args });
    expect(at("AaveSpoke.Supply", { reserveId: "3", user: A, suppliedShares: "100" })).toEqual([{ spoke: FIXTURE_U, reserveId: "3", user: A, side: "supply", delta: 100n }]);
    expect(at("AaveSpoke.Withdraw", { reserveId: "3", user: A, withdrawnShares: "40" })[0]!.delta).toBe(-40n);
    expect(at("AaveSpoke.Borrow", { reserveId: "1", user: A, drawnShares: "7" })[0]).toMatchObject({ side: "debt", delta: 7n });
    expect(at("AaveSpoke.Repay", { reserveId: "1", user: A, drawnShares: "2" })[0]).toMatchObject({ side: "debt", delta: -2n });
    expect(at("AaveSpoke.ReportDeficit", { reserveId: "1", user: A, drawnShares: "5" })).toEqual([{ spoke: FIXTURE_U, reserveId: "1", user: A, side: "debt", delta: 0n, reset: true }]);
    expect(at("AaveSpoke.UpdateUserRiskPremium", { user: A })).toEqual([]);
  });

  it("splits a liquidation into debt, collateral and the liquidator's received shares", () => {
    const moves = shareMovesOf({
      kind: "AaveSpoke.LiquidationCall",
      address: FIXTURE_U,
      args: { collateralReserveId: "11", debtReserveId: "1", user: A, liquidator: LIQUIDATOR, receiveShares: true, drawnSharesLiquidated: "30", collateralSharesLiquidated: "50", collateralSharesToLiquidator: "45" },
    });
    expect(moves.map((m) => [m.reserveId, m.user, m.side, m.delta])).toEqual([
      ["1", A, "debt", -30n],
      ["11", A, "supply", -50n],
      ["11", LIQUIDATOR, "supply", 45n],
    ]);
  });

  it("folds in log order, a deficit report resetting the drawn shares", () => {
    expect(foldShares([{ delta: "10" }, { delta: "-3" }, { delta: "0", reset: true }, { delta: "4" }])).toBe(4n);
  });
});

describe("ranking", () => {
  it("groups by holder, drops empty holders and pages by amount with each share of the total", () => {
    const top = rankHolders(
      [
        { holder: A, amount: 3_000_000n, lastActivityAt: 10 },
        { holder: B, amount: 1_000_000n, lastActivityAt: 30 },
        { holder: A, amount: 1_000_000n, lastActivityAt: 20 },
        { holder: WALLET, amount: 0n, lastActivityAt: 40 },
      ],
      { decimals: 6, priceUsd8: "200000000", limit: 1, offset: 1, leverage: false },
    );
    expect(top.total).toBe(2);
    expect(top.totalAmount).toBe("5");
    expect(top.totalUsd).toBe(10);
    expect(top.rows).toEqual([{ address: B, sharePct: 20, amount: "1", amountUsd: 2, lastActivityAt: 30, leverage: null, debtUsd: null }]);
  });

  it("gives leverage as collateral over equity", () => {
    const [row] = rankHolders([{ holder: A, amount: 10n ** 18n, lastActivityAt: 1, debtUsd: 1_500 }], { decimals: 18, priceUsd8: "200000000000", limit: 10, offset: 0, leverage: true }).rows;
    expect(row!.amountUsd).toBe(2_000);
    expect(row!.leverage).toBe(4);
    expect(row!.debtUsd).toBe(1_500);
  });

  it("prints whole tokens without trailing zeros", () => {
    expect(tokenUnits(1_234_500n, 6)).toBe("1.2345");
    expect(tokenUnits(-5n, 2)).toBe("-0.05");
    expect(tokenUnits(7n, 0)).toBe("7");
  });
});

describe("holders.top", () => {
  const { tokenPricesUsd8: _prices, ...fixtureMarket } = fixtureMarkets[0]!;
  const market = { ...fixtureMarket, tokens: [...fixtureMarket.tokens], tokenDecimals: [...fixtureMarket.tokenDecimals], borrow: [...fixtureMarket.borrow], slug: "pool-full", tickLower: -887_270, tickUpper: 887_270, ammProtocol: "0x00", updatedAt: 0 };
  const reserve = { ...fixtureSpokeReserves[0]!, slug: "asset-usdc", updatedAt: 0 };
  // Added assets are twice the added shares: each supplied share is worth two assets.
  const asset = { ...fixtureHubAsset, lendReserves: [...fixtureHubAsset.lendReserves], added: "20000000000000", addedShares: "10000000000000", slug: "lend-usdc", updatedAt: 0 };
  let log = 0;
  const record = (kind: string, address: string, args: Record<string, unknown>, block: number, at: number) => ({
    chainId: 1,
    r: { kind, address, args, blockNumber: String(block), logIndex: log++, txHash: `0x${String(block).padStart(64, "0")}` },
    at,
  });

  async function seeded() {
    log = 0;
    const t = convexTest(schema, import.meta.glob("../convex/**/*.*s"));
    await t.run(async (ctx) => {
      await ctx.db.insert("hubAssets", asset);
      await ctx.db.insert("spokeReserves", reserve);
      await ctx.db.insert("markets", market);
      await ctx.db.insert("accounts", { chainId: 1, spoke: FIXTURE_U, proxy: PROXY, wallet: WALLET, integrationId: 1, marketId: "1", blockNumber: "1" });
      for (const x of [
        record("AaveSpoke.Supply", FIXTURE_LEND, { reserveId: "0", user: A, suppliedShares: "3000000" }, 10, 1_000),
        record("AaveSpoke.Supply", FIXTURE_LEND, { reserveId: "0", user: B, suppliedShares: "1000000" }, 11, 2_000),
        record("AaveSpoke.Withdraw", FIXTURE_LEND, { reserveId: "0", user: A, withdrawnShares: "1000000" }, 12, 3_000),
        // The account pledges half the market's supplied units and borrows 500 USDC.
        record("AaveSpoke.Supply", FIXTURE_U, { reserveId: market.reserveId, user: PROXY, suppliedShares: "5" }, 13, 4_000),
        record("AaveSpoke.Supply", FIXTURE_U, { reserveId: market.reserveId, user: LIQUIDATOR, suppliedShares: "5" }, 13, 4_000),
        record("AaveSpoke.Borrow", FIXTURE_U, { reserveId: "1", user: PROXY, drawnShares: "500000000" }, 14, 5_000),
      ]) await recordShareLog(ctx, x.chainId, x.r, x.at);
    });
    return t;
  }

  it("ranks Lend suppliers by supplied assets", async () => {
    const t = await seeded();
    const top = await t.query(api.holders.top, { chainId: 1, scope: "lend", slug: "lend-usdc" });
    expect(top!.total).toBe(2);
    expect(top!.rows.map((r) => [r.address, r.amount, r.amountUsd, r.sharePct, r.lastActivityAt])).toEqual([
      [A, "4", 4, 66.6666, 3_000],
      [B, "2", 2, 33.3333, 2_000],
    ]);
  });

  it("ranks borrowers by drawn debt, an account shown by its wallet", async () => {
    const t = await seeded();
    const top = await t.query(api.holders.top, { chainId: 1, scope: "borrowAsset", slug: "asset-usdc" });
    expect(top!.rows.map((r) => [r.address, r.amount, r.sharePct, r.lastActivityAt])).toEqual([[WALLET, "500", 100, 5_000]]);
  });

  // Prod, 23 Dec: a relisted band's proxy 0xcf3d…f548 has no stored account (its AccountCreated was imported before its
  // market); Top Borrowers showed the proxy while Activity showed the wallet 0x5a35…d951 from the same transaction.
  it("shows a proxy with no stored account by the wallet its transaction's adapter events name, as Activity does", async () => {
    const t = await seeded();
    const ORPHAN = "0x00000000000000000000000000000000000000b2";
    const OWNER = "0x00000000000000000000000000000000000000c2";
    const tx = `0x${"77".repeat(32)}`;
    await t.run(async (ctx) => {
      await recordShareLog(ctx, 1, { kind: "AaveSpoke.Borrow", address: FIXTURE_U, args: { reserveId: "1", user: ORPHAN, drawnShares: "900000000" }, blockNumber: "20", logIndex: 3, txHash: tx }, 6_000);
      const base = { chainId: 1, blockNumber: "20", blockHash: tx, txHash: tx, at: 6_000 };
      await ctx.db.insert("ingestedLogs", { ...base, key: `1:${tx}:1`, kind: "AaveAdapter.AccountCreated", logIndex: 1, address: A, wallet: OWNER, args: { account: ORPHAN, wallet: OWNER, marketId: "9" } });
      await ctx.db.insert("ingestedLogs", { ...base, key: `1:${tx}:3`, kind: "AaveSpoke.Borrow", logIndex: 3, address: FIXTURE_U, args: { reserveId: "1", user: ORPHAN } });
    });
    const top = await t.query(api.holders.top, { chainId: 1, scope: "borrowAsset", slug: "asset-usdc" });
    expect(top!.rows.map((r) => r.address)).toEqual([OWNER, WALLET]);
  });

  it("ranks pledged collateral, and a Loop position with its debt and leverage", async () => {
    const t = await seeded();
    const pool = await t.query(api.holders.top, { chainId: 1, scope: "borrowPool", slug: "pool-full" });
    expect(pool!.rows.map((r) => [r.address, r.amount, r.amountUsd, r.sharePct, r.leverage, r.debtUsd])).toEqual([
      [WALLET, "1000000.00", 1_000_000, 50, null, null],
      [LIQUIDATOR, "1000000.00", 1_000_000, 50, null, null],
    ]);
    const loop = await t.query(api.holders.top, { chainId: 1, scope: "loop", slug: "pool-full", limit: 1 });
    const debtUsd = 500 * (Number(BigInt(reserve.debtPrice)) / 1e8);
    expect(loop!.rows).toEqual([{ address: WALLET, sharePct: 50, amount: "1000000.00", amountUsd: 1_000_000, lastActivityAt: 5_000, leverage: 1_000_000 / (1_000_000 - debtUsd), debtUsd }]);
  });

  it("ranks a Loop page over every band market of its pool, grouped by wallet in USD", async () => {
    const t = await seeded();
    // The pool's Custom range band: another vault token on the same Spoke, at another price.
    const band = { ...market, marketId: "2", kind: "custom-range" as const, slug: "pool-custom", reserveId: "9", vaultToken: B, suppliedUnits: "3000000", acceptedPrice: "100000000" };
    await t.run(async (ctx) => {
      await ctx.db.insert("markets", band);
      await ctx.db.insert("accounts", { chainId: 1, spoke: FIXTURE_U, proxy: A, wallet: WALLET, integrationId: 1, marketId: "2", blockNumber: "1" });
      await recordShareLog(ctx, 1, { kind: "AaveSpoke.Supply", address: FIXTURE_U, args: { reserveId: "9", user: A, suppliedShares: "7" }, blockNumber: "20", logIndex: 99, txHash: `0x${"20".padStart(64, "0")}` }, 6_000);
    });
    const loop = await t.query(api.holders.top, { chainId: 1, scope: "loop", slug: "pool-full" });
    const bandUsd = (Number(band.suppliedUnits) / 10 ** band.vaultDecimals) * 1;
    expect(loop!.total).toBe(2);
    expect(loop!.rows[0]).toMatchObject({ address: WALLET, amountUsd: 1_000_000 + bandUsd, lastActivityAt: 6_000 });
    expect(loop!.totalUsd).toBe(2_000_000 + bandUsd);
    expect(loop!.rows.map((r) => r.address)).toEqual([WALLET, LIQUIDATOR]);
  });

  // Reviewer, 22 Dec: a Borrow pool page listed only its slug's own band (3 holders, 11% of Total Pledged), while its
  // Total Pledged sums every band of the pair's pools on the Spoke, frozen old bands included.
  it("ranks a Borrow pool page over every band of its pair's pools, frozen bands included, so shares sum to its total", async () => {
    const t = await seeded();
    // Another pool of the same pair (its frozen Custom range band) and another pair's market on the same Spoke.
    const other = { ...market, marketId: "3", kind: "custom-range" as const, slug: "pool-other-fee", pool: `0x${"77".repeat(32)}`, reserveId: "9", vaultToken: B, suppliedUnits: "3000000", acceptedPrice: "100000000", frozen: true };
    const stranger = { ...market, marketId: "4", slug: "pool-stranger", pool: `0x${"88".repeat(32)}`, tokens: [A, B], reserveId: "10", vaultToken: A, suppliedUnits: "4000000", acceptedPrice: "100000000" };
    await t.run(async (ctx) => {
      await ctx.db.insert("markets", other);
      await ctx.db.insert("markets", stranger);
      await recordShareLog(ctx, 1, { kind: "AaveSpoke.Supply", address: FIXTURE_U, args: { reserveId: "9", user: A, suppliedShares: "7" }, blockNumber: "20", logIndex: 99, txHash: `0x${"20".padStart(64, "0")}` }, 6_000);
      await recordShareLog(ctx, 1, { kind: "AaveSpoke.Supply", address: FIXTURE_U, args: { reserveId: "10", user: B, suppliedShares: "7" }, blockNumber: "21", logIndex: 100, txHash: `0x${"21".padStart(64, "0")}` }, 7_000);
    });
    const pool = await t.query(api.holders.top, { chainId: 1, scope: "borrowPool", slug: "pool-full" });
    const otherUsd = Number(other.suppliedUnits) / 10 ** other.vaultDecimals;
    expect(pool!.totalUsd).toBe(2_000_000 + otherUsd);
    expect(pool!.rows.map((r) => r.address)).toEqual([WALLET, LIQUIDATOR, A]);
    expect(pool!.rows.reduce((s, r) => s + r.amountUsd, 0)).toBeCloseTo(pool!.totalUsd, 6);
  });

  it("returns null for an unknown page and applies a log once", async () => {
    const t = await seeded();
    expect(await t.query(api.holders.top, { chainId: 1, scope: "lend", slug: "nope" })).toBeNull();
    expect(await t.query(api.holders.top, { chainId: 2, scope: "lend", slug: "lend-usdc" })).toBeNull();
    await t.run(async (ctx) => {
      const again = { kind: "AaveSpoke.Supply", address: FIXTURE_LEND, args: { reserveId: "0", user: B, suppliedShares: "1000000" }, blockNumber: "11", logIndex: 1, txHash: `0x${"11".padStart(64, "0")}` };
      await recordShareLog(ctx, 1, again, 2_000);
    });
    const top = await t.query(api.holders.top, { chainId: 1, scope: "lend", slug: "lend-usdc" });
    expect(top!.rows.find((r) => r.address === B)!.amount).toBe("2");
  });

  it("rewinds the rows above a checkpoint and refolds what they moved", async () => {
    const t = await seeded();
    await t.run((ctx) => rewindShareRows(ctx, 1, "11"));
    const lend = await t.query(api.holders.top, { chainId: 1, scope: "lend", slug: "lend-usdc" });
    expect(lend!.rows.map((r) => [r.address, r.amount, r.lastActivityAt])).toEqual([
      [A, "6", 1_000],
      [B, "2", 2_000],
    ]);
    expect((await t.query(api.holders.top, { chainId: 1, scope: "borrowAsset", slug: "asset-usdc" }))!.total).toBe(0);
  });
});
