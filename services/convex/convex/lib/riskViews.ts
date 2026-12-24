// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Risk parameters, the market risk premium card, liquidation activity and cashflow, each for the scope its page
// owns: a supply market shows supply cap, reserve factor and draw caps (no collateral parameters); a
// debt reserve shows its Spoke's draw cap and price status; a collateral market shows its collateral factor, bonus,
// collateral risk and caps.

import { type HubAssetRow, type HubAssetSpokeRow, type MarketRow, type SpokeReserveRow, MAX_SPOKE_CAP, bpsToPct, capRoom, marketBorrowRateRay, rayToApyPct, rayToAprPct, spokeHeadroom, tokens } from "@avana/services-common/views";
import { compactUsd, liquidationBonusBps, pct } from "./format.ts";
import { riskPremiumApyPct } from "./pages.ts";
import type { LiquidationRisk, PageRisk, RiskAssessment, RiskLevel, RiskParameters } from "./uiTypes.ts";

/** The vault-token reserve's state on its Spoke: a depegged Stable or Correlated market is frozen (depeg = freeze). */
const reserveState = (m: Pick<MarketRow, "paused" | "frozen">) => (m.paused ? "Paused" : m.frozen ? "Frozen" : "Open");
const priceLabel = (m: Pick<MarketRow, "priceAvailable">) => (m.priceAvailable ? "Live" : "Unpriced");
const cap = (whole: string) => (BigInt(whole) === MAX_SPOKE_CAP ? "Unlimited" : Number(whole).toLocaleString("en-US"));
const wadHf = (v: string) => (Number(BigInt(v)) / 1e18).toFixed(2);

/**
 * The detail pages' Risk Parameters grid has eight slots with these ids on every page type. Each page fills the slots
 * that mean something for its scope and leaves the rest out (the app shows "—"); its own extra rows follow the slots.
 */
export const RISK_SLOTS = ["collateralFactor", "collateralRisk", "depositCapacity", "liquidationPenalty", "borrowCapacity", "targetHealthFactor", "liquidationThreshold", "oracle"] as const;
export type RiskSlot = (typeof RISK_SLOTS)[number];

export function lendRiskParameters(slug: string, asset: HubAssetRow, slices: readonly HubAssetSpokeRow[], symbol: string): RiskParameters {
  // A Hub asset may have several Lend Spokes: the supply cap is theirs together, unlimited if any one is.
  const lends = slices.filter((s) => s.kind === "lend");
  const supplyCap = lends.some((s) => BigInt(s.addCap) === MAX_SPOKE_CAP) ? MAX_SPOKE_CAP.toString() : lends.reduce((acc, s) => acc + BigInt(s.addCap), 0n).toString();
  const cdps = slices.filter((s) => s.kind === "cdp");
  const drawCaps = cdps.reduce((acc, s) => acc + BigInt(s.drawCap), 0n);
  const borrowCap = cdps.some((s) => BigInt(s.drawCap) === MAX_SPOKE_CAP) ? MAX_SPOKE_CAP.toString() : drawCaps.toString();
  const status = (r: { paused: boolean; frozen: boolean }) => (r.paused ? "Paused" : r.frozen ? "Frozen" : "Active");
  const p = (id: string, label: string, value: string, description?: string) => ({ id, label, value, ...(description ? { description } : {}) });
  return {
    slug,
    kind: "lend",
    parameters: [
      p("depositCapacity", "Deposit capacity", lends.length > 0 ? `${cap(supplyCap)} ${symbol}` : "—", "Most the Lend Spokes accept together on this Hub asset."),
      p("borrowCapacity", "Borrow capacity", cdps.length > 0 ? `${cap(borrowCap)} ${symbol}` : "—", "Most the CDP Spokes may draw together: the sum of their draw caps on this Hub asset."),
      p("oracle", "Oracle source", "Aave oracle", "Aave V4's price for the asset, read by the Hub and the Spokes."),
      p("supplyCap", "Supply cap", lends.length > 0 ? `${cap(supplyCap)} ${symbol}` : "—", "Most the Lend Spokes accept together on this Hub asset."),
      p("reserveFactor", "Reserve factor", pct(bpsToPct(asset.liquidityFeeBps)), "Share of interest kept by the Hub as fees."),
      p("drawCaps", "Draw caps (all CDP Spokes)", `${drawCaps.toLocaleString("en-US")} ${symbol}`),
      p("status", asset.lendReserves.length > 1 ? "Lend reserves" : "Lend reserve", asset.lendReserves.map(status).join(", ")),
    ],
    updatedAt: asset.timestamp * 1000,
    source: "chain",
  };
}

