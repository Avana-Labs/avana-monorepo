// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Loop arithmetic (convex/lib/loop.ts): borrow interest = current debt − (Σ borrowed − Σ repaid), projected interest at
// drawn rate × (1 + risk premium), swap fees earned with verified donations taken out once, and the ledgers folded
// from the stored Spoke logs and the indexer's per-NFT series.

import { describe, expect, it } from "vitest";
import { RAY } from "@avana/services-common/views";
import { LOOP_EXECUTION_KINDS, LOOP_POOL_KINDS } from "../convex/lib/loopIngest.ts";
import { type LoopLedger, accountRateRay, accruedInterest, foldDebt, foldNftSeries, loopCashflow, loopRateHistory, projectedInterest, swapFeesEarned } from "../convex/lib/loop.ts";
import { lpFeeAprPct } from "../convex/lib/windows.ts";

const USDC = 10n ** 6n;
const pct = (p: number) => (BigInt(Math.round(p * 1e6)) * RAY) / 100_000_000n; // p % a year as RAY

describe("borrow interest", () => {
  it("is current debt minus net principal", () => {
    expect(accruedInterest(8_040n * USDC, 10_000n * USDC, 2_000n * USDC)).toBe(40n * USDC);
    expect(accruedInterest(0n, 5_000n * USDC, 5_010n * USDC)).toBe(10n * USDC); // closed: the interest paid
  });

  it("projects at the drawn rate times one plus the risk premium", () => {
    // 5 % drawn, 20 % premium → 6 %; 8,040 USDC → 482.4 USDC a year.
    expect(accountRateRay(pct(5), 2_000)).toBe(pct(6));
    expect(projectedInterest(8_040n * USDC, pct(5), 2_000)).toBe(482_400_000n);
    expect(projectedInterest(8_040n * USDC, pct(5), 0, 86_400n * 73n)).toBe(80_400_000n); // a fifth of a year at 5 %
    expect(projectedInterest(0n, pct(5), 2_000)).toBe(0n);
  });
});

describe("swap fees earned", () => {
  it("is the change in held and uncollected fees plus collected fees, minus verified donations", () => {
    expect(swapFeesEarned({ held: 30n, uncollected: 70n, baseline: 10n, collected: 50n, verifiedDonations: 25n })).toBe(115n);
  });
});

describe("ledgers", () => {
  const e = (kind: "borrow" | "repay" | "liquidation" | "deficit" | "premium", block: number, logIndex: number, extra: object = {}) => ({ kind, blockNumber: String(block), logIndex, ...extra });

  it("sums borrowed and repaid per reserve in log order, with the last risk premium", () => {
    const folded = foldDebt([
      e("repay", 12, 0, { reserveId: "2", amount: "300" }),
      e("borrow", 10, 1, { reserveId: "2", amount: "1000" }),
      e("premium", 10, 2, { riskPremiumBps: 1_500 }),
      e("liquidation", 13, 0, { reserveId: "2", amount: "200" }),
      e("borrow", 11, 0, { reserveId: "10", amount: "5" }),
      e("premium", 9, 0, { riskPremiumBps: 900 }),
    ]);
    expect(folded).toEqual({ debt: [{ reserveId: "2", borrowed: "1000", repaid: "500" }, { reserveId: "10", borrowed: "5", repaid: "0" }], deficitReported: false, riskPremiumBps: 1_500 });
    expect(foldDebt([e("deficit", 14, 0, { reserveId: "2" })]).deficitReported).toBe(true);
  });

  it("sums the per-NFT series", () => {
    expect(foldNftSeries([{ donations0: "10", donatesUnverified: "1" }, { donations0: "5", donations1: "2", loops: "1", executionSwapFees0: "7", executionGasWei: "100" }])).toEqual({
      donations: ["15", "2"],
      donatesUnverified: 1,
      executionCosts: { swapFees: ["7", "0"], gasWei: "100" },
      loops: 1,
      unwinds: 0,
    });
  });
});

