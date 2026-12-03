// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The Loop product's arithmetic and shapes, shared by convex/loop.ts and the web app (`@/convex/lib/loop`). Amounts
// are base-unit decimal strings; rates RAY; nothing here reads the database.
//
// Cashflow of one looped NFT, every part kept apart (owner decisions, "Data"):
// - Swap fees earned, per token = (held + uncollected)_now − (held + uncollected)_baseline + Σ collected − verified
//   donations. Donations accrue through the same fee growth as swap fees, so the verified ones are taken out here and
//   shown once, as donations. A donation the indexer could not attribute stays inside this figure (it is not counted
//   twice) and the NFT's `donatesUnverified` count says so.
// - Donations received: the indexer's verified per-NFT shares only (services/indexer/src/lib/donations.ts).
// - Borrow interest, per debt reserve of the account = current debt − (Σ borrowed − Σ repaid), from the Spoke's
//   Borrow, Repay and LiquidationCall logs; unknown (null) once the Spoke reported a deficit for the account, since
//   written-off debt has no amount in the log. Projected interest = debt × drawn rate × (1 + risk premium) × time.
// - One-time execution costs: the swap fees the loop's own swaps paid and the gas, from the indexer's `nft` series.
// None of the one-off figures (donations, execution costs) enters a recurring APR.
//
// Example: 10,000 USDC borrowed, 2,000 repaid, current debt 8,040 → interest 40. At a 5 % drawn rate and a 20 %
// risk premium, 8,040 of debt projects 8,040 × 0.05 × 1.2 = 482.4 a year.

import { RAY, marketBorrowRateRay, rayToAprPct, rayToApyPct } from "@avana/services-common/views";
import type { Values } from "./charts.ts";
import type { PoolBands } from "./poolBands.ts";
import { type PoolPricing, lpFeeAprPct } from "./windows.ts";

export const YEAR_SECONDS = 365n * 86_400n;

const big = (x: string | bigint | undefined | null): bigint => (x === undefined || x === null ? 0n : typeof x === "bigint" ? x : BigInt(x));
const s = (x: bigint): string => x.toString(10);

// ---- Market shapes ---------------------------------------------------------------------------------------------

/** How a Loop pool prices swaps (always a dynamic fee): Uniswap Labs' StablePair fee or VolatilePair fee. */
export type LoopFeeType = "stable" | "volatile";

export interface LoopBorrowRate {
  readonly reserveId: string;
  readonly asset: string | null;
  readonly symbol: string | null;
  /** The market's borrow rate on the reserve (drawn rate with the market's collateral risk premium), as an APY. */
  readonly borrowApyPct: number;
}

/** One row of the Loop markets list. */
export interface LoopMarketRow {
  readonly chainId: number;
  readonly integrationId: number;
  readonly marketId: string;
  readonly slug: string;
  readonly name: string;
  readonly kind: "full-range" | "custom-range";
  readonly active: boolean;
  /** The Uniswap v4 PoolId and its hook (LoopHook). */
  readonly poolId: string;
  readonly hook: string;
  readonly pair: { readonly tokens: readonly [string, string]; readonly symbols: readonly [string, string]; readonly decimals: readonly [number, number] };
  readonly feeType: LoopFeeType;
  readonly tvlUsd: number;
  /** LP fee APR of the market's band over the last 24 h, swap fees only (donations excluded). */
  readonly swapFeeAprPct: number;
  /** Donations to the pool over the last 24 h in USD: one-off, never part of the APR. */
  readonly donations24hUsd: number;
  readonly borrow: readonly LoopBorrowRate[];
  /** The lowest borrow APY among the market's debt reserves; null without one. */
  readonly borrowApyPct: number | null;
  readonly maxLtvPct: number;
  readonly band: { readonly lower: number; readonly upper: number };
}

/** The Market detail page: the list row and what only the page shows. */
export interface LoopMarketDetail extends LoopMarketRow {
  /** The pool's StablePair or VolatilePair configuration as the hook emitted it (decimal strings, by field name). */
  readonly feeConfig: Readonly<Record<string, string>>;
  readonly swapFeeApr30dPct: number;
  readonly donations30dUsd: number;
  /** Donations of the last 30 days whose share of some pledged NFT could not be verified. */
  readonly donatesUnverified30d: number;
  readonly recentExecutions: readonly LoopExecution[];
  /** The pool's current price and tick, and per band market its pledged positions, TVL and range (lib/poolBands.ts). */
  readonly bands: PoolBands;
}