/**
 * Whether a debt reserve's price is a fixed $1.00: flagged fixed (GHO) and its oracle answering exactly $1. On Sepolia
 * GHO is flagged but its source is Chainlink's GHO / USD feed ($0.99964181, the price health factors use), so the page
 * said "Fixed" beside a $0.999642 price (23 Dec): it shows the oracle's price instead.
 */
export const isFixedDebtPrice = (reserve: Pick<SpokeReserveRow, "fixedPrice" | "debtPrice">) => reserve.fixedPrice && BigInt(reserve.debtPrice) === 100_000_000n;

export function assetRiskParameters(slug: string, reserve: SpokeReserveRow, slice: HubAssetSpokeRow, asset: HubAssetRow, symbol: string): RiskParameters {
  const fixed = isFixedDebtPrice(reserve);
  const room = capRoom(slice, asset.decimals);
  const capWhole = BigInt(slice.drawCap);
  const used = capWhole === MAX_SPOKE_CAP || capWhole === 0n ? null : Number(((BigInt(slice.owed) + BigInt(slice.deficit)) * 10_000n) / (capWhole * 10n ** BigInt(asset.decimals))) / 100;
  return {
    slug,
    kind: "asset",
    parameters: [
      { id: "borrowCapacity", label: "Borrow capacity", value: `${cap(slice.drawCap)} ${symbol}`, description: "This Spoke's draw cap on the Hub asset." },
      { id: "oracle", label: "Oracle source", value: fixed ? "Fixed price" : "Aave oracle", description: "Price of the debt asset used in health factors." },
      { id: "drawCap", label: "Draw cap (this Spoke)", value: `${cap(slice.drawCap)} ${symbol}` },
      { id: "capUsed", label: "Cap used", value: used === null ? "—" : pct(used), description: "Owed plus reported deficit over the draw cap." },
      { id: "headroom", label: "Available to borrow", value: `${tokens(spokeHeadroom(slice, asset), asset.decimals).toLocaleString("en-US")} ${symbol}`, description: "The smaller of the cap room and the Hub's liquidity." },
      { id: "capRoom", label: "Cap room", value: room === null ? "Unlimited" : `${tokens(room, asset.decimals).toLocaleString("en-US")} ${symbol}` },
      { id: "deficit", label: "Reported deficit", value: `${tokens(slice.deficit, asset.decimals).toLocaleString("en-US")} ${symbol}` },
      { id: "debtPrice", label: "Debt price", value: fixed ? "Fixed" : `$${(Number(BigInt(reserve.debtPrice)) / 1e8).toFixed(4)}` },
      { id: "status", label: "Reserve", value: reserve.paused ? "Paused" : reserve.frozen ? "Frozen" : reserve.borrowable ? "Borrowable" : "Not borrowable" },
    ],
    updatedAt: Date.now(),
    source: "chain",
  };
}

/**
 * Liquidation bonus range from Aave V4's 10,000-based `maxLiquidationBonus`: the bonus scales from
 * `(maxBonus − 100 %) × bonusFactor` near HF 1 to `maxBonus − 100 %` at the max-bonus HF.
 */
export function liquidationPenaltyRange(maxLiquidationBonus: number, bonusFactorBps: number | null): string {
  const max = liquidationBonusBps(maxLiquidationBonus);
  if (bonusFactorBps === null) return pct(bpsToPct(max));
  const min = Math.floor((max * bonusFactorBps) / 10_000);
  return min === max ? pct(bpsToPct(max)) : `${pct(bpsToPct(min))} – ${pct(bpsToPct(max))}`;
}

/** The most the market's borrowers may draw in USD (its assets' draw caps together); null when one has no cap. */
export type BorrowCapUsd = number | null;