describe("cashflow", () => {
  const ledger: LoopLedger = {
    collected: ["50", "0"],
    donations: ["25", "4"],
    donatesUnverified: 0,
    executionCosts: { swapFees: ["3", "0"], gasWei: "900" },
    loops: 1,
    unwinds: 0,
    debt: [{ reserveId: "2", borrowed: (10_000n * USDC).toString(), repaid: (2_000n * USDC).toString() }],
    deficitReported: false,
    riskPremiumBps: 2_000,
  };

  it("keeps swap fees, donations, interest and execution costs apart", () => {
    const c = loopCashflow(ledger, { held: ["30", "0"], uncollected: ["70", "10"], baseline: ["10", "0"], debts: [{ reserveId: "2", debt: (8_040n * USDC).toString() }] }, () => pct(5).toString());
    expect(c.swapFeesEarned).toEqual(["115", "6"]);
    expect(c.donationsReceived).toEqual(["25", "4"]);
    expect(c.borrowInterest).toEqual([{ reserveId: "2", currentDebt: "8040000000", accrued: "40000000", projectedPerYear: "482400000", projectedApyPct: expect.closeTo(6.18, 2) }]);
    expect(c.executionCosts).toEqual({ swapFees: ["3", "0"], gasWei: "900" });
  });

  // AN-10: right after a loop the live debt is read before its borrow reaches the finalized ledger.
  it("reports the interest as unknown, not the whole debt, while the ledger has no borrow yet", () => {
    const c = loopCashflow({ ...ledger, debt: [] }, { debts: [{ reserveId: "2", debt: (8_654n * USDC).toString() }] }, () => pct(5).toString());
    expect(c.borrowInterest[0]).toMatchObject({ reserveId: "2", currentDebt: "8654000000", accrued: null });
  });

  it("reports no accrued interest after a deficit and no projection without a rate", () => {
    const c = loopCashflow({ ...ledger, deficitReported: true }, {}, () => null);
    expect(c.borrowInterest).toEqual([{ reserveId: "2", currentDebt: "0", accrued: null, projectedPerYear: null, projectedApyPct: null }]);
  });
});

describe("event decoding", () => {
  it("reads an unwind as a close or a deleverage, with liquidity removed and the flash premium", () => {
    const totals = { flashed: "900", premium: "1", repaid: "950", liquidityRemoved: "400", swappedIn: "10", swappedOut: "9", refundedDebt: "3", refundedOther: "0", finalDebt: "0", healthFactor: ((1n << 256n) - 1n).toString(), closed: true };
    expect(LOOP_EXECUTION_KINDS["LoopExecutor.UnwindExecuted"]!({ positionKey: "0xAB", totals })).toMatchObject({ kind: "close", liquidityDelta: "-400", borrowed: "0", repaid: "950", flashPremium: "1", healthFactorWad: null });
    expect(LOOP_EXECUTION_KINDS["LoopExecutor.UnwindExecuted"]!({ positionKey: "0xab", totals: { ...totals, closed: false, finalDebt: "5", healthFactor: "2000000000000000000" } })).toMatchObject({ kind: "deleverage", healthFactorWad: "2000000000000000000" });
  });

  it("keeps the wallet and the debt reserve each execution names", () => {
    const totals = { borrowed: "40000000", swappedIn: "1", swappedOut: "1", repaid: "2", refundedDebt: "0", refundedOther: "0", liquidityAdded: "3", finalDebt: "38", healthFactor: "2" };
    expect(LOOP_EXECUTION_KINDS["LoopExecutor.LoopExecuted"]!({ positionKey: "0x01", wallet: "0xABC0000000000000000000000000000000000001", reserveId: "1", totals })).toMatchObject({ kind: "loop", wallet: "0xabc0000000000000000000000000000000000001", reserveId: "1", borrowed: "40000000" });
    expect(LOOP_EXECUTION_KINDS["LoopExecutor.LoopExecuted"]!({ positionKey: "0x01", totals })).not.toHaveProperty("wallet");
  });

  it("reads a pool's StablePair or VolatilePair mode and keeps it through the registration", () => {
    expect(LOOP_POOL_KINDS["LoopHookVolatile.FeeStateUpdated"]).toBeUndefined();
    const registered = LOOP_POOL_KINDS["UniswapV4Integration.PoolRegistered"]!;
    const stable = LOOP_POOL_KINDS["LoopHookStable.FeeConfigUpdated"]!({ feeConfig: { k: 16_000_000, optimalFeeE6: 100, targetMultiplier: 50, referenceSqrtPriceX96: "79228162514264337593543950336" } }, null, "0xc0")!;
    expect(stable).toEqual({ hook: "0xc0", feeType: "stable", feeConfig: { k: "16000000", optimalFeeE6: "100", targetMultiplier: "50", referenceSqrtPriceX96: "79228162514264337593543950336" } });
    expect(registered({ fee: 8_388_608, hooks: "0xC0" }, stable, "0x1")).toEqual({ hook: "0xc0", lpVault: "0x1", feeType: "stable", feeConfig: stable.feeConfig });
    const volatile = LOOP_POOL_KINDS["LoopHookVolatile.FeeConfigUpdated"]!({ feeConfig: { restingSpreadE6: 3000 } }, { hook: "0xc0", lpVault: "0x1", feeType: "stable", feeConfig: {} }, "0xc0")!;
    expect(volatile).toEqual({ hook: "0xc0", lpVault: "0x1", feeType: "volatile", feeConfig: { restingSpreadE6: "3000" } });
    // A hooked pool without a dynamic fee cannot register on chain, and a hookless pool is not a Loop pool.
    expect(registered({ fee: 500, hooks: "0xc0" }, null, "0x1")).toBeNull();
    expect(registered({ fee: 8_388_608, hooks: `0x${"0".repeat(40)}` }, null, "0x1")).toBeNull();
  });
});