// ---- Position shapes -------------------------------------------------------------------------------------------

export type LoopExecutionKind = "loop" | "deleverage" | "close";

/** One loop or unwind execution of an NFT, from its event (the hook's totals). */
export interface LoopExecution {
  readonly kind: LoopExecutionKind;
  readonly txHash: string;
  readonly blockNumber: string;
  readonly at: number;
  /** The wallet the executor ran for; absent on rows imported before it was stored. */
  readonly wallet?: string;
  /** The debt reserve (on the market's Spoke) borrowed or repaid; absent on rows imported before it was stored. */
  readonly reserveId?: string;
  /** `loop.market` only: `borrowed` (a loop) or `repaid` (an unwind) in USD at the debt reserve's current price. */
  readonly amountUsd?: number;
  /** `loop.market` only: the debt reserve's token symbol and decimals, which `borrowed` and `repaid` are in. */
  readonly debtSymbol?: string;
  readonly debtDecimals?: number;
  /** Signed: liquidity added by a loop, removed (negative) by an unwind. */
  readonly liquidityDelta: string;
  readonly borrowed: string;
  readonly repaid: string;
  readonly swappedIn: string;
  readonly swappedOut: string;
  readonly refundedDebtToken: string;
  readonly refundedOtherToken: string;
  readonly finalDebt: string;
  /** WAD; null when the account has no debt left. */
  readonly healthFactorWad: string | null;
  /** An unwind's flash-loan premium in the debt token (one-time cost); absent for a loop. */
  readonly flashPremium?: string;
}

/** A position's log-derived ledger (no live reads). */
export interface LoopLedger {
  readonly collected: readonly [string, string];
  /** Verified donation shares (indexer `nft` series). */
  readonly donations: readonly [string, string];
  readonly donatesUnverified: number;
  readonly executionCosts: { readonly swapFees: readonly [string, string]; readonly gasWei: string };
  readonly loops: number;
  readonly unwinds: number;
  /** Per debt reserve of the position's account. */
  readonly debt: readonly { readonly reserveId: string; readonly borrowed: string; readonly repaid: string }[];
  readonly deficitReported: boolean;
  readonly riskPremiumBps: number;
}

/** What the app reads on chain and passes in. Missing fields count as 0. */
export interface LoopLive {
  readonly held?: readonly [string, string];
  readonly uncollected?: readonly [string, string];
  /** Held + uncollected fees when the ledger starts (e.g. at the pledge); 0 when unknown. */
  readonly baseline?: readonly [string, string];
  readonly debts?: readonly { readonly reserveId: string; readonly debt: string }[];
}

export interface LoopInterest {
  readonly reserveId: string;
  readonly currentDebt: string;
  /** current debt − (Σ borrowed − Σ repaid); null after a reported deficit. */
  readonly accrued: string | null;
  /** Projected interest over a year at the current rate; null without a drawn rate. */
  readonly projectedPerYear: string | null;
  readonly projectedApyPct: number | null;
}

export interface LoopCashflow {
  readonly swapFeesEarned: readonly [string, string];
  readonly donationsReceived: readonly [string, string];
  readonly borrowInterest: readonly LoopInterest[];
  readonly executionCosts: { readonly swapFees: readonly [string, string]; readonly gasWei: string };
}

// ---- Arithmetic ------------------------------------------------------------------------------------------------

/** Interest accrued on a reserve: current debt − (Σ borrowed − Σ repaid). */
export function accruedInterest(currentDebt: bigint, borrowed: bigint, repaid: bigint): bigint {
  return currentDebt - (borrowed - repaid);
}

/** The account's rate on a reserve: drawn rate × (1 + risk premium), RAY. */
export function accountRateRay(drawnRateRay: string | bigint, riskPremiumBps: number): bigint {
  return marketBorrowRateRay(drawnRateRay, riskPremiumBps);
}

/** Interest `debt` accrues over `seconds` at the account's rate, linear (rounded down). */
export function projectedInterest(debt: bigint, drawnRateRay: string | bigint, riskPremiumBps: number, seconds: bigint = YEAR_SECONDS): bigint {
  if (debt <= 0n || seconds <= 0n) return 0n;
  return (debt * accountRateRay(drawnRateRay, riskPremiumBps) * seconds) / (RAY * YEAR_SECONDS);
}

