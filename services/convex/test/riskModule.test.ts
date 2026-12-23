// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The Risk Module rows (convex/lib/riskModule.ts): each tag follows its documented threshold, only the collateral risk
// premium is marked as changing the borrow rate, and unmeasured inputs stay null instead of a guessed value.

import { describe, expect, it } from "vitest";
import {
  activeKeepers,
  bandHeadroomPct,
  bandPositionFactor,
  capacityFactor,
  debtLiquidityFactor,
  deficitFactor,
  keeperFactor,
  liquidationDepthFactor,
  oraclePriceFactor,
  poolVsOracleFactor,
  poolVsOracleGapPct,
  premiumFactor,
  withRiskModule,
} from "../convex/lib/riskModule.ts";

const Q96 = 2n ** 96n;

describe("riskModule factors", () => {
  it("marks only the premium as a rate add-on and buckets it like the card", () => {
    // Aave-like scale (10–50% of the rate): Moderate from 20%, High from 40%.
    expect(premiumFactor({ min: 1_500, max: 1_500 })).toMatchObject({ level: "low", value: "15.00% (1500 bps)", ratesBorrow: true });
    expect(premiumFactor({ min: 3_000, max: 3_000 }).level).toBe("moderate");
    expect(premiumFactor({ min: 1_000, max: 5_000 })).toMatchObject({ level: "high", value: "10.00%–50.00%" });
    expect(oraclePriceFactor({ priceAvailable: true }).ratesBorrow).toBeUndefined();
  });

  it("tags the oracle price from the LPOracle read", () => {
    expect(oraclePriceFactor({ priceAvailable: true })).toMatchObject({ level: "low", value: "Live", translateValue: true });
    expect(oraclePriceFactor({ priceAvailable: false })).toMatchObject({ level: "high", value: "Unpriced" });
  });

  it("measures the pool price against the fair price of the two Aave prices", () => {
    // sqrtPrice 1 with equal decimals is a 1:1 pool; equal prices make the gap 0.
    expect(poolVsOracleGapPct(Q96.toString(), [1, 1], [18, 18])).toBeCloseTo(0, 9);
    // Token0 at $2 and token1 at $1 is fair at 2; a 1:1 pool is 50 % under.
    expect(poolVsOracleGapPct(Q96.toString(), [2, 1], [18, 18])).toBeCloseTo(-50, 6);
    // ETH (18 dec) at $2000 against USDC (6 dec) at $1: fair raw price is 2000 × 10⁻¹².
    const s = BigInt(Math.round(Math.sqrt(2000e-12) * 2 ** 96));
    expect(poolVsOracleGapPct(s.toString(), [2000, 1], [18, 6])).toBeCloseTo(0, 3);
    expect(poolVsOracleGapPct(null, [1, 1], [18, 18])).toBeNull();
    expect(poolVsOracleFactor(0.5).level).toBe("low");
    expect(poolVsOracleFactor(-1.5)).toMatchObject({ level: "moderate", value: "−1.50%" });
    expect(poolVsOracleFactor(4).level).toBe("high");
    expect(poolVsOracleFactor(null)).toMatchObject({ level: null, value: null });
  });

  it("measures band headroom to the nearest edge and flags an out-of-band price", () => {
    expect(bandHeadroomPct(0, -1_000, 1_000)).toBeCloseTo((1 - 1.0001 ** -1_000) * 100, 6);
    expect(bandHeadroomPct(1_000, -1_000, 1_000)).toBe(-1);
    const custom = { kind: "custom-range" as const, bandLower: -2_000, bandUpper: 2_000 };
    expect(bandPositionFactor(custom, 0).level).toBe("low");
    expect(bandPositionFactor(custom, 1_800).level).toBe("high");
    expect(bandPositionFactor(custom, 2_000)).toMatchObject({ level: "high", value: "Out of band" });
    expect(bandPositionFactor({ ...custom, kind: "full-range" }, null)).toMatchObject({ level: "low", value: "Full range" });
    expect(bandPositionFactor(custom, null).level).toBeNull();
  });

  it("compares pool liquidity with the debt it backs", () => {
    expect(liquidationDepthFactor(null, 100).level).toBeNull();
    expect(liquidationDepthFactor(1_000, 0)).toMatchObject({ level: "low", value: "No debt" });
    expect(liquidationDepthFactor(2_000, 100).level).toBe("low");
    expect(liquidationDepthFactor(500, 100).level).toBe("moderate");
    expect(liquidationDepthFactor(200, 100).level).toBe("high");
  });

  it("tags utilization against the rate curve kink", () => {
    const curve = { optimalUsageBps: 9_000 } as never;
    expect(debtLiquidityFactor({ utilizationBps: 8_500, rateCurve: curve }).level).toBe("low");
    expect(debtLiquidityFactor({ utilizationBps: 9_200, rateCurve: curve }).level).toBe("moderate");
    expect(debtLiquidityFactor({ utilizationBps: 9_600, rateCurve: curve }).level).toBe("high");
    expect(debtLiquidityFactor({ utilizationBps: 8_500, rateCurve: null }).level).toBe("moderate");
    expect(debtLiquidityFactor(undefined).value).toBeNull();
  });

  it("tags capacity, keepers and deficit", () => {
    expect(capacityFactor("uncapped")).toMatchObject({ level: "low", value: "No cap" });
    expect(capacityFactor(85).level).toBe("moderate");
    expect(capacityFactor(97).level).toBe("high");
    expect(keeperFactor(0).level).toBe("high");
    expect(keeperFactor(1).level).toBe("moderate");
    expect(keeperFactor(3).level).toBe("low");
    expect(keeperFactor(null).value).toBeNull();
    expect(deficitFactor(0, 100)).toMatchObject({ level: "low", value: "None" });
    expect(deficitFactor(0.5, 100).level).toBe("moderate");
    expect(deficitFactor(5, 100).level).toBe("high");
  });

  it("replays keeper logs and refuses a count the log window does not cover", () => {
    const log = (kind: string, keeper: string, blockNumber: string, logIndex = 0) => ({ kind: `RiskModule.${kind}`, keeper, blockNumber, logIndex, args: { keeper } });
    const logs = [log("KeeperAdded", "0xA", "1"), log("KeeperAdded", "0xB", "2"), log("KeeperRemoved", "0xa", "3")];
    expect(activeKeepers(true, logs)).toBe(1);
    expect(activeKeepers(false, logs)).toBeNull();
  });

  it("gives the rows a neutral card when the page has none", () => {
    expect(withRiskModule(null, [])).toBeNull();
    expect(withRiskModule(null, [keeperFactor(2)])).toMatchObject({ premiumBps: 0, factors: [{ id: "keeperCoverage" }] });
  });
});
