// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The shapes the web app's screens consume. They are the app's contract: field names, units (float USD, percent
// as 5.2 = 5.2 %, basis points, `YYYY-MM-DD` days, ISO times) and nullability stay as the screens expect.

export type PageScope = "lend" | "asset" | "pool";

export type Category = "stable" | "crypto" | "stock";

export interface Visual {
  readonly symbol: string;
  readonly shortLabel: string;
  readonly bgClassName: string;
  readonly textClassName: string;
  readonly iconUrl?: string;
}

export interface PageLinks {
  readonly website?: string;
  readonly x?: string;
  readonly docs?: string;
  readonly github?: string;
  readonly audits?: readonly { readonly label: string; readonly href: string }[];
}

/** A contract a market relies on, listed on its risk card: an AMM pool or factory, a price feed, its Hub or CDP Spoke. */
export interface RiskDependency {
  readonly kind: "amm" | "oracle" | "hub" | "spoke";
  readonly label: string;
  readonly address: string;
}

/**
 * The risk card's text (listing metadata version 2): a summary, the day the risk team reviewed it, the rated factors
 * behind it (each with its share of the premium in bps where the listing gives one) and the contracts it relies on.
 */
export interface PageRisk {
  readonly summary: string;
  readonly reviewedAt?: string;
  readonly factors: readonly { readonly id: string; readonly label: string; readonly level: RiskLevel; readonly text: string; readonly bps?: number }[];
  readonly dependencies?: readonly RiskDependency[];
}

export interface PageDisclosures {
  readonly borrow?: string;
  readonly lend?: string;
}

export interface PageContent {
  readonly slug: string;
  readonly name: string;
  readonly symbol?: string;
  readonly category?: Category;
  readonly venueLabel?: string;
  readonly iconUrl?: string;
  readonly description: string;
  readonly longText?: string;
  readonly stats: readonly { readonly label: string; readonly value: string; readonly href?: string }[];
  readonly history: readonly { readonly date: string; readonly title: string; readonly description?: string }[];
  readonly faqs: readonly { readonly question: string; readonly answer: string }[];
  readonly visuals?: readonly Visual[];
  readonly resources?: readonly { readonly label: string; readonly href: string }[];
  readonly links?: PageLinks;
  readonly risk?: PageRisk;
  readonly disclosures?: PageDisclosures;
}

export interface MarketSnapshotRow {
  readonly slug: string;
  readonly scope: PageScope;
  /** The page's readable address (lib/marketPaths.ts): `/earn/sepolia/usdc`, `/borrow/sepolia/collateral/uniswap-v3-stable/gho-usdc`. */
  readonly path?: string;
  readonly name: string;
  readonly symbol: string;
  readonly chainId: number;
  readonly venueLabel?: string;
  readonly category?: Category;
  readonly description?: string;
  readonly iconUrl?: string;
  readonly spokeId?: string;
  readonly spokeName?: string;
  readonly hubId?: string;
  readonly hubLabel?: string;
  readonly hubAssetKey?: string;
  readonly hubLiquidityUsd?: number;
  readonly feeTier?: string;
  readonly maxLtvPct?: number;
  readonly reserveFactorPct?: number;
  readonly rewardsApyPct?: number;
  readonly premiumBps?: number;
  readonly visuals?: readonly Visual[];
  readonly resources?: readonly { readonly label: string; readonly href: string }[];
  readonly suppliedUsd: number;
  readonly borrowedUsd: number;
  readonly availableUsd: number;
  readonly utilizationPct: number;
  readonly supplyApyPct: number;
  readonly riskPremiumApyPct?: number;
  readonly borrowAprPct: number;
  readonly tvlUsd: number;
  readonly volumeUsd: number;
  readonly feesUsd: number;
  readonly lpPriceUsd?: number;
  readonly assetPriceUsd?: number;
  readonly priceUpdatedAt?: number;
  /** The asset's oracle price read keeps failing: `assetPriceUsd` is 0 and the pages show "Price unavailable". */
  readonly priceUnavailable?: boolean;
  readonly liquidationThresholdPct?: number;
}

export interface QuickStat {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly delta: { readonly value: number; readonly direction: "up" | "down" | "flat"; readonly label: string };
}

export interface DaySeries {
  readonly id: string;
  readonly label: string;
  readonly points: readonly { readonly t: string; readonly v: number }[];
  readonly intradayPoints?: DaySeries["points"];
}

export type DetailTxKind = "supply" | "withdraw" | "borrow" | "repay" | "liquidation" | "rewards" | "open" | "add" | "reduce" | "close" | "interest" | "rebalance";

