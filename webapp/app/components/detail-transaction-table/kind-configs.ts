import type { DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"

export type TransactionKindConfig = {
  labels: Record<string, string>
  tones: Record<string, string>
  describeFor?: (row: DetailTransactionRow, context: Record<string, string>) => string
}

const INFLOW_TONE = "text-success"
const OUTFLOW_TONE = "text-rose-600 dark:text-rose-400"
const WARNING_TONE = "text-amber-600 dark:text-amber-400"

export const LEND_KIND_CONFIG: TransactionKindConfig = {
  labels: {
    supply: "Deposit",
    withdraw: "Withdraw",
    rewards: "Rewards",
    // The wallet's Umbrella actions on the same asset (mapUmbrellaActivityRows), named as Portfolio's Activity names them.
    stake: "Stake",
    unstake: "Unstake",
    cooldown: "Cooldown",
    claim: "Claim",
  },
  tones: {
    supply: INFLOW_TONE,
    withdraw: OUTFLOW_TONE,
    rewards: INFLOW_TONE,
    stake: INFLOW_TONE,
    unstake: OUTFLOW_TONE,
    claim: INFLOW_TONE,
  },
  describeFor: (row, { assetSymbol }) => {
    if (row.tokenSymbol && row.tokenAmountLabel) return `${row.tokenAmountLabel} ${row.tokenSymbol}`
    return `${assetSymbol} market`
  },
}

export const BORROW_ASSET_KIND_CONFIG: TransactionKindConfig = {
  labels: {
    supply: "Supply",
    withdraw: "Withdraw",
    borrow: "Borrow",
    repay: "Repay",
    rewards: "Rewards",
    liquidation: "Liquidation",
  },
  tones: {
    supply: INFLOW_TONE,
    withdraw: OUTFLOW_TONE,
    borrow: OUTFLOW_TONE,
    repay: INFLOW_TONE,
    rewards: INFLOW_TONE,
    liquidation: WARNING_TONE,
  },
  describeFor: (row, { assetSymbol }) => {
    if (row.tokenSymbol && row.tokenAmountLabel) return `${row.tokenAmountLabel} ${row.tokenSymbol}`
    return `${assetSymbol} market`
  },
}

export const BORROW_POOL_KIND_CONFIG: TransactionKindConfig = {
  labels: {
    supply: "Pledge",
    withdraw: "Remove",
    borrow: "Borrow",
    repay: "Repay",
    // A pool's rewards are the LP fees its positions collect: "Collect fees" (empty-states spec, decision 10).
    rewards: "Collect fees",
    liquidation: "Liquidation",
  },
  tones: {
    supply: INFLOW_TONE,
    withdraw: OUTFLOW_TONE,
    borrow: OUTFLOW_TONE,
    repay: INFLOW_TONE,
    rewards: INFLOW_TONE,
    liquidation: WARNING_TONE,
  },
}

/**
 * Loop market activity: loops and unwinds (`loop.market` recentExecutions), and the pool market's own pledges, borrows,
 * repays and removals (a loop opened by pledging and borrowing showed under Top Loopers but not here).
 */
export const LOOP_KIND_CONFIG: TransactionKindConfig = {
  labels: {
    ...BORROW_POOL_KIND_CONFIG.labels,
    loop: "Loop",
    deleverage: "Deleverage",
    close: "Close",
  },
  tones: {
    ...BORROW_POOL_KIND_CONFIG.tones,
    loop: OUTFLOW_TONE,
    deleverage: INFLOW_TONE,
    close: INFLOW_TONE,
  },
  describeFor: (row, { collateralSymbol }) => {
    if (row.tokenSymbol && row.tokenAmountLabel) return `${row.tokenAmountLabel} ${row.tokenSymbol}`
    return `${collateralSymbol} loop`
  },
}

/**
 * The wallet's own activity across products (Portfolio's Activity rail): every kind the feed records, in the detail
 * tables' tones (into a market or a debt paid down reads as the inflow, out of it or a new debt as the outflow).
 */
export const PORTFOLIO_ACTIVITY_KIND_CONFIG: TransactionKindConfig = {
  labels: {
    swap: "Swap",
    // An Earn deposit: the feed's kind is "supply", the app's word is Deposit (review, 22 Dec).
    supply: "Deposit",
    withdraw: "Withdraw",
    borrow: "Borrow",
    repay: "Repay",
    pledge: "Pledge",
    addLiquidity: "Add liquidity",
    claim: "Claim",
    // Borrow's fee claim, which shares the feed's "claim" kind with Umbrella's reward claim (`activityKindLabelKey`).
    collectFees: "Collect fees",
    stake: "Stake",
    startCooldown: "Cooldown",
    unstake: "Unstake",
    open: "Open",
    addCollateral: "Add collateral",
    reduce: "Reduce",
    close: "Close",
    rebalance: "Rebalance",
    interest: "Interest",
    liquidation: "Liquidation",
    loop: "Loop",
    deleverage: "Deleverage",
    redeem: "Redeem",
    grant: "Grant",
  },
  tones: {
    supply: INFLOW_TONE,
    pledge: INFLOW_TONE,
    addLiquidity: INFLOW_TONE,
    repay: INFLOW_TONE,
    stake: INFLOW_TONE,
    addCollateral: INFLOW_TONE,
    claim: INFLOW_TONE,
    collectFees: INFLOW_TONE,
    deleverage: INFLOW_TONE,
    reduce: INFLOW_TONE,
    close: INFLOW_TONE,
    withdraw: OUTFLOW_TONE,
    borrow: OUTFLOW_TONE,
    unstake: OUTFLOW_TONE,
    open: OUTFLOW_TONE,
    loop: OUTFLOW_TONE,
    liquidation: WARNING_TONE,
  },
}

export type DetailTransactionPreset = "standard" | "pool"

export type DetailTransactionColumnId = "time" | "type" | "for" | "usd" | "token0" | "token1" | "wallet"

type DetailTransactionColumn = {
  id: DetailTransactionColumnId
  label: string
  align?: "left" | "right"
}

export const PRESET_COLUMNS: Record<DetailTransactionPreset, DetailTransactionColumn[]> = {
  standard: [
    { id: "time", label: "Time" },
    { id: "type", label: "Type" },
    { id: "for", label: "For", align: "right" },
    { id: "usd", label: "USD", align: "right" },
    { id: "wallet", label: "Wallet", align: "right" },
  ],
  // Uniswap-style: time, action, fiat, then each leg with its own column header.
  pool: [
    { id: "time", label: "Time" },
    { id: "type", label: "Type" },
    { id: "usd", label: "USD", align: "right" },
    { id: "token0", label: "token0", align: "right" },
    { id: "token1", label: "token1", align: "right" },
    { id: "wallet", label: "Wallet", align: "right" },
  ],
}

export function resolveColumnLabel(
  column: DetailTransactionColumn,
  context: Record<string, string>,
  fiatCode: string,
): string {
  if (column.id === "usd") return fiatCode
  if (column.id === "token0") return context.token0Symbol || "Token"
  if (column.id === "token1") return context.token1Symbol || "Token"
  return column.label
}

/** Never render a raw engine kind like "borrow" — fall back to a readable label. */
export function resolveTransactionKindLabel(config: TransactionKindConfig, kind: string): string {
  const mapped = config.labels[kind] ?? config.labels[kind.toLowerCase()]
  if (mapped) return mapped
  if (!kind) return kind
  return kind.replace(/[_-]+/g, " ").replace(/\b\w/g, (char) => char.toUpperCase())
}

export function resolveTransactionKindTone(config: TransactionKindConfig, kind: string): string | undefined {
  return config.tones[kind] ?? config.tones[kind.toLowerCase()]
}

/**
 * The key a wallet Activity row is labeled by in `PORTFOLIO_ACTIVITY_KIND_CONFIG`. The feed records Borrow's fee claim,
 * Umbrella's reward claim and the onboarding grant all as "claim"; only the fee claim reads "Collect fees", and
 * Umbrella keeps "Claim" (empty-states spec, decision 10). An in-flight claim has no product: it is always a fee claim,
 * since Borrow records `claimFees` and Umbrella records no intents.
 */
export function activityKindLabelKey(kind: string, product: string | undefined): string {
  if (kind !== "claim") return kind
  return product === undefined || product === "borrow" || product === "pool" ? "collectFees" : kind
}