export function poolRiskParameters(slug: string, market: MarketRow, headRateRay: string | null, borrowCapUsd: BorrowCapUsd = null): RiskParameters {
  const liq = market.liquidation;
  const band = market.kind === "full-range" ? "Full range" : `Custom range, ticks ${market.bandLower} to ${market.bandUpper}`;
  return {
    slug,
    kind: "pool",
    parameters: [
      { id: "collateralFactor", label: "Collateral factor", value: pct(bpsToPct(market.collateralFactorBps)), description: "Aave V4 liquidates below a health factor of 1.00 computed with this factor." },
      { id: "collateralRisk", label: "Collateral risk", value: pct(bpsToPct(market.collateralRiskBps)), description: "Borrowers of this market pay the base rate × (1 + this premium)." },
      { id: "range", label: "Market", value: band, description: "Each pool has a Full range and a Custom range market; a position goes to the one whose band it fits, and a band is fixed for life." },
      { id: "ltv", label: "LTV", value: pct(bpsToPct(market.ltvBps)), description: "The same for both markets of the pool." },
      { id: "liquidationPenalty", label: "Liquidation penalty", value: liquidationPenaltyRange(market.maxLiquidationBonusBps, liq?.liquidationBonusFactorBps ?? null), description: "Bonus a liquidator receives, from near a health factor of 1.00 to the max-bonus health factor." },
      ...(borrowCapUsd !== null ? [{ id: "borrowCapacity", label: "Borrow capacity", value: compactUsd(borrowCapUsd), description: "Most this market's borrowers may draw together: the draw caps of the assets it can borrow." }] : []),
      ...(liq ? [{ id: "targetHealthFactor", label: "Target health factor", value: wadHf(liq.targetHealthFactorWad) }] : []),
      // Aave V4 liquidates below health factor 1 computed with the collateral factor: it is the liquidation threshold.
      { id: "liquidationThreshold", label: "Liquidation threshold", value: pct(bpsToPct(market.collateralFactorBps)) },
      { id: "oracle", label: "Oracle source", value: `Avana LP oracle ${market.lpOracle.slice(0, 6)}…${market.lpOracle.slice(-4)}`, description: "Prices the vault token from Aave V4's own prices of the pool tokens, at the floor of its band." },
      { id: "maxBonus", label: "Max liquidation bonus", value: pct(bpsToPct(liquidationBonusBps(market.maxLiquidationBonusBps))) },
      ...(headRateRay ? [{ id: "borrowRate", label: "Borrow APY", value: pct(rayToApyPct(marketBorrowRateRay(headRateRay, market.collateralRiskBps))) }] : []),
      { id: "liquidationFee", label: "Liquidation fee", value: pct(bpsToPct(market.liquidationFeeBps)), description: "Share of the bonus kept by the protocol." },
      { id: "price", label: "Vault token price", value: `$${(Number(BigInt(market.acceptedPrice)) / 1e8).toFixed(4)} (${priceLabel(market)})` },
      { id: "reserve", label: "Market state", value: reserveState(market), description: "A Stable or Correlated market that depegs by more than 1 % is frozen." },
    ],
    updatedAt: Date.now(),
    source: "chain",
  };
}

// Aave's scale (collateral risk as % of the base rate): stables and ETH LSTs low, blue chips moderate, governance high.
const level = (bps: number): RiskLevel => (bps < 2_000 ? "low" : bps < 3_000 ? "moderate" : bps < 4_000 ? "elevated" : "high");

const LEVEL_RANK: Readonly<Record<RiskLevel, number>> = { low: 0, moderate: 1, elevated: 2, high: 3 };

/**
 * The gauge's 0-100 score of a premium on the same scale as `level`: 50 bps a point, so Low ends at 40, Moderate at 60,
 * Elevated at 80 (a 12% premium read "60/100" beside "Low", and 50% read "100/100", on the old 20-bps scale).
 */
export const premiumScore = (bps: number): number => Math.min(100, Math.max(0, Math.round(bps / 50)));
const worst = (levels: readonly RiskLevel[]): RiskLevel => levels.reduce<RiskLevel>((acc, l) => (LEVEL_RANK[l] > LEVEL_RANK[acc] ? l : acc), "low");

/** The factors of a page's listed risk text as card rows, with the share of the premium the listing gives each (else 0). */
const factorRows = (risk: PageRisk) => risk.factors.map((x) => ({ id: x.id, label: x.label, bps: x.bps ?? 0, level: x.level, description: x.text }));

/**
 * The risk card of a Lend or Borrow asset page, from the risk text its listing published (metadata version 2). The
 * level is the worst rated factor; without listed risk text the card stays hidden (null).
 */
export function contentRiskAssessment(risk: PageRisk | undefined, headline: string): RiskAssessment | null {
  if (!risk) return null;
  const lvl = worst(risk.factors.map((x) => x.level));
  return { premiumBps: 0, level: lvl, score: LEVEL_RANK[lvl] * 25 + 10, headline, summary: risk.summary, breakdown: factorRows(risk), metrics: [] };
}

/**
 * The collateral premiums a Borrow asset's borrowers pay: the `collateralRisk` of every market whose CDP Spoke lists the
 * asset as borrowable on the same Hub. Null when no market can borrow it.
 */
