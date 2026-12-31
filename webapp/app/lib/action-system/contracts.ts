import { safeInternalHref } from "@/app/lib/safe-links"
import { readableActionPath } from "./action-links"
import { readActionAddress } from "./action-words"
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
  /** The number `after` (or `value`, when the row has no before → after) was written from: a health factor, a rate. */
  rawAfter?: number | null
  tone?: ActionMetricTone
  tooltip?: string
  tokenSymbols?: string[]
  liveUsd?: ActionMetricLiveUsd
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
  /** Remove's review box: the pool tokens a part removal pays out (none when unknown) and the share of the position. */
  receiveCard?: { tokens: Array<{ symbol: string; amount: number }>; sharePct: number }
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
  platformFeeLabel: string
  platformFeeTokens?: string
  platformFeeUsd?: number
  walletSends?: string
  walletReceives?: string
  /** Gas the preview's own simulation used, for the network cost row. */
  gasUnits?: number
  /** Reads the gas of every call this action sends, from the chain, for the review's network cost row (network-cost.ts). */
  liveGas?: () => Promise<number | null>
  /** The "Network cost" row, when the action has an estimate of it (a swap quote does). */
  networkCostLabel?: string
  risk: {
    level: ActionRiskLevel
    title: string | null
    message: string | null
    about?: "rate" | "cost" | "time"
  } | null
  blockedReason: string | null
  blockedCta?: string | null
  validationErrors: string[]
  warnings: string[]
  walletSteps?: WalletStep[]
}

export type ActionSuccessUi = {
  quoteId?: string
  title: string
  description?: string
  receiptHash: string | null
  receiptChainId?: number
  metrics: ActionMetricRow[]
  compactReceipt?: boolean
  receiptRows?: Array<{ id: string; label: string; value: string }>
  primaryCtaLabel: string
  primaryCtaHref: string
  secondaryCtaLabel?: string
  receiptContext?: {
    verb: string
    amountUsd?: number
    amountLabel: string
    rateLabel: string
    rateValue: string
    ratePremium?: string
    marketValue: string
    platformFeeUsd?: number
    platformFeeTokens?: string
    walletSends?: string
    walletReceives?: string
    iconPair?: string
  }
}

type ActionPageDescriptor = {
  product: ActionProduct
  kind: ActionKind
  title: string
  primaryVerb: string
}

export const ACTION_DESCRIPTORS: Record<ActionProduct, Partial<Record<ActionKind, ActionPageDescriptor>>> = {
  borrow: {
    borrow: {
      product: "borrow",
      kind: "borrow",
      title: "Borrow",
      primaryVerb: "Borrow",
    },
    repay: {
      product: "borrow",
      kind: "repay",
      title: "Repay",
      primaryVerb: "Repay",
    },
    supply: {
      product: "borrow",
      kind: "supply",
      title: "Pledge",
      primaryVerb: "Pledge",
    },
    remove: {
      product: "borrow",
      kind: "remove",
      title: "Remove",
      primaryVerb: "Remove",
    },
    claim: {
      product: "borrow",
      kind: "claim",
      title: "Collect fees",
      primaryVerb: "Collect fees",
    },
  },
  lend: {
    deposit: {
      product: "lend",
      kind: "deposit",
      title: "Deposit",
      primaryVerb: "Deposit",
    },
    withdraw: {
      product: "lend",
      kind: "withdraw",
      title: "Withdraw",
      primaryVerb: "Withdraw",
    },
  },
  loop: {
    loop: {
      product: "loop",
      kind: "loop",
      title: "Leverage",
      primaryVerb: "Leverage",
    },
    deleverage: {
      product: "loop",
      kind: "deleverage",
      title: "Deleverage",
      primaryVerb: "Deleverage",
    },
    close: {
      product: "loop",
      kind: "close",
      title: "Close position",
      primaryVerb: "Close",
    },
  },
  rewards: {
    claim: {
      product: "rewards",
      kind: "claim",
      title: "Redeem AVA",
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

export type ActionRef = { product: ActionProduct; kind: ActionKind }

/** The word after /actions/ in an action's old address, and the action it opens; such a link opens today's address (action-links.ts). */
export const ACTION_ADDRESSES: Readonly<Record<string, ActionRef>> = {
  borrow: { product: "borrow", kind: "borrow" },
  repay: { product: "borrow", kind: "repay" },
  pledge: { product: "borrow", kind: "supply" },
  remove: { product: "borrow", kind: "remove" },
  collect: { product: "borrow", kind: "claim" },
  deposit: { product: "lend", kind: "deposit" },
  withdraw: { product: "lend", kind: "withdraw" },
  loop: { product: "loop", kind: "loop" },
  deleverage: { product: "loop", kind: "deleverage" },
  close: { product: "loop", kind: "close" },
  redeem: { product: "rewards", kind: "claim" },
}

export function actionOfWord(word: string): ActionRef | null {
  return Object.hasOwn(ACTION_ADDRESSES, word) ? (ACTION_ADDRESSES[word] ?? null) : null
}

/** The action at an address (path and query): a market page's with `?action=repay`, a short or older one, or /actions/repay. */
export function actionOfHref(href: string | null | undefined): ActionRef | null {
  const address = readActionAddress(href)
  if (address) return { product: address.product, kind: address.kind }
  const word = /^\/actions\/([^/?#]+)\/?(?:[?#]|$)/.exec(href ?? "")?.[1]
  return word ? actionOfWord(word) : null
}

/** An action's address: its market page with the action in the query (/earn/sepolia/usdc?action=deposit); the ids a link names stay out of it. */
export function actionPagePath(product: ActionProduct, kind: ActionKind, params?: Record<string, string>) {
  return readableActionPath(product, kind, params)
}

const ACTION_CLOSE_HREF: Record<ActionProduct, string> = {
  borrow: "/borrow",
  lend: "/earn",
  loop: "/leverage",
  rewards: "/rewards",
}

/** Where an action's Close goes: the same-origin page it was opened from, else its product's list. */
export function resolveActionCloseHref(product: ActionProduct, returnHref?: string) {
  const fallback = ACTION_CLOSE_HREF[product] ?? "/"
  return safeInternalHref(returnHref) ?? fallback
}
