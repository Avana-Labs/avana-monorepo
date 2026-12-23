import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio/types"
import { withoutIndexedSessionRows, type ActionRef } from "./indexed-session-rows"

/**
 * The wallet's in-flight transactions in the Activity list (QA F-050: no separate Pending / Confirmed card). services/
 * convex follows each transaction the app sends (`intents.listForWallet`): "pending" while sent and not mined,
 * "included" once mined and until the indexer's finalized export carries it. A reverted transaction ("failed") stays
 * as a Failed row with its hash, whatever page sent it. The other final statuses (indexed, confirmed, dropped) add
 * nothing here: the indexed row already says it.
 *
 * One transaction is one row. An in-flight transaction that a session or indexed row already shows marks that row
 * Pending while it is not mined; one no row shows yet (the page was reloaded right after the action, or an approval)
 * gets its own row until it is indexed.
 */

/** An intent as `intents.listForWallet` returns it (the fields this list reads). */
export type WalletIntent = {
  chainId: number
  txHash: string
  kind: string
  status: string
  submittedAt: number
  href?: string
}

export type InFlightStatus = "pending" | "included" | "confirmed" | "failed"

/** An in-flight transaction no Activity row shows yet. */
export type IntentActivityRow = {
  id: string
  chainId: number
  txHash: string
  /** The kind the Activity rows give the same action (`supply` for a Lend deposit), or the intent's own. */
  kind: string
  /** The product the Activity rows give the same action, so its tab lists it; an approval takes its action's. */
  product?: PortfolioActivityRow["product"]
  /** English label, translated where it is shown. */
  label: string
  status: InFlightStatus
  /** ISO time the transaction was sent. */
  at: string
  href?: string
  /** The token the action moved, from this browser's receipt (intent-token-hints); absent when unknown. */
  token?: IntentToken
}

/** The token an in-flight row names ("Deposit GHO") and its amount as the receipt showed it. */
export type IntentToken = { symbol: string; pairSymbol?: string; amountLabel?: string }

/** Intent kinds (the app's fee actions) named as the Activity rows name the same action. */
const ACTIVITY_KIND: Readonly<Record<string, string>> = {
  deposit: "supply",
  withdrawCollateral: "withdraw",
  repayWithCollateral: "repay",
  claimFees: "claim",
  cooldown: "startCooldown",
  claimRewards: "claim",
}

/** The product of each intent kind (`INTENT_KINDS` in services/convex): the tab its row belongs to. */
const PRODUCT: Readonly<Record<string, PortfolioActivityRow["product"]>> = {
  supply: "lend",
  deposit: "lend",
  withdraw: "lend",
  pledge: "borrow",
  addCollateral: "borrow",
  withdrawCollateral: "borrow",
  borrow: "borrow",
  repay: "borrow",
  repayWithCollateral: "borrow",
  closeAccount: "borrow",
  claimFees: "borrow",
  loop: "pool",
  deleverage: "pool",
  close: "pool",
  swap: "swap",
  // Umbrella's rows are Earn-product rows named by their kind, as the Sandbox engine's are.
  stake: "lend",
  unstake: "lend",
  cooldown: "lend",
  claimRewards: "lend",
}

/**
 * Umbrella actions and swaps are not in the indexer's export, so their intent is their only Activity row after a
 * reload: it stays once the transaction confirms.
 */
const KEPT_INTENTS: ReadonlySet<string> = new Set(["stake", "unstake", "cooldown", "claimRewards", "swap"])

const LABEL: Readonly<Record<string, string>> = {
  approve: "Approve",
  supply: "Deposit",
  withdraw: "Withdraw",
  pledge: "Pledge",
  addCollateral: "Increase",
  borrow: "Borrow",
  repay: "Repay",
  claim: "Collect fees",
  swap: "Swap",
  loop: "Loop",
  deleverage: "Deleverage",
  close: "Close",
  closeAccount: "Close",
  stake: "Stake",
  unstake: "Unstake",
  startCooldown: "Cooldown",
}

export function activityKindOfIntent(kind: string): string {
  return ACTIVITY_KIND[kind] ?? kind
}

export function intentLabel(kind: string): string {
  if (kind === "claimRewards") return "Claim"
  if (kind === "withdrawCollateral") return "Remove"
  const activityKind = activityKindOfIntent(kind)
  return LABEL[activityKind] ?? `${activityKind.charAt(0).toUpperCase()}${activityKind.slice(1)}`
}

function inFlight(intent: WalletIntent): boolean {
  if (intent.status === "pending" || intent.status === "included") return true
  // A reverted approval is not an action of its own: the action it was sent for says what failed.
  if (intent.status === "failed") return intent.kind !== "approve"
  return KEPT_INTENTS.has(intent.kind) && (intent.status === "confirmed" || intent.status === "indexed")
}