export function debtPremiumRange(
  reserve: { chainId: number; hub: string; assetId: string },
  reserves: readonly SpokeReserveRow[],
  markets: readonly MarketRow[],
): { min: number; max: number } | null {
  const spokes = new Set(
    reserves.filter((r) => r.chainId === reserve.chainId && r.hub === reserve.hub && r.assetId === reserve.assetId && r.borrowable).map((r) => r.spoke),
  );
  const bps = markets.filter((m) => m.chainId === reserve.chainId && spokes.has(m.spoke)).map((m) => m.collateralRiskBps);
  return bps.length > 0 ? { min: Math.min(...bps), max: Math.max(...bps) } : null;
}

/**
 * The premiums a Spoke's own Borrow asset page reads: its Spoke's markets, the same markets as its Risk Module's premium
 * row (`riskModule` assetFactors). The Hub-wide range read 10–50% above a 10–12% row (22 Dec QA). Null with none.
 */
export function spokePremiumRange(reserve: { chainId: number; spoke: string }, markets: readonly MarketRow[]): { min: number; max: number } | null {
  const bps = markets.filter((m) => m.chainId === reserve.chainId && m.spoke === reserve.spoke).map((m) => m.collateralRiskBps);
  return bps.length > 0 ? { min: Math.min(...bps), max: Math.max(...bps) } : null;
}

const pctRange = (r: { min: number; max: number }) => (r.min === r.max ? pct(bpsToPct(r.min)) : `${pct(bpsToPct(r.min))}–${pct(bpsToPct(r.max))}`);

/** A Borrow asset page's premium card: the premiums of the markets that can borrow it, one value when they all match. */
export function debtRiskAssessment(range: { min: number; max: number }, symbol: string, risk?: PageRisk): RiskAssessment {
  const lvl = level(range.max);
  return {
    premiumBps: range.min,
    ...(range.max !== range.min ? { premiumMaxBps: range.max } : {}),
    premiumBasis: "baseRate",
    level: lvl,
    score: premiumScore(range.max),
    headline: `${pctRange(range)} collateral risk premium`,
    summary: risk?.summary ?? `Borrowers of ${symbol} pay the Hub's base rate plus their collateral's premium (${pctRange(range)}), set by the Aave DAO for each collateral.`,
    breakdown: [
      { id: "collateralRisk", label: "Collateral risk (% of base rate)", bps: range.max, level: lvl, description: "Aave V4 collateral risk of the markets that can borrow this asset: a borrower pays the base rate × (1 + their collateral's premium)." },
      ...(risk ? factorRows(risk) : []),
    ],
    metrics: [],
  };
}

type PremiumYieldInput = Pick<HubAssetRow, "drawnRateRay" | "drawn" | "added" | "liquidityFeeBps" | "supplyRateRay">;

/**
 * The part of a Lend asset's supply APY paid by borrowers' collateral premiums, in basis points: the green "+X%" the
 * Earn list and Key Statistics show (`riskPremiumApyPct`, the stored supply APY less its drawn-only part). It read the
 * accrued `premium` before, $0 on Sepolia right after the borrowers' refresh, so the Risk Module said "0.00%" beside
 * "+0.55%" (23 Dec).
 */
export function lendPremiumYieldBps(a: PremiumYieldInput): number {
  if (BigInt(a.added) === 0n) return 0;
  return Math.round(riskPremiumApyPct(a) * 100);
}

/** A Lend asset page's premium card: the yield lenders earn above the base rate from borrowers' collateral premiums. */
export function lendRiskAssessment(a: PremiumYieldInput, symbol: string, risk?: PageRisk): RiskAssessment {
  const bps = lendPremiumYieldBps(a);
  const listed = risk ? factorRows(risk) : [];
  const lvl = listed.length > 0 ? worst(listed.map((x) => x.level)) : level(bps);
  return {
    premiumBps: bps,
    level: lvl,
    score: LEVEL_RANK[lvl] * 25 + 10,
    headline: `${pct(bpsToPct(bps))} premium yield`,
    summary: risk?.summary ?? `${symbol} lenders earn ${pct(bpsToPct(bps))} a year above the base rate from the premiums borrowers pay for their collateral.`,
    breakdown: [{ id: "premiumYield", label: "Premium yield", bps, level: level(bps), description: "The part of the supply APY paid by borrowers' collateral premiums." }, ...listed],
    metrics: [],
  };
}

/**
 * What a collateral premium costs a borrower: the base rate × (1 + premium), so the extra APY points are the base rate ×
 * premium (with today's base rate when known).
 */
