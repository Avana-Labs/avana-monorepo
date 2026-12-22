// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Merkl matching per page ("rewards" or a checked "none" as of the last good check, flagged stale after 3 hours, or
// "unknown" before any check succeeded) and the
// market risk score's inputs, caps and levels.

import { describe, expect, it } from "vitest";
import { INCENTIVES_STALE_MS, type MerklOpportunity, incentiveStatus, matchIncentives } from "../convex/lib/incentives.ts";
import { RISK_MODEL, type RiskInputs, atRiskDebtShare, levelOf, pairKindOf, scoreMarket } from "../convex/lib/riskScore.ts";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const USDC = A(0xc0);
const opp = (o: Partial<MerklOpportunity>): MerklOpportunity => ({ chainId: 8453, status: "LIVE", apr: 4, tokens: [], ...o });

describe("Merkl incentives", () => {
  const targets = [
    { scope: "pool" as const, slug: "pool-a", addresses: [A(1), A(2)] },
    { scope: "lend" as const, slug: "lend-usdc", addresses: [A(9)], token: USDC },
  ];

  it("sums live campaigns naming a page's address, and checks the token for a Spoke page", () => {
    const opps = [
      opp({ identifier: A(1).toUpperCase().replace("0X", "0x"), apr: 3, rewardsRecord: { breakdowns: [{ token: { symbol: "AERO" } }] } }),
      opp({ explorerAddress: A(2), apr: 1.5 }),
      opp({ identifier: A(9), tokens: [{ address: USDC }], apr: 2 }),
      opp({ identifier: A(9), tokens: [{ address: A(0xd0) }], apr: 50 }),
      opp({ identifier: A(1), status: "PAST", apr: 99 }),
      opp({ identifier: A(1), chainId: 1, apr: 99 }),
    ];
    const [pool, lend] = matchIncentives(opps, 8453, targets);
    expect(pool).toEqual({ scope: "pool", slug: "pool-a", aprPct: 4.5, rewardTokens: ["AERO"], opportunities: 2 });
    expect(lend).toMatchObject({ aprPct: 2, opportunities: 1 });
  });

  it("says none only after a successful check, and unknown before any", () => {
    const now = 1_000_000_000;
    const none = { aprPct: 0, rewardTokens: [], opportunities: 0 };
    expect(incentiveStatus(none, now - 1_000, now)).toEqual({ status: "none", asOf: now - 1_000, stale: false });
    expect(incentiveStatus(null, now - 1_000, now)).toEqual({ status: "none", asOf: now - 1_000, stale: false });
    expect(incentiveStatus(none, null, now)).toEqual({ status: "unknown" });
    expect(incentiveStatus(null, null, now)).toEqual({ status: "unknown" });
    expect(incentiveStatus({ aprPct: 3, rewardTokens: ["AERO"], opportunities: 1 }, now, now)).toEqual({ status: "rewards", aprPct: 3, rewardTokens: ["AERO"], asOf: now, stale: false });
  });

  it("keeps the last known value with its check time, flagged stale after 3 hours", () => {
    const now = 1_000_000_000;
    const match = { aprPct: 3, rewardTokens: ["AERO"], opportunities: 1 };
    expect(incentiveStatus(match, now - INCENTIVES_STALE_MS, now)).toMatchObject({ status: "rewards", stale: false });
    const old = now - INCENTIVES_STALE_MS - 1;
    expect(incentiveStatus(match, old, now)).toEqual({ status: "rewards", aprPct: 3, rewardTokens: ["AERO"], asOf: old, stale: true });
    expect(incentiveStatus({ aprPct: 0, rewardTokens: [], opportunities: 0 }, old, now)).toEqual({ status: "none", asOf: old, stale: true });
  });
});