/** Swap fees earned in one token: Δ(held + uncollected) + Σ collected − verified donations. */
export function swapFeesEarned(a: { held: bigint; uncollected: bigint; baseline: bigint; collected: bigint; verifiedDonations: bigint }): bigint {
  return a.held + a.uncollected - a.baseline + a.collected - a.verifiedDonations;
}

/** The cashflow of one position from its ledger, the live reads and each reserve's drawn rate. */
export function loopCashflow(ledger: LoopLedger, live: LoopLive, drawnRateRay: (reserveId: string) => string | null): LoopCashflow {
  const side = (i: 0 | 1) =>
    s(swapFeesEarned({
      held: big(live.held?.[i]),
      uncollected: big(live.uncollected?.[i]),
      baseline: big(live.baseline?.[i]),
      collected: big(ledger.collected[i]),
      verifiedDonations: big(ledger.donations[i]),
    }));
  const reserves = new Set([...ledger.debt.map((d) => d.reserveId), ...(live.debts ?? []).map((d) => d.reserveId)]);
  const borrowInterest = [...reserves].sort().map((reserveId): LoopInterest => {
    const sums = ledger.debt.find((d) => d.reserveId === reserveId);
    const debt = big(live.debts?.find((d) => d.reserveId === reserveId)?.debt);
    const rate = drawnRateRay(reserveId);
    // Live debt with no net borrow in the ledger yet: the indexed history (finalized blocks only) is behind the live
    // read, so the interest is unknown, not the whole debt (anvil showed "Borrow interest $8,654.87" right after a
    // loop that borrowed $8,654.87, AN-10).
    const behind = debt > 0n && big(sums?.borrowed) - big(sums?.repaid) <= 0n;
    return {
      reserveId,
      currentDebt: s(debt),
      accrued: ledger.deficitReported || behind ? null : s(accruedInterest(debt, big(sums?.borrowed), big(sums?.repaid))),
      projectedPerYear: rate === null ? null : s(projectedInterest(debt, rate, ledger.riskPremiumBps)),
      projectedApyPct: rate === null ? null : rayToApyPct(accountRateRay(rate, ledger.riskPremiumBps)),
    };
  });
  return { swapFeesEarned: [side(0), side(1)], donationsReceived: ledger.donations, borrowInterest, executionCosts: ledger.executionCosts };
}

// ---- Ledgers from stored logs ----------------------------------------------------------------------------------

/** One stored Spoke log of an account (convex/schema.ts `accountDebtEvents`). */
export interface DebtEvent {
  readonly kind: "borrow" | "repay" | "liquidation" | "deficit" | "premium";
  readonly reserveId?: string;
  readonly amount?: string;
  readonly riskPremiumBps?: number;
  readonly blockNumber: string;
  readonly logIndex: number;
}

/** Σ borrowed and Σ repaid per reserve, the last risk premium and whether a deficit was reported, in log order. */
export function foldDebt(events: readonly DebtEvent[]): Pick<LoopLedger, "debt" | "deficitReported" | "riskPremiumBps"> {
  const ordered = [...events].sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : BigInt(a.blockNumber) < BigInt(b.blockNumber) ? -1 : 1));
  const sums = new Map<string, { borrowed: bigint; repaid: bigint }>();
  let deficitReported = false;
  let riskPremiumBps = 0;
  for (const e of ordered) {
    if (e.kind === "premium") riskPremiumBps = e.riskPremiumBps ?? 0;
    else if (e.kind === "deficit") deficitReported = true;
    else if (e.reserveId !== undefined) {
      const row = sums.get(e.reserveId) ?? { borrowed: 0n, repaid: 0n };
      if (e.kind === "borrow") row.borrowed += big(e.amount);
      else row.repaid += big(e.amount);
      sums.set(e.reserveId, row);
    }
  }
  const debt = [...sums.entries()].sort(([a], [b]) => (BigInt(a) < BigInt(b) ? -1 : 1)).map(([reserveId, r]) => ({ reserveId, borrowed: s(r.borrowed), repaid: s(r.repaid) }));
  return { debt, deficitReported, riskPremiumBps };
}

