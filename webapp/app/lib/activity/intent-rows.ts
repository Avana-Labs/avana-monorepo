import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio/types"
import { withoutIndexedSessionRows, type ActionRef } from "./indexed-session-rows"

/**
 * The wallet's in-flight transactions in the Activity list (no separate Pending / Confirmed card). services/
 * convex follows each transaction the app sends (`intents.listForWallet`): "pending" while sent and not mined,
 * "included" once mined and until the indexer's finalized export carries it. A reverted transaction ("failed") stays
 * as a Failed row with its hash, whatever page sent it. The other final statuses (indexed, confirmed, dropped) add
 * nothing here: the indexed row already says it.
 *
 * One action is one row. An in-flight transaction that a session or indexed row already shows marks that row Pending
 * while it is not mined; one no row shows yet (the page was reloaded right after the action) gets its own row until it
 * is indexed. A step of an action (its approval, the pledge a Loop sends before its loop) folds into the action's row.
 */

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
  kind: string
  product?: PortfolioActivityRow["product"]
  label: string
  status: InFlightStatus
  at: string
  href?: string
  token?: IntentToken
}

/** The token an in-flight row names ("Deposit GHO") and its amount as the receipt showed it. */
export type IntentToken = { symbol: string; pairSymbol?: string; amountLabel?: string }

const ACTIVITY_KIND: Readonly<Record<string, string>> = {
  deposit: "supply",
  withdrawCollateral: "withdraw",
  repayWithCollateral: "repay",
  claimFees: "claim",
  cooldown: "startCooldown",
  claimRewards: "claim",
}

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
  stake: "lend",
  unstake: "lend",
  cooldown: "lend",
  claimRewards: "lend",
}

/**
 * Actions the indexer never turns into an Activity row (services/convex `FEED_KINDS`): their confirmed intent is
 * their row. A Collect's only event (`LPVault.FeesCollected`) names no wallet, so without it the row vanished once the
 * fees were collected.
 */
const KEPT_INTENTS: ReadonlySet<string> = new Set(["stake", "unstake", "cooldown", "claimRewards", "swap", "claimFees"])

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
  loop: "Leverage",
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

/** The in-flight intents against the Activity rows (session and indexed): the hashes whose rows show Pending, and a row for each in-flight transaction no Activity row shows. */
export function mergeInFlightIntents(
  intents: readonly WalletIntent[] | null | undefined,
  rows: readonly ActionRef[],
): { pendingHashes: ReadonlySet<string>; intentRows: IntentActivityRow[] } {
  // A batch's calls share one hash: the action names the row, never its approval.
  const live = (intents ?? []).filter(inFlight).sort((a, b) => Number(a.kind === "approve") - Number(b.kind === "approve"))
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

/** How long after a step (an approval, a Loop's pledge) the action it was sent for follows (the next wallet prompt of the same flow). */
const STEP_FOLLOW_MS = 10 * 60_000
/** A Loop sends its loop as soon as its pledge is mined: a pledge older than this before a loop was not that loop's. */
const PLEDGE_FOLLOW_MS = 3 * 60_000
/** The loops a pledge is sent for: an open or an increase, never a deleverage or a close. */
const LOOP_OPENS: ReadonlySet<string> = new Set(["loop", "open"])
/** Indexed rows carry block times: allow the chain's clock to run a little behind the wall clock. */
const CLOCK_SKEW_MS = 60_000

type Follower = { id?: string; at: number; product?: PortfolioActivityRow["product"]; kind?: string }

/** A step folds into the first action sent after it: an approval into any action, a pledge without a receipt of its own into the loop it was sent for. */
function foldsInto(step: IntentActivityRow, next: Follower | undefined): boolean {
  if (!next) return false
  if (step.kind === "approve") return true
  if (step.kind !== "pledge" || step.token || next.product !== "pool") return false
  return (next.kind === undefined || LOOP_OPENS.has(next.kind)) && next.at - Date.parse(step.at) <= PLEDGE_FOLLOW_MS
}

/**
 * The in-flight rows with their tokens, from the receipt this browser showed for each hash, and without the steps of
 * an action: an approval followed within ten minutes by an action row, or a Loop's pledge followed within three by a
 * loop open, is that action's, so it has no row of its own. An approval with no action after it keeps its own row, and never borrows another row's token
 * (a pledge's USDC fee approval read "Approve GHO").
 */
export function withIntentTokens(
  rows: readonly IntentActivityRow[],
  hints: Readonly<Record<string, IntentToken>>,
  others: readonly { at: string; token: IntentToken | null; product?: PortfolioActivityRow["product"]; kind?: string }[],
): IntentActivityRow[] {
  const own = rows.map((row) => {
    const hint = hints[lower(row.txHash)]
    return hint?.symbol ? { ...row, token: hint } : row
  })
  const followers: Follower[] = [
    ...own.flatMap((row) => (row.kind !== "approve" ? [{ id: row.id, at: Date.parse(row.at), product: row.product, kind: row.kind }] : [])),
    ...others.map((other) => ({ at: Date.parse(other.at), product: other.product, kind: other.kind })),
  ]
    .filter((follower) => Number.isFinite(follower.at))
    .sort((a, b) => a.at - b.at)
  return own.filter((row) => {
    if (row.kind !== "approve" && row.kind !== "pledge") return true
    const at = Date.parse(row.at)
    const near = followers.filter((follower) => follower.id !== row.id && follower.at - at <= STEP_FOLLOW_MS)
    // The first action sent after it; one a minute before only stands in for an indexed row's chain time.
    const next = near.find((follower) => follower.at >= at) ?? near.findLast((follower) => follower.at >= at - CLOCK_SKEW_MS)
    return !foldsInto(row, next)
  })
}