export function collateralRiskDescription(bps: number, baseRateRay?: string | null): string {
  const factor = `×${(1 + bps / 10_000).toFixed(2)}`;
  if (!baseRateRay) return `Aave V4 collateral risk of the market's vault-token reserve: borrowers pay the base rate ${factor}.`;
  const basePct = rayToAprPct(baseRateRay);
  const extra = rayToAprPct(marketBorrowRateRay(baseRateRay, bps)) - basePct;
  return `Aave V4 collateral risk of the market's vault-token reserve: borrowers pay the base rate ${factor}, ${extra.toFixed(2)} extra APY points at today's ${pct(basePct)} base rate.`;
}

/** The pool page's premium card: the market's `collateralRisk`, the one premium every borrower of it pays. */
export function poolRiskAssessment(market: MarketRow, risk?: PageRisk, baseRateRay?: string | null): RiskAssessment {
  const bps = market.collateralRiskBps;
  const listed = risk ? factorRows(risk) : [];
  // When the listing splits the premium over its factors, the factors are the breakdown; else the premium is one row.
  const split = risk?.factors.some((x) => x.bps !== undefined) ?? false;
  const premiumRow = { id: "collateralRisk", label: "Collateral risk (% of base rate)", bps, level: level(bps), description: collateralRiskDescription(bps, baseRateRay) };
  return {
    premiumBps: bps,
    premiumBasis: "baseRate",
    level: level(bps),
    score: premiumScore(bps),
    headline: `${pct(bpsToPct(bps))} collateral risk premium`,
    summary: risk?.summary ?? `Every borrower against this market pays the Hub's base rate plus ${pct(bpsToPct(bps))} of it, set by the Aave DAO for this collateral.`,
    breakdown: split ? listed : [premiumRow, ...listed],
    metrics: [
      { id: "cf", label: "Collateral factor", value: pct(bpsToPct(market.collateralFactorBps)) },
      { id: "bonus", label: "Max liquidation bonus", value: pct(bpsToPct(liquidationBonusBps(market.maxLiquidationBonusBps))) },
    ],
  };
}

export interface LiquidationWindow {
  readonly liquidations: number;
  readonly collateralSeizedUsd: number;
  readonly debtRepaidUsd: number;
  readonly badDebtUsd: number;
}

export interface AtRisk {
  readonly collateralAtRiskUsd: number;
  readonly walletsAtRisk: number;
}

/** Health factor of an account from its sampled collateral and debt value: collateral × CF / debt. */
export function sampledHealthFactor(collateralUsd8: bigint, debtUsd8: bigint, collateralFactorBps: number): number | null {
  if (debtUsd8 === 0n) return null;
  return Number((collateralUsd8 * BigInt(collateralFactorBps) * 10_000n) / (debtUsd8 * 10_000n)) / 10_000;
}

/** Accounts below the 1.10 band at the last daily sample. */
export function atRisk(positions: readonly { collateralUsd8: string; debtUsd8: string }[], collateralFactorBps: number, band = 1.1): AtRisk {
  let collateralAtRiskUsd = 0;
  let walletsAtRisk = 0;
  for (const p of positions) {
    const hf = sampledHealthFactor(BigInt(p.collateralUsd8), BigInt(p.debtUsd8), collateralFactorBps);
    if (hf !== null && hf < band) {
      walletsAtRisk += 1;
      collateralAtRiskUsd += Number(BigInt(p.collateralUsd8)) / 1e8;
    }
  }
  return { collateralAtRiskUsd, walletsAtRisk };
}

export function liquidationRisk(slug: string, day: string, last: LiquidationWindow & AtRisk, prior: LiquidationWindow & AtRisk): LiquidationRisk {
  const stat = (id: LiquidationRisk["stats"][number]["id"], label: string, curr: number, prev: number, format: "usd" | "number") => {
    const d = curr - prev;
    return { id, label, value: format === "usd" ? compactUsd(curr) : String(curr), deltaValue: d, deltaLabel: format === "usd" ? compactUsd(Math.abs(d)) : String(Math.abs(d)), goodDirection: "down" as const, format };
  };
  return {
    slug,
    day,
    stats: [
      stat("liquidations", "Liquidations (24h)", last.liquidations, prior.liquidations, "number"),
      stat("collateralSeized", "Collateral seized (24h)", last.collateralSeizedUsd, prior.collateralSeizedUsd, "usd"),
      stat("debtRepaid", "Debt repaid (24h)", last.debtRepaidUsd, prior.debtRepaidUsd, "usd"),
      stat("collateralAtRisk", "Collateral at risk", last.collateralAtRiskUsd, prior.collateralAtRiskUsd, "usd"),
      stat("walletsAtRisk", "Wallets at risk", last.walletsAtRisk, prior.walletsAtRisk, "number"),
      stat("badDebt", "Bad debt", last.badDebtUsd, prior.badDebtUsd, "usd"),
    ],
  };
}
