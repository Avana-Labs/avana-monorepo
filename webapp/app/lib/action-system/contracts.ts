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
  /**
   * The number `after` (or `value`, when the row has no before → after) was written from: a health factor, a rate.
   * A reader that needs the number takes this one; the label is in the viewer's digits ("3,15" in German) and is
   * never parsed back (23 Dec review: German read 3.15 as 315 and every position "Safe"). Infinity for "∞"; null or
   * absent when the row was stored as text (a saved receipt), where the reader falls back to the label.
   */
  rawAfter?: number | null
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
  /** The "Avana fee" row: every front-end fee the action pays, in its token and in dollars. */
  platformFeeLabel: string
  /** The same fee apart, for the receipt: its tokens ("1 DAI") and its dollars. */
  platformFeeTokens?: string
  platformFeeUsd?: number
  /** What leaves and what reaches the wallet, fees counted (`walletFlowUi`): "1,001 DAI", "USDC / USDT LP". */
  walletSends?: string
  walletReceives?: string
  /** Gas the preview's own simulation used, for the network cost row. */
  gasUnits?: number
  /** The "Network cost" row, when the action has an estimate of it (a swap quote does). */
  networkCostLabel?: string
  risk: {
    level: ActionRiskLevel
    title: string | null
    message: string | null
    /** A note about the return, the cost or the wait, not the position's safety: the banner shows, the button does not say "Risky". */
    about?: "rate" | "cost" | "time"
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
  /** Only what the receipt's rows do not say; none for an action that went through (S7-50). */
  description?: string
  receiptHash: string | null
  receiptChainId?: number
  metrics: ActionMetricRow[]
  /** A swap's receipt: the amount and what it received only, no extra rows, barcode or second card (S7, S46). */
  compactReceipt?: boolean
  /** Result rows the small receipt keeps, after the amount (Withdraw's Deposited, Market and interest earned). */
  receiptRows?: Array<{ id: string; label: string; value: string }>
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
    /** The green "+X%" the review showed under that rate (a market's risk premium), so the receipt says the same. */
    ratePremium?: string
    marketValue: string
    /** The Q-409 front-end fee (USD) charged on this action, for the receipt's "Avana fee" row. */
    platformFeeUsd?: number
    /** That fee in its token ("1 DAI"), and what the wallet sent and received. */
    platformFeeTokens?: string
    walletSends?: string
    walletReceives?: string
    /** The pair ("USDC / GHO") whose icons head the receipt even when the amount is in one token (a Loop's debt moved). */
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
      title: "Loop",
      primaryVerb: "Loop",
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

/**
 * Every action's one address: the word after /actions/ and the action it opens. Links, the route and everything that
 * reads an address back use this table, so an action never has a second address.
 */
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

/** The action an address word names; null for any other word. */
export function actionOfWord(word: string): ActionRef | null {
  return Object.hasOwn(ACTION_ADDRESSES, word) ? (ACTION_ADDRESSES[word] ?? null) : null
}

/** The action an in-app link or pathname opens (`/actions/<word>`, query and all); null for any other page. */
export function actionOfHref(href: string | null | undefined): ActionRef | null {
  const word = /^\/actions\/([^/?#]+)\/?(?:[?#]|$)/.exec(href ?? "")?.[1]
  return word ? actionOfWord(word) : null
}

export function actionPagePath(product: ActionProduct, kind: ActionKind, params?: Record<string, string>) {
  const wanted = normalizeActionKind(product, kind)
  const word = Object.keys(ACTION_ADDRESSES).find((key) => {
    const action = ACTION_ADDRESSES[key]!
    return action.product === product && action.kind === wanted
  })
  if (!word) throw new Error(`Unknown action ${product}/${kind}`)
  const search = params ? `?${new URLSearchParams(params).toString()}` : ""
  return `/actions/${word}${search}`
}

const ACTION_CLOSE_HREF: Record<ActionProduct, string> = {
  borrow: "/borrow",
  lend: "/earn",
  loop: "/loop",
  rewards: "/rewards",
}

/** Where an action's Close goes: the same-origin page it was opened from, else its product's list. */
export function resolveActionCloseHref(product: ActionProduct, returnHref?: string) {
  const fallback = ACTION_CLOSE_HREF[product] ?? "/"
  return safeInternalHref(returnHref) ?? fallback
}