/** Sums of the `nft` series buckets (daily) of one position. */
export function foldNftSeries(buckets: Iterable<Readonly<Record<string, string>>>): Pick<LoopLedger, "donations" | "donatesUnverified" | "executionCosts" | "loops" | "unwinds"> {
  const t: Record<string, bigint> = {};
  for (const v of buckets) for (const [k, x] of Object.entries(v)) t[k] = (t[k] ?? 0n) + big(x);
  const g = (k: string) => t[k] ?? 0n;
  return {
    donations: [s(g("donations0")), s(g("donations1"))],
    donatesUnverified: Number(g("donatesUnverified")),
    executionCosts: { swapFees: [s(g("executionSwapFees0")), s(g("executionSwapFees1"))], gasWei: s(g("executionGasWei")) },
    loops: Number(g("loops")),
    unwinds: Number(g("unwinds")),
  };
}

/** USD value of a pair of base-unit amounts. */
export function pairUsd(amounts: readonly [bigint, bigint], decimals: readonly [number, number], priceUsd: readonly [number, number]): number {
  return (Number(amounts[0]) / 10 ** decimals[0]) * priceUsd[0] + (Number(amounts[1]) / 10 ** decimals[1]) * priceUsd[1];
}

// ---- Rate history ----------------------------------------------------------------------------------------------

/**
 * One point of a Loop market's rate history: the band's swap-fee APR over the 24 h before `t` (the same window and
 * formula as the list row's `swapFeeAprPct`) and the market's borrow APR on the debt reserve at `t` (the Hub's drawn
 * rate with the market's collateral risk, as the Borrow page shows it). The web app combines them into net APY.
 */
export interface LoopRatePoint {
  readonly t: number;
  readonly swapFeeAprPct: number;
  readonly borrowAprPct: number;
}

/** One market's rate history, keyed by its band slug and debt reserve. */
export interface LoopRateHistory {
  readonly slug: string;
  readonly reserveId: string;
  readonly points: readonly LoopRatePoint[];
}

const FEE_WINDOW = 86_400;

/** The latest bucket strictly before `t` that carries `metric`. */
function lastBefore(buckets: ReadonlyMap<number, Values>, t: number, metric: string): Values | undefined {
  let best: number | undefined;
  for (const [start, v] of buckets) if (start < t && v[metric] !== undefined && (best === undefined || start > best)) best = start;
  return best === undefined ? undefined : buckets.get(best);
}

/**
 * Rate points every `step` seconds from `from` up to (not including) `now`, read from the stored hourly series of the
 * pool (`pool`) and of the debt's Hub asset (`debt`). A point is emitted only where both series are known: the pool has
 * a swap state and buckets back to the start of its 24 h window, and the Hub asset has a drawn rate. Nothing is filled
 * in where the series are missing. Prices are the current ones (`pricing`).
 * With `partialWindow` (a pool listed less than 24 h before `t`, as on a new chain) a point needs only some pool history
 * before it, and its swap-fee APR annualizes the fees of the hours it has.
 */
export function loopRateHistory(input: {
  readonly pool: ReadonlyMap<number, Values>;
  readonly debt: ReadonlyMap<number, Values>;
  readonly band: { readonly tickLower: number; readonly tickUpper: number };
  readonly pricing: PoolPricing | null;
  readonly collateralRiskBps: number;
  readonly from: number;
  readonly now: number;
  readonly step: number;
  readonly partialWindow?: boolean;
}): LoopRatePoint[] {
  const { pool, debt, band, pricing, collateralRiskBps, from, now, step, partialWindow = false } = input;
  if (!pricing || step <= 0) return [];
  const firstPool = Math.min(...pool.keys());
  const out: LoopRatePoint[] = [];
  for (let t = from; t < now; t += step) {
    // The seconds of fee history behind `t`: the full window, or with `partialWindow` whatever the pool has.
    const covered = Math.min(FEE_WINDOW, t - firstPool);
    if (partialWindow ? !(covered > 0) : !(covered >= FEE_WINDOW)) continue;
    const state = lastBefore(pool, t, "sqrtPriceX96");
    const rate = lastBefore(debt, t, "drawnRateRay");
    if (!state?.sqrtPriceX96 || rate?.drawnRateRay === undefined) continue;
    const inWindow = [...pool.entries()].filter(([start]) => start >= t - FEE_WINDOW && start < t).map(([, v]) => v);
    out.push({
      t,
      swapFeeAprPct: lpFeeAprPct(inWindow, covered / FEE_WINDOW, { sqrtPriceX96: state.sqrtPriceX96, tickLower: band.tickLower, tickUpper: band.tickUpper }, pricing),
      borrowAprPct: rayToAprPct(marketBorrowRateRay(rate.drawnRateRay, collateralRiskBps)),
    });
  }
  return out;
}
