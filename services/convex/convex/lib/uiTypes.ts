// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The shapes the web app's screens consume. They are the app's contract: field names, units (float USD, percent
// as 5.2 = 5.2 %, basis points, `YYYY-MM-DD` days, ISO times) and nullability stay as the screens expect.

/** Page kinds: `lend` = a Hub asset, `asset` = one CDP Spoke's debt reserve, `pool` = one collateral market. */
export type PageScope = "lend" | "asset" | "pool";

export type Category = "stable" | "crypto" | "stock";

export interface Visual {
  readonly symbol: string;
  readonly shortLabel: string;
  readonly bgClassName: string;
  readonly textClassName: string;
  readonly iconUrl?: string;
}

/** Project links of a page (listing metadata version 2). */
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
  /** e.g. "Uniswap v3 pool", "USDC / USD (primary)", "Avana Ethereum Hub". */
  readonly label: string;
  readonly address: string;
}

/**
 * The risk card's text (listing metadata version 2): a summary, the day the risk team reviewed it, the rated factors
 * behind it (each with its share of the premium in bps where the listing gives one) and the contracts it relies on.
 */
export interface PageRisk {
  readonly summary: string;
  /** `YYYY-MM-DD`. */
  readonly reviewedAt?: string;
  readonly factors: readonly { readonly id: string; readonly label: string; readonly level: RiskLevel; readonly text: string; readonly bps?: number }[];
  readonly dependencies?: readonly RiskDependency[];
}

/** A Hub page's risk disclosures, shown on every Borrow and Lend page of the Hub. */
export interface PageDisclosures {
  readonly borrow?: string;
  readonly lend?: string;
}

/** Editorial content of a page, from its listing metadata. */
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
  /** Hub entries only. */
  readonly disclosures?: PageDisclosures;
}

/** One row of the market lists and the detail headers (`markets.listMarketSnapshots`). */
export interface MarketSnapshotRow {
  readonly slug: string;
  readonly scope: PageScope;
  readonly name: string;
  readonly symbol: string;
  readonly chainId: number;
  readonly venueLabel?: string;
  readonly category?: Category;
  readonly description?: string;
  readonly iconUrl?: string;
  readonly spokeId?: string;
  /** The name of a Borrow pool's Spoke from the Spoke's listing entry, when it has one. */
  readonly spokeName?: string;
  /** The Hub of a Lend or Borrow asset row (its address) and the Hub's label: the same token on two Hubs is two rows. */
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
  /** Lend rows: the part of `supplyApyPct` paid by borrowers' risk premiums (the Earn page's green "+X%"). */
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

/** A chart series of daily points (`t` = `YYYY-MM-DD`). */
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
  /** The transaction on the chain's block explorer; absent when the chain has none. */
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
  /** The highest premium when the card covers several (a Borrow asset's markets); `premiumBps` is then the lowest. */
  readonly premiumMaxBps?: number;
  /** "baseRate" when `premiumBps` is a share of the base rate (collateral risk), not APY points (a Lend premium yield). */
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
  /** The pool's two token symbols, so the page shows one row per pair (its bands and fee tiers folded together). */
  readonly tokenSymbols?: readonly string[];
}

export interface PoolBorrowable {
  readonly id: string;
  readonly name: string;
  readonly symbol: string;
  readonly borrowAprPct: number;
  /**
   * "Available to borrow now" (BOR-024): what fits both speed windows, the market's and the (Hub, asset)'s, in whole
   * tokens and USD at the asset's price; null when the read failed.
   */
  readonly availableNow: number | null;
  readonly availableNowUsd: number | null;
  /** "More from": when the next charges stop counting (ISO time); null when nothing is counting. */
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
  /** The change's time, ms: orders two changes of one day. */
  readonly at?: number;
  /** A band status row's pool fee tier ("0.01%") when the page's pair has bands in several pools. */
  readonly band?: string;
  readonly source: string;
  readonly executor: string;
  readonly category: string;
  readonly href?: string;
}

/** USD totals over some Hub assets; utilization is borrowed / supplied of those totals. */
export interface HubTotals {
  readonly suppliedUsd: number;
  readonly borrowedUsd: number;
  readonly availableUsd: number;
  readonly utilizationPct: number;
}

/** One Hub's share of the Lend totals. */
export interface HubBreakdownRow extends HubTotals {
  readonly chainId: number;
  readonly hub: string;
  readonly slug: string;
  readonly label: string;
  /** 1 to 3; 0 for a Hub the registry has not recorded. */
  readonly tier: number;
  readonly lendAssets: number;
}

/** One token's Lend totals over every Hub that lists it, with one row per Hub. */
export interface LendTokenTotals extends HubTotals {
  readonly chainId: number;
  readonly underlying: string;
  readonly symbol: string;
  /** Supply-weighted over its Hubs. */
  readonly supplyApyPct: number;
  readonly hubs: readonly (HubTotals & { readonly hub: string; readonly label: string; readonly slug: string; readonly supplyApyPct: number; readonly borrowAprPct: number })[];
}

/** `markets.getLendTotals`: every Hub asset of every Hub added up, by Hub and by token. */
export interface LendTotals extends HubTotals {
  readonly hubCount: number;
  readonly byHub: readonly HubBreakdownRow[];
  readonly byToken: readonly LendTokenTotals[];
}

/** `hubs.get`: one Hub with its totals and Spokes. */
export interface HubSummary extends HubBreakdownRow {
  readonly recorded: boolean;
  readonly applicationState: number | null;
  readonly assetCount: number;
  readonly lendSpokes: readonly string[];
  readonly cdpSpokes: readonly string[];
  readonly blockNumber: string;
}
