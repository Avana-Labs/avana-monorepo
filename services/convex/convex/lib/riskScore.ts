// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The market risk score, model `avana-risk-v2`: 0 (safest) to 100, the sum of capped points from chain inputs the
// pages already read. The weights are this file's constants, so a risk-team model replaces this function and bumps
// RISK_MODEL; stored scores name the model that produced them. v1 scored only the premium and trouble already
// happening, so every calm market read 0, a volatile pair the same as a stable one.
//
// | Input | Points |
// |---|---|
// | Pair: how far the two prices drift apart | Stable 4, Correlated 10, Volatile 24 |
// | Liquidation buffer: liquidation threshold minus max LTV | 12 at none, 0 from 10 points up |
// | Pool depth: the pool's liquidity in USD | 0 from $10M, 12 at $100K and under or not measured |
// | Range: price move that leaves the market's range | Full range 0; 10 at the edge, 0 from 10 % (1 % for a stable pair, 3 % correlated); out of range 15 |
// | Price age, against the feeds' heartbeat | 0 within it, 10 from twice it; no price 25 |
// | Collateral risk premium (bps) | bps / 20, at most 20 |
// | Hub pause | Frozen 10, Paused 20 |
// | Debt in accounts below health factor 1.10 | 20 × its share of the market's debt |
// | Bad debt reported in the last 7 days | 10 |
//
// Levels: below 20 low, below 40 moderate, below 60 elevated, else high.

import type { RiskLevel } from "./uiTypes.ts";

export const RISK_MODEL = "avana-risk-v2";

export type PairKind = "stable" | "correlated" | "volatile";

export interface RiskInputs {
  readonly pair: PairKind;
  /** Max LTV and liquidation threshold, bps. */
  readonly maxLtvBps: number;
  readonly liquidationThresholdBps: number;
  /** The pool's liquidity in USD; null when not measured. */
  readonly poolTvlUsd: number | null;
  /** Smallest price move that leaves the market's range, percent; negative outside it; "full" for a Full range market; null without a pool price. */
  readonly rangeRoomPct: number | "full" | null;
  /** Age of the oldest price behind the collateral, seconds; null when its time is not read. */
  readonly priceAgeSec: number | null;
  readonly heartbeatSec: number | null;
  readonly priceAvailable: boolean;
  readonly collateralRiskBps: number;
  readonly pauseState: number;
  /** Share of the market's debt in accounts below health factor 1.10, 0 to 1. */
  readonly atRiskDebtShare: number;
  readonly badDebtUsd7d: number;
}

export interface RiskScore {
  readonly model: string;
  readonly score: number;
  readonly level: RiskLevel;
  readonly factors: readonly { readonly id: string; readonly label: string; readonly points: number; readonly value: string }[];
}

const PAIR_POINTS: Readonly<Record<PairKind, number>> = { stable: 4, correlated: 10, volatile: 24 };
const PAIR_LABEL: Readonly<Record<PairKind, string>> = { stable: "Stable", correlated: "Correlated", volatile: "Volatile" };
/** The price move a range should leave room for, percent. */
const RANGE_ROOM_PCT: Readonly<Record<PairKind, number>> = { stable: 1, correlated: 3, volatile: 10 };
const DEEP_POOL_USD = 10_000_000;
const THIN_POOL_USD = 100_000;
/** A feed whose heartbeat the manifest does not list. */
const DEFAULT_HEARTBEAT_SEC = 86_400;
const round1 = (x: number) => Math.round(x * 10) / 10;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export const levelOf = (score: number): RiskLevel => (score < 20 ? "low" : score < 40 ? "moderate" : score < 60 ? "elevated" : "high");

const STABLE = /^(USD[A-Z0-9]*|[A-Z]*USD|DAI|SDAI|GHO|FRAX|SFRAX|EURC|EURS)$/;
const ETH_LIKE = /^(ETH|WETH|[A-Z]*ETH)$/;
const BTC_LIKE = /BTC$/;
const kindOf = (symbol: string) => {
  const s = symbol.trim().toUpperCase();
  return STABLE.test(s) ? "stable" : BTC_LIKE.test(s) ? "btc" : ETH_LIKE.test(s) ? "eth" : "other";
};

/** How two tokens' prices move together: two dollars are stable, two ETH (or two BTC) tokens correlated, the rest volatile. */
export function pairKindOf(a: string, b: string): PairKind {
  const [x, y] = [kindOf(a), kindOf(b)];
  if (x !== y || x === "other") return "volatile";
  return x === "stable" ? "stable" : "correlated";
}

