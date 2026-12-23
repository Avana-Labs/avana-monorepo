// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Each page's feed: the Lend page shows the Lend Spoke's supplies and the CDP Spokes' draws on its asset, a Borrow
// asset page its Spoke's reserve events, a pool page Avana's account events, and no event appears twice on a page.
// Configuration events become changelog rows with the previous value.

import { describe, expect, it } from "vitest";
import type { ExportRecord } from "@avana/services-common/export";
import { type Resolver, decodeRecord, feedRow, isDustRow } from "../convex/lib/activity.ts";

const LEND = "0x2222222222222222222222222222222222222222";
const CDP = "0x5555555555555555555555555555555555555555";
const HUB = "0x1111111111111111111111111111111111111111";
const WALLET = "0xaaaa00000000000000000000000000000000beef";
const PROXY = "0xbbbb00000000000000000000000000000000cafe";
/** Integration 1's AaveAdapter and RiskModule, and integration 3's AaveAdapter and LiquidationModule. */
const ADAPTER_1 = "0xcccc000000000000000000000000000000000001";
const ADAPTER_3 = "0xcccc000000000000000000000000000000000003";
const MODULE_3 = "0xeeee000000000000000000000000000000000003";
const RISK_MODULE_1 = "0xdddd000000000000000000000000000000000011";
const STACKS: Record<string, number> = { [ADAPTER_1]: 1, [RISK_MODULE_1]: 1, [ADAPTER_3]: 3, [MODULE_3]: 3 };
/** Both integrations list a market 4, on different Spokes. */
const SPOKE_OF: Record<string, string> = { "1:4": CDP, "3:4": LEND };

const res: Resolver = {
  chainId: 1,
  isLendSpoke: (s) => s === LEND,
  hubAssetOfReserve: async (spoke, id) => (spoke === LEND && id === "0") || (spoke === CDP && id === "1") ? `1:${HUB}:1` : null,
  spokeReserveOfHubAsset: async (spoke) => `1:${spoke}:1`,
  marketOfCollateralReserve: async (spoke, id) => (spoke === CDP && id === "11" ? "1:1:4" : null),
  account: async (proxy) => (proxy === PROXY ? { wallet: WALLET, marketKey: "1:1:4" } : null),
  integrationOf: (address) => STACKS[address] ?? null,
  marketSpoke: (integrationId, marketId) => SPOKE_OF[`${integrationId}:${marketId}`] ?? null,
  previous: async (_s, _k, parameter) => (parameter === "Collateral risk" ? "3%" : null),
};

let n = 0;
const rec = (kind: string, address: string, args: Record<string, unknown>): ExportRecord => {
  n += 1;
  const tx = `0x${n.toString(16).padStart(64, "0")}` as const;
  return { key: `1:${tx}:0`, kind, blockNumber: "100", blockHash: tx, txHash: tx, logIndex: 0, address: address as `0x${string}`, args };
};

const price = () => ({ symbol: "USDC", decimals: 6, priceUsd8: 100_000_000n });

