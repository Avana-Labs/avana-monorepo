export type ActionProduct = "borrow" | "lend" | "multiply" | "rewards" | "umbrella"

export type BorrowActionKind = "borrow" | "repay" | "supply" | "remove" | "claim" | "pledge"
export type LendActionKind = "deposit" | "withdraw"
export type MultiplyActionKind = "multiply" | "deleverage" | "close"
export type RewardsActionKind = "claim"
export type UmbrellaActionKind = "stake" | "claim" | "cooldown" | "unstake"

export type ActionKind = BorrowActionKind | LendActionKind | MultiplyActionKind | RewardsActionKind | UmbrellaActionKind

export type ActionMetricTone = "default" | "positive" | "warning" | "danger"

export type ActionMetricLiveUsd = {
  anchorMs: number | null
  before: { baseUsd: number; ratePerYearUsd: number }
  after: { baseUsd: number; ratePerYearUsd: number }
  fractionDigits?: number
}

export type ActionMetricRow = {
  id: string
  label: string
  value: string
  before?: string
  after?: string
  tone?: ActionMetricTone
  tooltip?: string
  tokenSymbols?: string[]
  liveUsd?: ActionMetricLiveUsd
}

export type ActionRiskLevel = "safe" | "warning" | "danger"

export type ActionPreviewUi = {
  quoteId?: string
  loopCount?: number
  executionSteps?: Array<{ id: string; label: string }>
  allowed: boolean
  amountLabel: string
  amountTitle?: string
  amountValue?: string
  amountUnitLabel?: string
  assetLabel?: string
  assetSymbol?: string
  borrowSymbol?: string
  amountUsd?: number
  amountUsdLabel: string
  rateLabel: string
  rateValue: string
  marketLabel: string
  marketValue: string
  marketBreakdown?: {
    collateral: { symbol: string; apy: string }
    borrow: { symbol: string; apy: string }
  }
  balanceLabel: string
  balanceValue: string
  maxAmount: number | null
  metrics: ActionMetricRow[]
  networkFeeLabel: string
  risk: {
    level: ActionRiskLevel
    title: string | null
    message: string | null
  } | null
  blockedReason: string | null
  validationErrors: string[]
  warnings: string[]
}

type ActionPageDescriptor = {
  product: ActionProduct
  kind: ActionKind
  title: string
  subtitle: string
  primaryVerb: string
}

export const ACTION_DESCRIPTORS: Record<ActionProduct, Partial<Record<ActionKind, ActionPageDescriptor>>> = {
  borrow: {
    borrow: {
      product: "borrow",
      kind: "borrow",
      title: "Borrow",
      subtitle: "Configure and review your loan.",
      primaryVerb: "Borrow",
    },
    repay: {
      product: "borrow",
      kind: "repay",
      title: "Repay",
      subtitle: "Configure and review your repayment.",
      primaryVerb: "Repay",
    },
    supply: {
      product: "borrow",
      kind: "supply",
      title: "Pledge",
      subtitle: "Configure and review your collateral pledge.",
      primaryVerb: "Pledge",
    },
    remove: {
      product: "borrow",
      kind: "remove",
      title: "Remove",
      subtitle: "Configure and review your collateral removal.",
      primaryVerb: "Remove",
    },
    claim: {
      product: "borrow",
      kind: "claim",
      title: "Claim",
      subtitle: "Configure and review your claim.",
      primaryVerb: "Claim",
    },
  },
  lend: {
    deposit: {
      product: "lend",
      kind: "deposit",
      title: "Deposit",
      subtitle: "Configure and review your deposit.",
      primaryVerb: "Deposit",
    },
    withdraw: {
      product: "lend",
      kind: "withdraw",
      title: "Withdraw",
      subtitle: "Configure and review your withdrawal.",
      primaryVerb: "Withdraw",
    },
  },
  multiply: {
    multiply: {
      product: "multiply",
      kind: "multiply",
      title: "Multiply",
      subtitle: "Configure and review your leverage.",
      primaryVerb: "Multiply",
    },
    deleverage: {
      product: "multiply",
      kind: "deleverage",
      title: "Deleverage",
      subtitle: "Configure and review your unwind.",
      primaryVerb: "Deleverage",
    },
    close: {
      product: "multiply",
      kind: "close",
      title: "Close position",
      subtitle: "Review the full unwind and collateral withdrawal.",
      primaryVerb: "Close",
    },
  },
  rewards: {
    claim: {
      product: "rewards",
      kind: "claim",
      title: "Claim",
      subtitle: "Configure and review your rewards claim.",
      primaryVerb: "Claim",
    },
  },
  umbrella: {
    stake: {
      product: "umbrella",
      kind: "stake",
      title: "Stake",
      subtitle: "Configure and review your Umbrella stake.",
      primaryVerb: "Stake",
    },
    claim: {
      product: "umbrella",
      kind: "claim",
      title: "Claim",
      subtitle: "Configure and review your Umbrella rewards claim.",
      primaryVerb: "Claim",
    },
    cooldown: {
      product: "umbrella",
      kind: "cooldown",
      title: "Start cooldown",
      subtitle: "Choose how much stake should enter cooldown.",
      primaryVerb: "Start cooldown",
    },
    unstake: {
      product: "umbrella",
      kind: "unstake",
      title: "Unstake",
      subtitle: "Withdraw stake from an open Umbrella withdrawal window.",
      primaryVerb: "Unstake",
    },
  },
}

export function normalizeActionKind(product: string, kind: string): ActionKind {
  if (product === "borrow" && kind === "pledge") return "supply"
  return kind as ActionKind
}

export function isValidActionProduct(product: string): product is ActionProduct {
  return (
    product === "borrow" ||
    product === "lend" ||
    product === "multiply" ||
    product === "rewards" ||
    product === "umbrella"
  )
}

const ACTION_CLOSE_HREF: Record<ActionProduct, string> = {
  borrow: "/borrow",
  lend: "/earn",
  // The app's Loop pages list the Sandbox's Multiply markets.
  multiply: "/loop",
  rewards: "/portfolio",
  umbrella: "/umbrella",
}

export function resolveActionCloseHref(product: ActionProduct, returnHref?: string) {
  const fallback = ACTION_CLOSE_HREF[product] ?? "/"
  if (!returnHref) return fallback
  if (!returnHref.startsWith("/") || returnHref.startsWith("//")) return fallback
  return returnHref
}