/** Points of the pool's depth on a log scale between the thin and the deep pool. */
function depthPoints(usd: number | null): number {
  if (usd === null || !(usd > THIN_POOL_USD)) return 12;
  return 12 * clamp01(Math.log10(DEEP_POOL_USD / usd) / Math.log10(DEEP_POOL_USD / THIN_POOL_USD));
}

function usdShort(usd: number): string {
  return usd >= 1e9 ? `$${round1(usd / 1e9)}B` : usd >= 1e6 ? `$${round1(usd / 1e6)}M` : usd >= 1e3 ? `$${round1(usd / 1e3)}K` : `$${Math.round(usd)}`;
}

function rangePoints(i: RiskInputs): { points: number; value: string } {
  if (i.rangeRoomPct === "full") return { points: 0, value: "Full range" };
  if (i.rangeRoomPct === null) return { points: 5, value: "—" };
  if (i.rangeRoomPct < 0) return { points: 15, value: "Out of range" };
  return { points: 10 * (1 - clamp01(i.rangeRoomPct / RANGE_ROOM_PCT[i.pair])), value: `±${round1(i.rangeRoomPct)}%` };
}

function pricePoints(i: RiskInputs): { points: number; value: string } {
  if (!i.priceAvailable) return { points: 25, value: "Unpriced" };
  if (i.priceAgeSec === null) return { points: 0, value: "Live" };
  const age = Math.max(0, i.priceAgeSec);
  const heartbeat = i.heartbeatSec && i.heartbeatSec > 0 ? i.heartbeatSec : DEFAULT_HEARTBEAT_SEC;
  const value = age < 3_600 ? `${Math.max(1, Math.round(age / 60))}m` : `${Math.round(age / 3_600)}h`;
  return { points: 10 * clamp01(age / heartbeat - 1), value };
}

export function scoreMarket(i: RiskInputs): RiskScore {
  const bufferPct = Math.max(0, i.liquidationThresholdBps - i.maxLtvBps) / 100;
  const factors = [
    { id: "pairVolatility", label: "Pair volatility", points: PAIR_POINTS[i.pair], value: PAIR_LABEL[i.pair] },
    { id: "liquidationBuffer", label: "Liquidation buffer", points: 12 * (1 - clamp01(bufferPct / 10)), value: `${round1(bufferPct)}%` },
    { id: "poolDepth", label: "Pool depth", points: depthPoints(i.poolTvlUsd), value: i.poolTvlUsd === null ? "—" : usdShort(i.poolTvlUsd) },
    { id: "range", label: "Range", ...rangePoints(i) },
    { id: "priceAge", label: "Price age", ...pricePoints(i) },
    { id: "collateralRisk", label: "Collateral risk premium", points: Math.min(20, i.collateralRiskBps / 20), value: `${i.collateralRiskBps} bps` },
    { id: "hubPause", label: "Hub pause", points: i.pauseState === 2 ? 20 : i.pauseState === 1 ? 10 : 0, value: ["None", "Frozen", "Paused"][i.pauseState] ?? String(i.pauseState) },
    { id: "atRiskDebt", label: "Debt below HF 1.10", points: 20 * clamp01(i.atRiskDebtShare), value: `${round1(clamp01(i.atRiskDebtShare) * 100)}%` },
    { id: "badDebt", label: "Bad debt (7d)", points: i.badDebtUsd7d > 0 ? 10 : 0, value: `$${Math.round(i.badDebtUsd7d).toLocaleString("en-US")}` },
  ].map((f) => ({ ...f, points: round1(f.points) }));
  const score = Math.min(100, Math.round(factors.reduce((acc, f) => acc + f.points, 0)));
  return { model: RISK_MODEL, score, level: levelOf(score), factors };
}

/** Debt share of accounts below `band` from their sampled collateral and debt values. */
export function atRiskDebtShare(positions: readonly { collateralUsd8: string; debtUsd8: string }[], collateralFactorBps: number, band = 1.1): number {
  let total = 0n;
  let risky = 0n;
  for (const p of positions) {
    const debt = BigInt(p.debtUsd8);
    if (debt === 0n) continue;
    total += debt;
    // HF = collateral × CF / debt < band  ⇔  collateral × CF × 100 < band × 100 × debt × 10⁴.
    if (BigInt(p.collateralUsd8) * BigInt(collateralFactorBps) * 100n < BigInt(Math.round(band * 100)) * debt * 10_000n) risky += debt;
  }
  return total === 0n ? 0 : Number((risky * 10_000n) / total) / 10_000;
}