describe("feeds by page", () => {
  it("files a CDP borrow under its Hub asset and its Spoke reserve, not under the market", async () => {
    const d = await decodeRecord(rec("AaveSpoke.Borrow", CDP, { reserveId: "1", caller: WALLET, user: PROXY, drawnShares: "1", drawnAmount: "2500000000" }), 1_000, res);
    expect(d.log).toMatchObject({ hubAssetKey: `1:${HUB}:1`, spokeReserveKey: `1:${CDP}:1`, wallet: WALLET });
    expect(d.log.marketKey).toBeUndefined();
    expect(feedRow(d.log, "lend", price)).toMatchObject({ kind: "borrow", amountUsd: 2_500, amountLabel: "$2.50K", tokenSymbol: "USDC" });
    expect(feedRow(d.log, "asset", price)?.kind).toBe("borrow");
    expect(feedRow(d.log, "pool", price)).toBeNull();
  });

  it("files Avana's Borrowed under the market only, for the pool page", async () => {
    const d = await decodeRecord(rec("AaveAdapter.Borrowed", ADAPTER_1, { wallet: WALLET, marketId: "4", reserveId: "1", amount: "2500000000", recipient: WALLET }), 1_000, res);
    expect(d.log).toMatchObject({ marketKey: "1:1:4", wallet: WALLET });
    expect(d.log.hubAssetKey).toBeUndefined();
    expect(feedRow(d.log, "pool", price)?.kind).toBe("borrow");
  });

  it("shows Lend Spoke supplies on the Lend page and ignores supplies on other Spokes", async () => {
    const lend = await decodeRecord(rec("AaveSpoke.Supply", LEND, { reserveId: "0", user: WALLET, suppliedShares: "1", suppliedAmount: "1000000" }), 1_000, res);
    expect(feedRow(lend.log, "lend", price)).toMatchObject({ kind: "supply", walletLabel: "0xaaaa…beef" });
    const collateral = await decodeRecord(rec("AaveSpoke.Supply", CDP, { reserveId: "11", user: PROXY, suppliedShares: "1", suppliedAmount: "1" }), 1_000, res);
    expect(collateral.log.hubAssetKey).toBeUndefined();
  });

  it("binds a wallet to its proxy from AccountCreated, under the market's Spoke", async () => {
    const d = await decodeRecord(rec("AaveAdapter.AccountCreated", ADAPTER_1, { wallet: WALLET, marketId: "4", account: PROXY }), 1_000, res);
    expect(d.account).toEqual({ spoke: CDP, proxy: PROXY, wallet: WALLET, integrationId: 1, marketId: "4" });
    expect(d.log.marketKey).toBe("1:1:4");
  });

  it("reads a market ID under the integration of the contract that emitted it", async () => {
    // Market IDs are numbered per RiskModule: integration 3's market 4 is another market than integration 1's.
    const created = await decodeRecord(rec("AaveAdapter.AccountCreated", ADAPTER_3, { wallet: WALLET, marketId: "4", account: PROXY }), 1_000, res);
    expect(created.account).toEqual({ spoke: LEND, proxy: PROXY, wallet: WALLET, integrationId: 3, marketId: "4" });
    expect(created.log.marketKey).toBe("1:3:4");
    const liquidated = await decodeRecord(rec("LiquidationModule.Liquidated", MODULE_3, { account: PROXY, marketId: "4", liquidator: WALLET, debtReserveId: "1", debtRepaid: "1000000", seized: "1", creditUnwound: "1", amount0: "0", amount1: "0" }), 1_000, res);
    expect(liquidated.log).toMatchObject({ marketKey: "1:3:4", wallet: WALLET });
    expect(feedRow(liquidated.log, "pool", price)).toMatchObject({ kind: "liquidation", amountUsd: 1 });
    // An address of no integration names no market.
    const stray = await decodeRecord(rec("AaveAdapter.Borrowed", "0xcccc0000000000000000000000000000000000ff", { wallet: WALLET, marketId: "4", reserveId: "1", amount: "1", recipient: WALLET }), 1_000, res);
    expect(stray.log.marketKey).toBeUndefined();
  });
});

// Fable 23 Dec, row 9: Sepolia's 0x0cf3222c… borrowed 1 unit of USDC and the pool feed showed "Borrow <0.01 USDC $0.00";
// a loop's 1-unit refund showed as "repay 0.000001 USDC $0.00".
describe("rows under a cent", () => {
  it("leaves a priced amount worth less than a cent out of every feed, and keeps a cent", async () => {
    const borrowed = (amount: string) =>
      decodeRecord(rec("AaveAdapter.Borrowed", ADAPTER_1, { wallet: WALLET, marketId: "4", reserveId: "1", amount, recipient: WALLET }), 1_000, res);
    expect(feedRow((await borrowed("1")).log, "pool", price)).toBeNull();
    expect(feedRow((await borrowed("9999")).log, "pool", price)).toBeNull();
    expect(feedRow((await borrowed("10000")).log, "pool", price)).toMatchObject({ kind: "borrow", amountUsd: 0.01 });
    const repaid = (amount: string) =>
      decodeRecord(rec("AaveAdapter.Repaid", ADAPTER_1, { wallet: WALLET, marketId: "4", reserveId: "1", amount, payer: PROXY }), 1_000, res);
    expect(feedRow((await repaid("1")).log, "pool", price)).toBeNull();
    expect(feedRow((await repaid("1000000")).log, "pool", price)).toMatchObject({ kind: "repay", amountUsd: 1 });
    const supply = await decodeRecord(rec("AaveSpoke.Supply", LEND, { reserveId: "0", user: WALLET, suppliedShares: "1", suppliedAmount: "1" }), 1_000, res);
    expect(feedRow(supply.log, "lend", price)).toBeNull();
  });

  it("counts cents in the token's own decimals, and keeps an amount it cannot price", () => {
    const weth = { symbol: "WETH", decimals: 18, priceUsd8: 300_000_000_000n };
    expect(isDustRow(1n, weth)).toBe(true);
    expect(isDustRow(3_333_333_333_333n, weth)).toBe(true);
    expect(isDustRow(3_333_333_333_334n, weth)).toBe(false);
    expect(isDustRow(1n, null)).toBe(false);
    expect(isDustRow(1n, { symbol: "NEW", decimals: 6, priceUsd8: 0n })).toBe(false);
    expect(isDustRow(0n, weth)).toBe(false);
  });
});