describe("market risk score", () => {
  const calm: RiskInputs = {
    pair: "stable",
    maxLtvBps: 8_500,
    liquidationThresholdBps: 9_000,
    poolTvlUsd: 20_000_000,
    rangeRoomPct: "full",
    priceAgeSec: 1_800,
    heartbeatSec: 86_400,
    priceAvailable: true,
    collateralRiskBps: 0,
    pauseState: 0,
    atRiskDebtShare: 0,
    badDebtUsd7d: 0,
  };

  it("scores a calm stable market low, above zero, and names its model", () => {
    const s = scoreMarket(calm);
    expect(s).toMatchObject({ model: RISK_MODEL, score: 10, level: "low" });
    expect(s.factors.map((f) => f.id)).toEqual(["pairVolatility", "liquidationBuffer", "poolDepth", "range", "priceAge", "collateralRisk", "hubPause", "atRiskDebt", "badDebt"]);
  });

  it("scores a volatile pair above a stable one at the same zero premium (S7-99)", () => {
    const volatile = scoreMarket({ ...calm, pair: "volatile" });
    expect(volatile.score).toBeGreaterThan(scoreMarket(calm).score);
    expect(volatile.level).toBe("moderate");
  });

  it("adds points as the buffer, the depth and the range shrink and the price ages", () => {
    const pts = (i: Partial<RiskInputs>, id: string) => scoreMarket({ ...calm, ...i }).factors.find((f) => f.id === id)!;
    expect([pts({ liquidationThresholdBps: 8_500 }, "liquidationBuffer").points, pts({ liquidationThresholdBps: 9_500 }, "liquidationBuffer").points]).toEqual([12, 0]);
    expect([10_000_000, 1_000_000, 100_000, null].map((poolTvlUsd) => pts({ poolTvlUsd }, "poolDepth").points)).toEqual([0, 6, 12, 12]);
    expect([0, 0.5, 1, -1].map((rangeRoomPct) => pts({ rangeRoomPct }, "range").points)).toEqual([10, 5, 0, 15]);
    expect(pts({ pair: "volatile", rangeRoomPct: 1 }, "range").points).toBe(9);
    // Inside its heartbeat a price is on time, however many hours that is.
    expect(pts({ priceAgeSec: 22 * 3_600 }, "priceAge")).toMatchObject({ points: 0, value: "22h" });
    expect(pts({ priceAgeSec: 48 * 3_600 }, "priceAge").points).toBe(10);
    expect(pts({ priceAvailable: false }, "priceAge")).toMatchObject({ points: 25, value: "Unpriced" });
  });

  it("caps the score at 100", () => {
    expect(scoreMarket({ ...calm, pair: "volatile", liquidationThresholdBps: 8_500, poolTvlUsd: null, rangeRoomPct: -1, priceAvailable: false, collateralRiskBps: 5_000, pauseState: 2, atRiskDebtShare: 1, badDebtUsd7d: 1 }).score).toBe(100);
  });

  it("tells pairs apart by their tokens", () => {
    expect([pairKindOf("USDC", "USDT"), pairKindOf("USDe", "GHO"), pairKindOf("ETH", "wstETH"), pairKindOf("WBTC", "cbBTC"), pairKindOf("USDC", "WETH"), pairKindOf("WBTC", "WETH"), pairKindOf("AAVE", "LINK")]).toEqual([
      "stable",
      "stable",
      "correlated",
      "correlated",
      "volatile",
      "volatile",
      "volatile",
    ]);
  });

  it("maps scores to levels and measures debt below the band", () => {
    expect([0, 19, 20, 39, 40, 59, 60].map(levelOf)).toEqual(["low", "low", "moderate", "moderate", "elevated", "elevated", "high"]);
    // HF 0.8 × 1,000 / 1,000 = 0.80 (at risk, debt 1,000) and 0.8 × 3,000 / 1,000 = 2.40 (safe, debt 1,000).
    const p = [
      { collateralUsd8: "100000000000", debtUsd8: "100000000000" },
      { collateralUsd8: "300000000000", debtUsd8: "100000000000" },
      { collateralUsd8: "100000000", debtUsd8: "0" },
    ];
    expect(atRiskDebtShare(p, 8_000)).toBe(0.5);
  });
});