/** An in-flight row as an Activity row, so the Activity page's tabs, filters and search read both alike. */
export function intentAsActivityRow(row: IntentActivityRow): PortfolioActivityRow {
  const { token } = row
  return {
    id: row.id,
    at: row.at,
    product: row.product ?? "wallet",
    kind: row.kind as PortfolioActivityRow["kind"],
    status: row.status === "failed" ? "failed" : row.status === "pending" ? "pending" : "confirmed",
    ...(token?.amountLabel ? { tokenAmountLabel: token.amountLabel } : {}),
    primaryLabel: token ? (token.pairSymbol ? `${token.symbol} / ${token.pairSymbol}` : token.symbol) : row.label,
    secondaryLabel: "",
    ...(token && !token.pairSymbol ? { marketId: token.symbol.toLowerCase() } : {}),
    txHash: row.txHash,
  }
}

const lower = (hash: string) => hash.toLowerCase()

/**
 * The in-flight intents against the Activity rows (session and indexed): the hashes whose rows show Pending, and a row
 * for each in-flight transaction no Activity row shows. An intent is shown by a row with its hash and action (the
 * indexed-session-rows rule), or by any row with its hash: one transaction is never two rows.
 */
export function mergeInFlightIntents(
  intents: readonly WalletIntent[] | null | undefined,
  rows: readonly ActionRef[],
): { pendingHashes: ReadonlySet<string>; intentRows: IntentActivityRow[] } {
  const live = (intents ?? []).filter(inFlight)
  const pendingHashes = new Set(
    live.filter((intent) => intent.status === "pending").map((intent) => lower(intent.txHash)),
  )
  if (live.length === 0) return { pendingHashes, intentRows: [] }

  const rowHashes = new Set(rows.flatMap((row) => (row.txHash ? [lower(row.txHash)] : [])))
  const refs = live.map((intent) => ({ intent, txHash: intent.txHash, kind: activityKindOfIntent(intent.kind) }))
  const seen = new Set<string>()
  const intentRows: IntentActivityRow[] = []
  for (const { intent, kind } of withoutIndexedSessionRows(refs, rows)) {
    const hash = lower(intent.txHash)
    if (rowHashes.has(hash) || seen.has(hash)) continue
    seen.add(hash)
    intentRows.push({
      id: `intent:${intent.chainId}:${hash}`,
      chainId: intent.chainId,
      txHash: intent.txHash,
      kind,
      ...(PRODUCT[intent.kind] ? { product: PRODUCT[intent.kind] } : {}),
      label: intentLabel(intent.kind),
      status: (intent.status === "indexed" ? "confirmed" : intent.status) as InFlightStatus,
      at: new Date(intent.submittedAt).toISOString(),
      ...(intent.href ? { href: intent.href } : {}),
    })
  }
  return { pendingHashes, intentRows }
}

/** How long after an approval the action it approved is sent (the next wallet prompt of the same flow). */
const APPROVAL_FOLLOW_MS = 10 * 60_000
/** Indexed rows carry block times: allow the chain's clock to run a little behind the wall clock. */
const CLOCK_SKEW_MS = 60_000

/**
 * The in-flight rows with their tokens: a row's own, from the receipt this browser showed for its hash; an approval
 * (which has no receipt of its own) takes the token of the action it was sent for, the first row with a token sent
 * after it within ten minutes, with that action's product. `others` are the Activity rows' times, tokens and products.
 */
export function withIntentTokens(
  rows: readonly IntentActivityRow[],
  hints: Readonly<Record<string, IntentToken>>,
  others: readonly { at: string; token: IntentToken | null; product?: PortfolioActivityRow["product"] }[],
): IntentActivityRow[] {
  const own = rows.map((row) => {
    const hint = hints[lower(row.txHash)]
    return hint?.symbol ? { ...row, token: hint } : row
  })
  const candidates = [
    ...own.flatMap((row) => (row.token && row.kind !== "approve" ? [{ at: Date.parse(row.at), token: row.token, product: row.product }] : [])),
    ...others.flatMap((other) => (other.token?.symbol ? [{ at: Date.parse(other.at), token: other.token, product: other.product }] : [])),
  ]
    .filter((candidate) => Number.isFinite(candidate.at))
    .sort((a, b) => a.at - b.at)
  return own.map((row) => {
    if (row.token || row.kind !== "approve") return row
    const at = Date.parse(row.at)
    const next = candidates.find((candidate) => candidate.at >= at - CLOCK_SKEW_MS && candidate.at - at <= APPROVAL_FOLLOW_MS)
    if (!next) return row
    return { ...row, token: { symbol: next.token.symbol }, ...(next.product ? { product: next.product } : {}) }
  })
}