describe("rate history", () => {
  const HOUR = 3_600;
  const Q96 = (2n ** 96n).toString();
  const stable = { decimals: [6, 6] as const, priceUsd: [1, 1] as const };
  const band = { tickLower: -10, tickUpper: 10 };
  const now = 10 * 86_400;
  const swap = { fees0: "1000000", liquidity: "1000000000000", sqrtPriceX96: Q96 };

  it("reads the 24 h swap-fee APR and the market's borrow APR at each step, from the stored series only", () => {
    // Hourly pool buckets for the last 4 days; the Hub's drawn rate is 4 % until day 8, then 6 %.
    const pool = new Map<number, Record<string, string>>();
    for (let t = now - 4 * 86_400; t < now; t += HOUR) pool.set(t, swap);
    const debt = new Map([[now - 5 * 86_400, { drawnRateRay: pct(4).toString() }], [8 * 86_400, { drawnRateRay: pct(6).toString() }]]);
    const points = loopRateHistory({ pool, debt, band, pricing: stable, collateralRiskBps: 2_500, from: now - 7 * 86_400, now, step: 86_400 });
    // Points start once the pool has 24 h behind them: day 7 (pool from day 6) through day 9.
    expect(points.map((p) => p.t / 86_400)).toEqual([7, 8, 9]);
    const dayApr = lpFeeAprPct(Array.from({ length: 24 }, () => swap), 1, { sqrtPriceX96: Q96, ...band }, stable);
    for (const p of points) expect(p.swapFeeAprPct).toBeCloseTo(dayApr, 9);
    // 4 % drawn × 1.25 = 5 % before the change; the bucket at day 8 is only seen after it.
    expect(points.map((p) => Number(p.borrowAprPct.toFixed(6)))).toEqual([5, 5, 7.5]);
  });

  it("charts a short history hourly with partialWindow, annualizing the fee hours each point has", () => {
    // A pool listed 3 h before `now` with one drawn rate: the strict 24 h window has no point, the partial one has two.
    const pool = new Map<number, Record<string, string>>();
    for (let t = now - 3 * HOUR; t < now; t += HOUR) pool.set(t, swap);
    const debt = new Map([[now - 3 * HOUR, { drawnRateRay: pct(4).toString() }]]);
    const input = { pool, debt, band, pricing: stable, collateralRiskBps: 0, now, from: now - 23 * HOUR, step: HOUR };
    expect(loopRateHistory(input)).toEqual([]);
    const points = loopRateHistory({ ...input, partialWindow: true });
    expect(points.map((p) => (now - p.t) / HOUR)).toEqual([2, 1]);
    // Every hour earns the same fees, so one hour annualized equals two hours annualized equals the full-day APR.
    const dayApr = lpFeeAprPct(Array.from({ length: 24 }, () => swap), 1, { sqrtPriceX96: Q96, ...band }, stable);
    for (const p of points) expect(p.swapFeeAprPct).toBeCloseTo(dayApr, 9);
  });

  it("emits nothing without the series", () => {
    expect(loopRateHistory({ pool: new Map(), debt: new Map(), band, pricing: stable, collateralRiskBps: 0, from: 0, now, step: HOUR })).toEqual([]);
    const pool = new Map([[now - 3 * 86_400, swap]]);
    expect(loopRateHistory({ pool, debt: new Map(), band, pricing: stable, collateralRiskBps: 0, from: now - 86_400, now, step: HOUR })).toEqual([]);
    expect(loopRateHistory({ pool, debt: new Map([[0, { drawnRateRay: "0" }]]), band, pricing: null, collateralRiskBps: 0, from: now - 86_400, now, step: HOUR })).toEqual([]);
  });
});