describe("changelog and listing events", () => {
  it("records a market's collateral risk change with its previous value", async () => {
    const d = await decodeRecord(rec("AaveSpoke.UpdateReserveConfig", CDP, { reserveId: "11", config: { collateralRisk: 500, paused: false, frozen: false, borrowable: false } }), 1_000, res);
    expect(d.changes).toEqual([{ scope: "pool", key: "1:1:4", parameter: "Collateral risk", previous: "3%", current: "5%" }]);
  });

  it("records a market's freeze as its reserve status, against active as it was listed", async () => {
    const d = await decodeRecord(rec("AaveSpoke.UpdateReserveConfig", CDP, { reserveId: "11", config: { collateralRisk: 300, paused: false, frozen: true, borrowable: false } }), 1_000, res);
    expect(d.changes).toEqual([{ scope: "pool", key: "1:1:4", parameter: "Reserve status", previous: "active", current: "frozen" }]);
  });

  it("records a listed pool's Max LTV on both of its markets", async () => {
    const d = await decodeRecord(rec("RiskModule.PoolListed", RISK_MODULE_1, { pool: `0x${"0".repeat(64)}`, spoke: CDP, fullRange: "4", customRange: "5", listingTick: 0, ltvBps: 7_500 }), 1_000, res);
    expect(d.changes).toEqual([
      { scope: "pool", key: "1:1:4", parameter: "Max LTV", previous: "—", current: "75%" },
      { scope: "pool", key: "1:1:5", parameter: "Max LTV", previous: "—", current: "75%" },
    ]);
  });

  it("names the Lend Spoke's cap change a supply cap and a CDP Spoke's a draw cap", async () => {
    const lend = await decodeRecord(rec("AaveHub.UpdateSpokeConfig", HUB, { assetId: "1", spoke: LEND, config: { addCap: "12000000", drawCap: "0" } }), 1_000, res);
    expect(lend.changes[0]).toMatchObject({ scope: "lend", parameter: "Deposit cap", current: "12000000" });
    const cdp = await decodeRecord(rec("AaveHub.UpdateSpokeConfig", HUB, { assetId: "1", spoke: CDP, config: { addCap: "0", drawCap: "4000000" } }), 1_000, res);
    expect(cdp.changes[0]).toMatchObject({ scope: "asset", key: `1:${CDP}:1`, parameter: "Draw cap", current: "4000000" });
  });

  it("records an AccessManager schedule and execution without a listing file", async () => {
    const id = `0x${"01".repeat(32)}`;
    const scheduled = await decodeRecord(rec("AccessManager.OperationScheduled", "0xdddd000000000000000000000000000000000001", { operationId: id, nonce: "1", schedule: "2", caller: WALLET, target: "0xeeee000000000000000000000000000000000001", data: "0x" }), 1_000, res);
    expect(scheduled.listing).toBeUndefined();
    const executed = await decodeRecord(rec("AccessManager.OperationExecuted", "0xdddd000000000000000000000000000000000001", { operationId: id, nonce: "1" }), 1_000, res);
    expect(executed.listing).toBeUndefined();
  });
});
