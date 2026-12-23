// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The risk premium of Borrow asset and Lend asset pages, from the chain.

import { describe, expect, it } from "vitest";
import type { MarketRow, SpokeReserveRow } from "@avana/services-common/views";
import { debtPremiumRange, debtRiskAssessment, lendPremiumYieldBps, lendRiskAssessment, premiumScore, spokePremiumRange } from "../convex/lib/riskViews.ts";

const HUB = "0x00000000000000000000000000000000000000a1";
const OTHER_HUB = "0x00000000000000000000000000000000000000a2";
const reserve = (spoke: string, assetId: string, borrowable = true, hub = HUB) => ({ chainId: 1, spoke, hub, assetId, borrowable }) as unknown as SpokeReserveRow;
const market = (spoke: string, collateralRiskBps: number) => ({ chainId: 1, spoke, collateralRiskBps }) as unknown as MarketRow;

describe("Borrow asset premium", () => {
  const markets = [market("0xs1", 20), market("0xs1", 20), market("0xs2", 150), market("0xs3", 900), market("0xs4", 5_000)];

  it("spans every market whose Spoke lists the asset as borrowable on the same Hub", () => {
    const reserves = [reserve("0xs1", "3"), reserve("0xs2", "3"), reserve("0xs3", "3", false), reserve("0xs4", "3", true, OTHER_HUB), reserve("0xs4", "7")];
    expect(debtPremiumRange({ chainId: 1, hub: HUB, assetId: "3" }, reserves, markets)).toEqual({ min: 20, max: 150 });
    expect(debtPremiumRange({ chainId: 1, hub: HUB, assetId: "9" }, reserves, markets)).toBeNull();
  });

  it("shows one value when every market has the same premium, else the range", () => {
    const one = debtRiskAssessment({ min: 20, max: 20 }, "USDC");
    expect(one.premiumBps).toBe(20);
    expect(one).not.toHaveProperty("premiumMaxBps");
    const range = debtRiskAssessment({ min: 20, max: 150 }, "USDC");
    expect(range).toMatchObject({ premiumBps: 20, premiumMaxBps: 150 });
    expect(range.headline).toBe("0.20%–1.50% collateral risk premium");
  });
});

describe("Lend premium yield", () => {
  const RAY = 10n ** 27n;
  // 5 % drawn rate on 800 drawn and 200 of premium shares earning it, 1,000 added, 10 % liquidity fee: supply rate
  // 0.05 × 1.0 × 0.9 = 4.5 %, drawn-only 0.05 × 0.8 × 0.9 = 3.6 %. No premium accrued yet (Sepolia after the refresh).
  const drawnRateRay = (5n * RAY) / 100n;
  const asset = { drawnRateRay: drawnRateRay.toString(), drawn: "800", premium: "0", added: "1000", liquidityFeeBps: 1_000, supplyRateRay: ((drawnRateRay * 45n) / 50n).toString() };

  it("is the green +X% of the Earn pages: the supply APY less its drawn-only part, not the accrued premium", () => {
    // (e^0.045 − 1) − (e^0.036 − 1) ≈ 0.937 % → 94 bps.
    expect(lendPremiumYieldBps(asset)).toBe(94);
    expect(lendPremiumYieldBps({ ...asset, added: "0" })).toBe(0);
    expect(lendRiskAssessment(asset, "USDC")).toMatchObject({ premiumBps: 94, headline: "0.94% premium yield" });
  });

  it("matches riskPremiumApyPct on prod's Sepolia USDC row (+0.55%, the Risk Module said 0.00%)", async () => {
    const { riskPremiumApyPct } = await import("../convex/lib/pages.ts");
    const usdc = { drawnRateRay: "67864842459733908269832407", drawn: "7146658435995", premium: "17579491", added: "20276451601805", liquidityFeeBps: 0, supplyRateRay: "29270479739225847378914524" };
    expect(lendPremiumYieldBps(usdc)).toBe(Math.round(riskPremiumApyPct(usdc) * 100));
    expect(lendPremiumYieldBps(usdc)).toBe(55);
  });
});

// Prod, 23 Dec: Sepolia's GHO debt reserves are flagged fixed but priced by Chainlink's GHO / USD feed at $0.99964181.
describe("fixed debt price", () => {
  it("is fixed only when flagged and its oracle answers exactly $1.00", async () => {
    const { isFixedDebtPrice } = await import("../convex/lib/riskViews.ts");
    expect(isFixedDebtPrice({ fixedPrice: true, debtPrice: "100000000" })).toBe(true);
    expect(isFixedDebtPrice({ fixedPrice: true, debtPrice: "99964181" })).toBe(false);
    expect(isFixedDebtPrice({ fixedPrice: false, debtPrice: "100000000" })).toBe(false);
  });
});

describe("collateral premium wording", () => {
  it("says the premium is a share of the base rate, with the extra APR points at today's rate", async () => {
    const { collateralRiskDescription, poolRiskAssessment } = await import("../convex/lib/riskViews.ts");
    const RAY = 10n ** 27n;
    // Stable at 400 bps of a 5 % base rate: ×1.04, 0.20 extra points.
    expect(collateralRiskDescription(400, ((5n * RAY) / 100n).toString())).toBe(
      "Aave V4 collateral risk of the market's vault-token reserve: borrowers pay the base rate ×1.04, 0.20 extra APR points at today's 5.00% base rate.",
    );
    expect(collateralRiskDescription(400)).toBe("Aave V4 collateral risk of the market's vault-token reserve: borrowers pay the base rate ×1.04.");
    const card = poolRiskAssessment({ collateralRiskBps: 400, collateralFactorBps: 8_000, maxLiquidationBonusBps: 10_500, priceState: 0 } as never);
    expect(card).toMatchObject({ premiumBps: 400, premiumBasis: "baseRate", breakdown: [{ label: "Collateral risk (% of base rate)", bps: 400 }] });
  });
});

// 22 Dec QA: a Borrow asset page read "High, 10–50%, 100/100" over a "Low 10–12%" premium row.
describe("Borrow asset Risk Module, one source", () => {
  it("reads its own Spoke's markets, as the premium row does", () => {
    const markets = [
      { chainId: 1, spoke: "a", collateralRiskBps: 1_000 },
      { chainId: 1, spoke: "a", collateralRiskBps: 1_200 },
      { chainId: 1, spoke: "b", collateralRiskBps: 5_000 },
    ] as unknown as MarketRow[];
    expect(spokePremiumRange({ chainId: 1, spoke: "a" }, markets)).toEqual({ min: 1_000, max: 1_200 });
    expect(spokePremiumRange({ chainId: 1, spoke: "c" }, markets)).toBeNull();
  });

  it("scores the gauge on the level's scale", () => {
    expect(debtRiskAssessment({ min: 1_000, max: 1_200 }, "USDC")).toMatchObject({ level: "low", score: 24 });
    expect(premiumScore(2_500)).toBe(50);
    expect(premiumScore(5_000)).toBe(100);
  });
});
