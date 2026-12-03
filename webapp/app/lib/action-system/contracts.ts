import { safeInternalHref } from "@/app/lib/safe-links"
import type { WalletStep } from "@/app/lib/routers/wallet-steps"

export type ActionProduct = "borrow" | "lend" | "loop" | "rewards"

export type BorrowActionKind = "borrow" | "repay" | "supply" | "remove" | "claim" | "pledge"
export type LendActionKind = "deposit" | "withdraw"
export type LoopActionKind = "loop" | "deleverage" | "close"
export type RewardsActionKind = "claim"

export type ActionKind = BorrowActionKind | LendActionKind | LoopActionKind | RewardsActionKind

export type ActionPageMode = "page" | "overlay" | "embedded"

export type ActionStage =
  | "select"
  | "configure"
  | "review"
  | "approve_allowance"
  | "wallet_sign"
  | "processing"
  | "submitted"
  | "confirmed"
  | "refreshing_position"
  | "reconciled"
  | "success"
  | "error"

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
  /**
   * Where the row shows. "primary" rows (the default) are always visible: the key facts (the amount, the APY or rate)
   * that the summary lists with the fee and the network cost. "detail" rows sit behind the summary's "Show more".
   */
  priority?: ActionMetricPriority
}

export type ActionMetricPriority = "primary" | "detail"

export type ActionRiskLevel = "safe" | "warning" | "danger"

export type ActionPreviewUi = {
  quoteId?: string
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
  /** The "Avana Platform Fee" row: the Q-409 front-end fee of the action. */
  platformFeeLabel: string
  /** The "Network cost" row, when the action has an estimate of it (a swap quote does). */
  networkCostLabel?: string
  risk: {
    level: ActionRiskLevel
    title: string | null
    message: string | null
  } | null
  blockedReason: string | null
  /** Short, already translated CTA label for `blockedReason`, when the product knows the exact cause. */
  blockedCta?: string | null
  validationErrors: string[]
  warnings: string[]
  /** The wallet prompts sending it asks for, in order; the review lists them when there is more than the transaction. */
  walletSteps?: WalletStep[]
  /** A risk the user must accept at Review before signing (a borrow past the safe maximum): the checkbox's label. */
  riskAcknowledgement?: string
}

export type ActionSuccessUi = {
  quoteId?: string
  title: string
  description: string
  receiptHash: string | null
  receiptChainId?: number
  metrics: ActionMetricRow[]
  primaryCtaLabel: string
  primaryCtaHref: string
  /** Omitted for a single-button confirmation. */
  secondaryCtaLabel?: string
  receiptContext?: {
    verb: string
    amountUsd?: number
    amountLabel: string
    rateLabel: string
    rateValue: string
    marketValue: string
    /** The Q-409 front-end fee (USD) charged on this action, for the receipt's "Avana Platform Fee" row. */
    platformFeeUsd?: number
  }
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
      title: "Collect fees",
      subtitle: "Collect the fees your LP earned.",
      primaryVerb: "Collect fees",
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
  loop: {
    loop: {
      product: "loop",
      kind: "loop",
      title: "Loop",
      subtitle: "Configure and review your leverage.",
      primaryVerb: "Loop",
    },
    deleverage: {
      product: "loop",
      kind: "deleverage",
      title: "Deleverage",
      subtitle: "Configure and review your unwind.",
      primaryVerb: "Deleverage",
    },
    close: {
      product: "loop",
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
      title: "Redeem points",
      subtitle: "Spend points on a temporary fee discount.",
      primaryVerb: "Redeem",
    },
  },
}

export function normalizeActionKind(product: string, kind: string): ActionKind {
  if (product === "borrow" && kind === "pledge") return "supply"
  return kind as ActionKind
}

export function getActionDescriptor(product: ActionProduct, kind: ActionKind): ActionPageDescriptor {
  const normalizedKind = product === "borrow" && kind === "pledge" ? "supply" : kind
  const descriptor = ACTION_DESCRIPTORS[product][normalizedKind as keyof (typeof ACTION_DESCRIPTORS)[typeof product]]
  if (!descriptor) {
    throw new Error(`Unknown action ${product}/${kind}`)
  }
  return descriptor
}

export function isValidActionProduct(product: string): product is ActionProduct {
  return product === "borrow" || product === "lend" || product === "loop" || product === "rewards"
}

export function isValidAction(product: string, kind: string): product is ActionProduct {
  if (!isValidActionProduct(product)) return false
  const normalizedKind = normalizeActionKind(product, kind)
  return Boolean(ACTION_DESCRIPTORS[product][normalizedKind as keyof (typeof ACTION_DESCRIPTORS)[typeof product]])
}

export function actionPagePath(product: ActionProduct, kind: ActionKind, params?: Record<string, string>) {
  const search = params ? `?${new URLSearchParams(params).toString()}` : ""
  return `/actions/${product}/${kind}${search}`
}

const ACTION_CLOSE_HREF: Record<ActionProduct, string> = {
  borrow: "/borrow",
  lend: "/lend",
  loop: "/loop",
  rewards: "/rewards",
}

function normalizeReturnHref(returnHref: string) {
  if (returnHref.startsWith("/borrow/pool/") && !returnHref.startsWith("/borrow/markets/")) {
    return returnHref.replace("/borrow/pool/", "/borrow/markets/")
  }
  if (returnHref.startsWith("/borrow/asset/") && !returnHref.startsWith("/borrow/assets/")) {
    return returnHref.replace("/borrow/asset/", "/borrow/assets/")
  }
  return returnHref
}

export function resolveActionCloseHref(product: ActionProduct, returnHref?: string) {
  const fallback = ACTION_CLOSE_HREF[product] ?? "/"
  const safe = safeInternalHref(returnHref)
  return safe ? normalizeReturnHref(safe) : fallback
}