export interface DetailTxRow {
  readonly id: string;
  readonly at: string;
  readonly kind: DetailTxKind;
  readonly amountLabel: string;
  readonly amountUsd?: number;
  readonly tokenAmountLabel?: string;
  readonly token0AmountLabel?: string;
  readonly token1AmountLabel?: string;
  readonly tokenSymbol?: string;
  readonly tokenSymbolSecondary?: string;
  readonly walletLabel: string;
  readonly counterpartyLabel?: string;
  readonly txHashShort: string;
  readonly txHash?: string;
  readonly href?: string;
  /** The app's row origin flag; rows read from the chain are served as "seed". */
  readonly source: "wallet" | "seed";
}

export interface InterestRateModel {
  readonly slug: string;
  readonly optimalUtilizationPct: number;
  readonly slopeBelowOptimalPct: number;
  readonly slopeAboveOptimalPct: number;
  readonly baseBorrowRatePct: number;
  readonly utilizationPct: number;
  /** The Hub's base drawn rate; a market's premium is shown on the market, never here. */
  readonly borrowAprPct: number;
  readonly updatedAt: number;
  readonly source: "seed" | "chain";
}

export interface RiskParameters {
  readonly slug: string;
  readonly kind: PageScope;
  readonly parameters: readonly { readonly id: string; readonly label: string; readonly value: string; readonly description?: string }[];
  readonly updatedAt: number;
  readonly source: "seed" | "chain";
}

export type RiskLevel = "low" | "moderate" | "elevated" | "high";

export interface RiskAssessment {
  readonly premiumBps: number;
  readonly premiumMaxBps?: number;
  readonly premiumBasis?: "baseRate";
  readonly level: RiskLevel;
  readonly score: number;
  readonly headline: string;
  readonly summary: string;
  readonly breakdown: readonly { readonly id: string; readonly label: string; readonly bps: number; readonly level: RiskLevel; readonly description: string }[];
  readonly metrics: readonly { readonly id: string; readonly label: string; readonly value: string; readonly points?: number; readonly hint?: string }[];
  /** The Risk Module rows (lib/riskModule.ts); set by the detail hydration queries. */
  readonly factors?: readonly import("./riskModule.ts").RiskModuleFactor[];
}

export interface LiquidationRisk {
  readonly slug: string;
  readonly day: string;
  readonly stats: readonly {
    readonly id: "liquidations" | "collateralSeized" | "debtRepaid" | "collateralAtRisk" | "walletsAtRisk" | "badDebt";
    readonly label: string;
    readonly value: string;
    readonly deltaValue: number;
    readonly deltaLabel: string;
    readonly goodDirection: "down";
    readonly format: "usd" | "number";
  }[];
}

export interface AllocationRow {
  readonly id: string;
  readonly poolSlug: string;
  readonly poolName: string;
  readonly venueLabel: string;
  readonly sharePct: number;
  readonly valueUsd: number;
  readonly utilizationPct: number;
  readonly borrowAprPct: number;
  readonly tokenSymbols?: readonly string[];
}

export interface PoolBorrowable {
  readonly id: string;
  readonly name: string;
  readonly symbol: string;
  readonly borrowAprPct: number;
  readonly availableNow: number | null;
  readonly availableNowUsd: number | null;
  readonly moreFrom: string | null;
}

export interface ContractAddressRow {
  readonly slug: string;
  readonly salt: string;
  readonly address: string;
  readonly label: string;
  readonly href: string;
  readonly chain: string;
  readonly isSynthetic: false;
}

export interface ChangelogRow {
  readonly id: string;
  readonly parameter: string;
  readonly previous: string;
  readonly current: string;
  readonly date: string;
  readonly at?: number;
  readonly band?: string;
  readonly source: string;
  readonly executor: string;
  readonly category: string;
  readonly href?: string;
}

export interface HubTotals {
  readonly suppliedUsd: number;
  readonly borrowedUsd: number;
  readonly availableUsd: number;
  readonly utilizationPct: number;
}

export interface HubBreakdownRow extends HubTotals {
  readonly chainId: number;
  readonly hub: string;
  readonly slug: string;
  readonly label: string;
  readonly tier: number;
  readonly lendAssets: number;
}

export interface LendTokenTotals extends HubTotals {
  readonly chainId: number;
  readonly underlying: string;
  readonly symbol: string;
  readonly supplyApyPct: number;
  readonly hubs: readonly (HubTotals & { readonly hub: string; readonly label: string; readonly slug: string; readonly supplyApyPct: number; readonly borrowAprPct: number })[];
}

export interface LendTotals extends HubTotals {
  readonly hubCount: number;
  readonly byHub: readonly HubBreakdownRow[];
  readonly byToken: readonly LendTokenTotals[];
}

export interface HubSummary extends HubBreakdownRow {
  readonly recorded: boolean;
  readonly applicationState: number | null;
  readonly assetCount: number;
  readonly lendSpokes: readonly string[];
  readonly cdpSpokes: readonly string[];
  readonly blockNumber: string;
}
