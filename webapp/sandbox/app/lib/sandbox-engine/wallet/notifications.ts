/**
 * The Sandbox wallet's notification feed, served under the backend's function names (`wallet/notifications:list`,
 * `unreadCount`, `markRead`, `markAllRead` and `clearAll`), so the header bell, its panel and Portfolio 2's For you
 * read the Sandbox the way they read a chain.
 *
 * The feed is rebuilt from the engine's own records on every read: the history the starter wallet opens with, one
 * item per Sandbox action (the `transactions` ledger), Umbrella cooldowns as they start and end, and health alerts
 * when an action leaves an account below the alert level. Nothing has to write a notification while an action runs,
 * so the action code stays as it is, and a session saved before this feed existed still gets its history. The one
 * stored row per wallet (`notificationState`) holds what the visitor read or cleared.
 *
 * Titles are the backend's English phrases, which the app translates (site-chrome/notification-feed.ts). Bodies are
 * names, amounts and health factors, so they read the same in every language.
 */

import { v } from "../values"
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server"
import { requireSandboxWallet } from "../sandbox/auth"
import { nowLine, readCheckinFires } from "./askCheckins"
import { readPointsLedger } from "../sandbox/rewards"
import { redeemableSteps } from "@/convex/lib/redemptionRules"
import { SANDBOX_REDEMPTION } from "../sandbox/rewardsPoints"
import {
  catalogMultiplyNetApyPct,
  getMultiplyMarketById,
  MULTIPLY_MARKET_CATALOG,
} from "@sandbox/app/lib/multiply-system/catalog"
import { liquidationThresholdPctFromMaxLtvPct } from "@sandbox/app/lib/borrow-system/liquidation-threshold"
import { sandboxLoopMarketHref } from "@sandbox/app/lib/multiply-system/loop-links"
import {
  checkinItems,
  criticalOf,
  DIGEST_PERIOD_MS,
  finishDigest,
  positionItems,
  STUCK_TX_MS,
  type Digest,
  type DigestItem,
} from "@/convex/lib/digest"
import { marketHref } from "@/app/lib/market-address/book"

export type NotificationCategory = "earn" | "borrow" | "loop" | "rewards" | "positions"

/** A row of `wallet/notifications:list`, in the backend's shape. */
export type NotificationRow = {
  id: string
  category: NotificationCategory
  kind: string
  title: string
  body: string
  href?: string
  createdAt: number
  read: boolean
}

/** A feed item before the visitor's read and clear marks apply. */
export type FeedItem = Omit<NotificationRow, "read"> & {
  /** History starts read, except the items a first visit should notice. */
  readByDefault?: boolean
}

export type FeedTransaction = {
  id: string
  intentId?: string
  product: string
  kind: string
  status: string
  marketSlug?: string
  assetId?: string
  amountUsd: number
  multiplierBefore?: number
  multiplierAfter?: number
  swapInputSymbol?: string
  swapOutputSymbol?: string
  swapInputAmount?: number
  swapOutputAmount?: number
  at: number
}

export type FeedTranche = {
  id: string
  marketId: string
  amountUsd6: string
  startedAt: number
  endsAt: number
  status: string
  updatedAt: number
}

export type FeedRiskSnapshot = {
  at: number
  spokes: ReadonlyArray<{ spokeId: string; healthFactorWad: string | null }>
  /** Health per Borrow market with debt; snapshots written before it carry only `spokes`. */
  markets?: ReadonlyArray<{ marketSlug: string; healthFactorWad: string | null }>
  /** The latest entry, valued at today's prices (`withLiveBorrowHealth`). */
  live?: boolean
}

export type FeedLoop = {
  marketSlug: string
  status: string
  healthFactor?: number | "infinity"
  openedAt: number
  lastUpdatedAt: number
}

/** Display names from the engine's `markets` catalog. */
export type FeedNames = {
  /** A token symbol (lend, asset), a pair (pool) or a loop's name (multiply). */
  market(scope: "lend" | "asset" | "pool" | "multiply", slug: string | undefined): string | undefined
  /** A Borrow venue by spoke id, such as "Uniswap v3 Stable LPs". */
  spoke(spokeId: string): string | undefined
}

/** One crossing of an Ask AI check-in (wallet/askCheckins.ts). */
export type FeedCheckinFire = { id: string; title: string; kind: "price" | "health" | "rate"; at: number; value: number; threadId?: string }

/** A check-in's notification opens the chat that set it (`/ask?chat=…`, ask-ai-page-client), else a new chat. */
const checkinHref = (fire: Pick<FeedCheckinFire, "threadId">) => (fire.threadId ? `/ask?chat=${encodeURIComponent(fire.threadId)}` : "/ask")

export type FeedRecords = {
  /** Absent from callers before check-ins. */
  checkinFires?: readonly FeedCheckinFire[]
  transactions: readonly FeedTransaction[]
  tranches: readonly FeedTranche[]
  riskSnapshots: readonly FeedRiskSnapshot[]
  loops: readonly FeedLoop[]
  names: FeedNames
}

/** What the visitor did with the feed: single reads, and the times of the last "Mark all read" and "Clear All". */
export type FeedState = { readIds: readonly string[]; readThrough: number; clearedThrough: number }

const HOUR_MS = 3_600_000

/**
 * The backend's alert levels (services/convex lib/preferences.ts and alerts.ts): the default health alert, the
 * liquidation-risk alert, and how far health must recover before an alert can fire again. The default is the one
 * Settings → Alerts shows for a wallet that never set one (app-settings.ts: below 2), so an engine read
 * without the app's alerts never fires at another level.
 */
export const HEALTH_ALERT_BELOW = 2
export const LIQUIDATION_RISK_BELOW = 1.05
const REARM_MARGIN = 0.1

/**
 * Settings → Alerts, as the app passes them to `list` and `unreadCount` (the backend reads the same fields from the
 * wallet profile, lib/notifications.ts `alertAllowed`): the health alert level, and which kinds show. Health alerts and
 * cooldowns always show.
 */
export type FeedAlerts = {
  /** Per-position alert levels set in the drawer's Things to watch. */
  positions?: ReadonlyArray<{ key: string; below: number }>
  healthFactorBelow: number
  liquidationRisk: boolean
  rewardsReady: boolean
  rateChanges: boolean
  transactionUpdates: boolean
}

export const DEFAULT_FEED_ALERTS: FeedAlerts = {
  healthFactorBelow: HEALTH_ALERT_BELOW,
  liquidationRisk: true,
  rewardsReady: true,
  rateChanges: false,
  transactionUpdates: true,
}

/** A position's alert level: its own (set from its row in Things to watch), else the Settings level. */
const positionAlertLevel = (alerts: FeedAlerts, key: string) =>
  alerts.positions?.find((p) => p.key === key)?.below ?? alerts.healthFactorBelow

const alertsValidator = v.optional(
  v.object({
    healthFactorBelow: v.number(),
    liquidationRisk: v.boolean(),
    rewardsReady: v.boolean(),
    rateChanges: v.boolean(),
    transactionUpdates: v.boolean(),
    positions: v.optional(v.array(v.object({ key: v.string(), below: v.number() }))),
  }),
)

function alertAllowed(kind: string, alerts: FeedAlerts): boolean {
  switch (kind) {
    case "tx":
    case "tx-failed":
      return alerts.transactionUpdates
    case "liquidation-risk":
      return alerts.liquidationRisk
    case "rewards-ready":
      return alerts.rewardsReady
    case "rate-change":
      return alerts.rateChanges
    default:
      return true
  }
}

/** The backend's `list` limits and unread cap. */
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 100
const UNREAD_CAP = 100
/** Single read marks kept per wallet; older ones have left the feed or are covered by "Mark all read". */
const MAX_READ_IDS = 500
/** Ids one `markRead` call takes (one card can stand for a few notifications). */
const MAX_MARK_IDS = 50

/** Rows the session wrote when it opened: the starter portfolio (`onboarding-…`) and demo fixtures (`seed-…`). */
const STARTER_INTENT = /^(onboarding|seed)-/

/** Every fixed phrase the feed writes (its titles and one fixed body); the app has a translation for each. */
export const FEED_PHRASES = [
  "Deposit confirmed",
  "Withdrawal confirmed",
  "Position pledged",
  "Position withdrawn",
  "Borrow confirmed",
  "Repayment confirmed",
  "Transaction confirmed",
  "Transaction failed",
  "Position liquidated",
  "Leverage opened",
  "Leverage increased",
  "Leverage reduced",
  "Leverage closed",
  "Swap filled",
  "Stake confirmed",
  "Unstake confirmed",
  "Rewards claimed",
  "Cooldown started",
  "Cooldown complete",
  "Health factor is low",
  "Liquidation risk",
  "Rewards ready to redeem",
  "From your Earn, Borrow and Leverage activity",
] as const
type Phrase = (typeof FEED_PHRASES)[number]

const usdFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const usd = (value: number) => usdFormat.format(Number.isFinite(value) ? value : 0)
const tokens = (value: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: Math.abs(value) >= 1 ? 2 : 6 }).format(value)
const leverage = (value: number) => `${value.toFixed(1)}×`
const line = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" · ")

/** A token symbol from an id such as "gho" or "uni-v2:gho". */
function symbolOf(id: string | undefined): string | undefined {
  return id ? id.slice(id.lastIndexOf(":") + 1).toUpperCase() : undefined
}

/**
 * When the session opened, which is when its demo fixtures were written (`seed-…`); without them, its last starter
 * row. Everything up to then is the wallet's history. The fixtures come first because sessions saved before the
 * starter dates were fixed can hold a starter loop dated after the claim.
 */
export function sessionStartAt(transactions: readonly FeedTransaction[]): number | null {
  let seeded: number | null = null
  let starter: number | null = null
  for (const tx of transactions) {
    if (tx.intentId?.startsWith("seed-")) seeded = Math.max(seeded ?? 0, tx.at)
    else if (tx.intentId && STARTER_INTENT.test(tx.intentId)) starter = Math.max(starter ?? 0, tx.at)
  }
  return seeded ?? starter
}

type Copy = { category: NotificationCategory; title: Phrase; body: string; href: string }

/** A liquidation is the engine's own `liquidate` row on a Borrow position or a loop (sandbox/liquidations.ts). */
const isLiquidation = (tx: FeedTransaction) => tx.kind === "liquidate" && (tx.product === "borrow" || tx.product === "multiply")

function transactionCopy(tx: FeedTransaction, names: FeedNames): Copy {
  const amount = usd(tx.amountUsd)
  // Under Positions, as the backend notifies a liquidation: the position's name and the debt the liquidator repaid.
  if (isLiquidation(tx)) {
    const name = tx.product === "borrow" ? names.market("pool", tx.marketSlug) : (names.market("multiply", tx.marketSlug) ?? tx.marketSlug)
    return { category: "positions", title: "Position liquidated", body: line(name, amount), href: "/portfolio" }
  }
  switch (tx.product) {
    case "lend": {
      const titles: Record<string, Phrase> = {
        deposit: "Deposit confirmed",
        withdraw: "Withdrawal confirmed",
        claim: "Rewards claimed",
      }
      const token = names.market("lend", tx.marketSlug) ?? symbolOf(tx.marketSlug)
      return { category: "earn", title: titles[tx.kind] ?? "Transaction confirmed", body: line(token, amount), href: "/earn" }
    }
    case "borrow": {
      const titles: Record<string, Phrase> = {
        deposit: "Position pledged",
        withdraw: "Position withdrawn",
        borrow: "Borrow confirmed",
        repay: "Repayment confirmed",
        claim: "Rewards claimed",
      }
      const pool = names.market("pool", tx.marketSlug)
      // Borrow and repay name the debt token first; the other kinds move the pledged pool itself.
      const debt = tx.kind === "borrow" || tx.kind === "repay" ? (names.market("asset", tx.assetId) ?? symbolOf(tx.assetId)) : null
      return { category: "borrow", title: titles[tx.kind] ?? "Transaction confirmed", body: line(debt, pool, amount), href: "/borrow" }
    }
    case "multiply": {
      const name = names.market("multiply", tx.marketSlug) ?? tx.marketSlug
      const before = tx.multiplierBefore
      const after = tx.multiplierAfter
      // A loop that had no leverage before this action was opened by it.
      const opened = tx.kind === "multiply" && !(before !== undefined && before > 1.001)
      const title: Phrase =
        tx.kind === "deleverage"
          ? "Leverage reduced"
          : tx.kind === "close"
            ? "Leverage closed"
            : opened
              ? "Leverage opened"
              : "Leverage increased"
      const change =
        tx.kind === "close"
          ? null
          : opened
            ? after !== undefined && leverage(after)
            : before !== undefined && after !== undefined && `${leverage(before)} → ${leverage(after)}`
      return { category: "loop", title, body: line(name, change), href: "/leverage" }
    }
    case "swap": {
      const body =
        tx.swapInputSymbol && tx.swapOutputSymbol
          ? `${tokens(tx.swapInputAmount ?? 0)} ${tx.swapInputSymbol} → ${tokens(tx.swapOutputAmount ?? 0)} ${tx.swapOutputSymbol}`
          : amount
      return { category: "earn", title: "Swap filled", body, href: "/actions/swap" }
    }
    case "umbrella": {
      const titles: Record<string, Phrase> = {
        stake: "Stake confirmed",
        unstake: "Unstake confirmed",
        claim: "Rewards claimed",
      }
      return {
        category: "earn",
        title: titles[tx.kind] ?? "Transaction confirmed",
        body: line(symbolOf(tx.marketSlug), amount),
        href: "/umbrella",
      }
    }
    case "rewards":
      // Sandbox rewards pay AVA at $1 each, so the amount is the token count.
      return { category: "rewards", title: "Rewards claimed", body: `${tokens(tx.amountUsd)} AVA`, href: "/rewards" }
    default:
      return { category: "earn", title: "Transaction confirmed", body: amount, href: "/portfolio" }
  }
}

function transactionItem(tx: FeedTransaction, names: FeedNames): FeedItem | null {
  // A pending row has no outcome yet, and demo fixtures are written when the session opens, not by the visitor.
  if (tx.status === "pending" || tx.intentId?.startsWith("seed-")) return null
  // A cooldown's start comes from its tranche, which also tells when it ends.
  if (tx.product === "umbrella" && tx.kind === "startCooldown") return null
  const copy = transactionCopy(tx, names)
  const failed = tx.status === "failed"
  const title: Phrase = failed ? "Transaction failed" : copy.title
  return {
    id: `tx:${tx.id}`,
    category: copy.category,
    kind: failed ? "tx-failed" : isLiquidation(tx) ? "liquidation" : "tx",
    title,
    body: copy.body,
    href: copy.href,
    createdAt: tx.at,
    // The starter portfolio is history, whatever its dates.
    ...(tx.intentId && STARTER_INTENT.test(tx.intentId) ? { readByDefault: true } : {}),
  }
}

function cooldownItems(tranches: readonly FeedTranche[], now: number): FeedItem[] {
  const items: FeedItem[] = []
  for (const tranche of tranches) {
    const body = line(symbolOf(tranche.marketId), usd(Number(tranche.amountUsd6) / 1_000_000))
    const base = { category: "earn" as const, kind: "cooldown", body, href: "/umbrella" }
    const started: Phrase = "Cooldown started"
    items.push({ ...base, id: `cooldown:${tranche.id}:started`, title: started, createdAt: tranche.startedAt })
    // A tranche unstaked or slashed away before its cooldown ended never became withdrawable.
    const goneEarly = tranche.status === "consumed" && tranche.updatedAt < tranche.endsAt
    if (now >= tranche.endsAt && !goneEarly) {
      const complete: Phrase = "Cooldown complete"
      items.push({ ...base, id: `cooldown:${tranche.id}:ready`, title: complete, createdAt: tranche.endsAt })
    }
  }
  return items
}

/** A WAD (1e18) health factor; no debt reads as no limit. */
function healthOf(wad: string | null): number {
  if (wad === null) return Number.POSITIVE_INFINITY
  const value = Number(wad) / 1e18
  return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY
}

type Notified = { health: boolean; risk: boolean }
const NOTHING_NOTIFIED: Notified = { health: false, risk: false }

/**
 * The backend's alert rule (alerts.ts `nextHealthState`): each alert fires when health crosses below its level, and
 * fires again only after health has recovered past the level plus the margin.
 */
export function stepHealthAlerts(
  prev: Notified,
  hf: number,
  threshold: number = HEALTH_ALERT_BELOW,
): { next: Notified; health: boolean; risk: boolean } {
  const next = { ...prev }
  let health = false
  let risk = false
  if (hf < threshold) {
    health = !prev.health
    next.health = true
  } else if (hf >= threshold + REARM_MARGIN) next.health = false
  if (hf < LIQUIDATION_RISK_BELOW) {
    risk = !prev.risk
    next.risk = true
  } else if (hf >= LIQUIDATION_RISK_BELOW + REARM_MARGIN) next.risk = false
  return { next, health, risk }
}

function healthItem(id: string, kind: "health" | "liquidation-risk", body: string, href: string, at: number): FeedItem {
  const title: Phrase = kind === "health" ? "Health factor is low" : "Liquidation risk"
  return {
    id,
    category: "positions",
    kind,
    title,
    body,
    href,
    createdAt: at,
  }
}

/**
 * Borrow alerts from the risk history every Borrow action appends, one Borrow market at a time: each market is its
 * own account (credit-engine `calculateMarketCreditMetrics`), so one market's low health is not hidden by another's
 * on the same Spoke. A snapshot written before markets were recorded falls back to its Spokes.
 */
function borrowHealthItems(snapshots: readonly FeedRiskSnapshot[], names: FeedNames, alerts: FeedAlerts): FeedItem[] {
  const items: FeedItem[] = []
  const notified = new Map<string, Notified>()
  for (const snapshot of [...snapshots].sort((a, b) => a.at - b.at)) {
    const accounts = snapshot.markets
      ? snapshot.markets.map((market) => ({
          key: `market:${market.marketSlug}`,
          name: names.market("pool", market.marketSlug) ?? market.marketSlug,
          healthFactorWad: market.healthFactorWad,
        }))
      : snapshot.spokes.map((spoke) => ({
          key: spoke.spokeId,
          name: names.spoke(spoke.spokeId) ?? spoke.spokeId,
          healthFactorWad: spoke.healthFactorWad,
        }))
    const seen = new Set<string>()
    for (const account of accounts) {
      seen.add(account.key)
      const hf = healthOf(account.healthFactorWad)
      // Each market at its own level (set from its row), else the Settings level, as the digest and the backend.
      const step = stepHealthAlerts(notified.get(account.key) ?? NOTHING_NOTIFIED, hf, positionAlertLevel(alerts, account.key))
      notified.set(account.key, step.next)
      const body = line(account.name, hf.toFixed(2))
      if (step.health) items.push(healthItem(`health:${account.key}:${snapshot.at}`, "health", body, "/portfolio", snapshot.at))
      if (step.risk) {
        items.push(healthItem(`liquidation-risk:${account.key}:${snapshot.at}`, "liquidation-risk", body, "/portfolio", snapshot.at))
      }
    }
    // An alert still on reads the account's latest health, the figure Portfolio shows, not the one it fired at.
    for (const account of snapshot.live ? accounts : []) {
      const on = notified.get(account.key)
      for (const kind of ["health", "liquidation-risk"] as const) {
        if (!(kind === "health" ? on?.health : on?.risk)) continue
        const item = items.findLast((entry) => entry.id.startsWith(`${kind}:${account.key}:`))
        if (item) item.body = line(account.name, healthOf(account.healthFactorWad).toFixed(2))
      }
    }
    // An account missing from a snapshot holds no debt any more, so its alerts can fire again.
    for (const key of [...notified.keys()]) if (!seen.has(key)) notified.delete(key)
  }
  return items
}

/** Loop alerts from each open loop's health after its last action. */
function loopHealthItems(loops: readonly FeedLoop[], names: FeedNames, alerts: FeedAlerts): FeedItem[] {
  const items: FeedItem[] = []
  for (const loop of loops) {
    if (loop.status !== "open" || typeof loop.healthFactor !== "number") continue
    if (loop.healthFactor >= positionAlertLevel(alerts, `loop:${loop.marketSlug}`) && loop.healthFactor >= LIQUIDATION_RISK_BELOW) continue
    // With Liquidation risk off, a loop that low still gets the health alert, as the backend sends both.
    const kind = loop.healthFactor < LIQUIDATION_RISK_BELOW && alerts.liquidationRisk ? "liquidation-risk" : "health"
    const body = line(names.market("multiply", loop.marketSlug) ?? loop.marketSlug, loop.healthFactor.toFixed(2))
    items.push(healthItem(`${kind}:loop:${loop.marketSlug}:${loop.lastUpdatedAt}`, kind, body, "/leverage", loop.lastUpdatedAt))
  }
  return items
}

/**
 * The history a new Sandbox wallet opens with, besides its starter rows (pledges, supplies and loops dated up to three
 * weeks back) and its Umbrella cooldown: a filled swap and points ready to redeem, both unread so the bell and For you
 * have something to show on a first visit. A starter loop's health alert comes from its live health
 * (`loopHealthItems`), never a fixed figure that disagrees with Portfolio.
 */
function starterHistory(startAt: number): FeedItem[] {
  return [
    {
      id: `history:${startAt}:rewards`,
      category: "rewards",
      kind: "rewards-ready",
      title: "Rewards ready to redeem" satisfies Phrase,
      body: "From your Earn, Borrow and Leverage activity" satisfies Phrase,
      href: "/rewards",
      createdAt: startAt - 3 * HOUR_MS,
      readByDefault: false,
    },
    {
      id: `history:${startAt}:fill`,
      category: "earn",
      kind: "tx",
      title: "Swap filled" satisfies Phrase,
      body: "2,500 USDC → 2,497.10 USDT",
      href: "/actions/swap",
      createdAt: startAt - 9 * HOUR_MS,
      readByDefault: false,
    },
  ]
}

/**
 * Every item of the wallet's feed at `now` that the wallet's alert settings let through; `applyFeedState` orders them
 * and applies the read marks.
 */
export function buildFeed(records: FeedRecords, now: number, alerts: FeedAlerts = DEFAULT_FEED_ALERTS): FeedItem[] {
  const startAt = sessionStartAt(records.transactions)
  const items: FeedItem[] = [
    ...records.transactions.flatMap((tx) => transactionItem(tx, records.names) ?? []),
    ...cooldownItems(records.tranches, now),
    ...borrowHealthItems(records.riskSnapshots, records.names, alerts),
    ...loopHealthItems(records.loops, records.names, alerts),
    ...(startAt === null ? [] : starterHistory(startAt)),
    // The backend writes the same row (askAICheckins.ts run): kind "ask-checkin", the check-in as its title.
    ...(records.checkinFires ?? []).map(
      (fire): FeedItem => ({ id: fire.id, category: "positions", kind: "ask-checkin", title: fire.title, body: nowLine(fire.kind, fire.value), href: checkinHref(fire), createdAt: fire.at }),
    ),
  ]
  return items
    .filter((item) => item.createdAt <= now && alertAllowed(item.kind, alerts))
    .map((item) => ({ ...item, readByDefault: item.readByDefault ?? (startAt !== null && item.createdAt <= startAt) }))
}

/** The rows `list` returns: cleared items dropped, read marks applied, newest first. */
export function applyFeedState(items: readonly FeedItem[], state: FeedState | null): NotificationRow[] {
  const readIds = new Set(state?.readIds ?? [])
  const readThrough = state?.readThrough ?? 0
  const clearedThrough = state?.clearedThrough ?? 0
  return items
    .filter((item) => item.createdAt > clearedThrough)
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .map(({ readByDefault, ...item }) => ({
      ...item,
      read: Boolean(readByDefault) || readIds.has(item.id) || item.createdAt <= readThrough,
    }))
}

type Ctx = QueryCtx | MutationCtx

type StoredLoop = FeedLoop & { collateralAmount?: number; debtValueUsd?: number }

/**
 * A loop's health at today's price, as Loop and Portfolio show it (app/lib/sandbox-mode/loop-adapter.ts
 * `sandboxLoopPositions`): collateral tokens x the collateral's oracle price (else the catalog's) x the market's
 * liquidation threshold / debt. Falls back to the stored figure when the market or amounts are unknown.
 */
export function liveLoopHealthFactor(loop: StoredLoop, oraclePriceUsd: number | null): FeedLoop["healthFactor"] {
  const market = getMultiplyMarketById(loop.marketSlug)
  const debt = loop.debtValueUsd
  if (!market || typeof loop.collateralAmount !== "number" || typeof debt !== "number") return loop.healthFactor
  if (!(debt > 0)) return "infinity"
  const priceUsd = oraclePriceUsd ?? market.collateralAsset.priceUsd
  if (!(Number.isFinite(priceUsd) && priceUsd > 0)) return loop.healthFactor
  return (loop.collateralAmount * priceUsd * market.risk.liquidationThreshold) / debt
}

/** The oracle price Loop reads for a collateral symbol: any row not marked invalid. */
export async function loopOraclePriceUsd(ctx: Ctx, symbol: string): Promise<number | null> {
  const row = await ctx.db
    .query("tokenPrices")
    .withIndex("by_symbol", (q) => q.eq("symbol", symbol.toLowerCase()))
    .unique()
  if (!row || row.status === "invalid" || !Number.isFinite(row.priceUsd) || row.priceUsd <= 0) return null
  return row.priceUsd
}

async function liveLoops(ctx: Ctx, loops: readonly StoredLoop[]): Promise<FeedLoop[]> {
  return Promise.all(
    loops.map(async (loop) => {
      if (loop.status !== "open") return loop
      const symbol = getMultiplyMarketById(loop.marketSlug)?.collateralAsset.symbol
      const price = symbol ? await loopOraclePriceUsd(ctx, symbol) : null
      return { ...loop, healthFactor: liveLoopHealthFactor(loop, price) }
    }),
  )
}

/** The wallet's open loops' health at today's prices, as Loop and Portfolio show it (Ask AI's health check-ins). */
export async function liveLoopHealthFactors(ctx: Ctx, wallet: string): Promise<number[]> {
  return (await liveLoopHealth(ctx, wallet)).map((row) => row.health)
}

/** Each open loop's market and health at today's prices. */
export async function liveLoopHealth(ctx: Ctx, wallet: string): Promise<Array<{ market: string; health: number }>> {
  const loops = await ctx.db
    .query("positions")
    .withIndex("by_wallet_product", (q) => q.eq("wallet", wallet).eq("product", "multiply"))
    .collect()
  return (await liveLoops(ctx, loops)).flatMap((loop) =>
    loop.status === "open" && typeof loop.healthFactor === "number" && Number.isFinite(loop.healthFactor) ? [{ market: loop.marketSlug, health: loop.healthFactor }] : [],
  )
}

type BorrowPositionRow = { _id: string; marketSlug: string }
type BorrowBalanceRow = { state: string; marketId?: string; amount: number; valueUsd: number }

/**
 * Borrow positions valued at today's prices, as Portfolio values a Borrow market: pledged LP tokens x the pool's price
 * (`collateralUsd`), that x its liquidation threshold (`liquidationUsd`), and the debt owed repriced to its token's
 * oracle price (`debtUsd`). Null when a pledge has no price or no token count, so nothing is read off a guess.
 */
export async function liveBorrowValues(
  ctx: Ctx,
  positions: readonly BorrowPositionRow[],
  balances: readonly BorrowBalanceRow[],
): Promise<{ collateralUsd: number; liquidationUsd: number; debtUsd: number } | null> {
  let collateralUsd = 0
  let liquidationUsd = 0
  let debtUsd = 0
  for (const position of positions) {
    const [collateral, debts] = await Promise.all([
      ctx.db.query("positionCollateral").withIndex("by_position", (q) => q.eq("positionId", position._id)).collect(),
      ctx.db.query("positionDebt").withIndex("by_position", (q) => q.eq("positionId", position._id)).collect(),
    ])
    for (const row of collateral) {
      if (row.collateralEnabled === false) continue
      // The Sandbox lists no `pools` row: its market's own price and max LTV, as the ledger checks a borrow by.
      const pool = await ctx.db.query("pools").withIndex("by_slug", (q) => q.eq("slug", row.marketSlug)).unique()
      const market = await ctx.db.query("markets").withIndex("by_scope_slug", (q) => q.eq("scope", "pool").eq("slug", row.marketSlug)).unique()
      const pledged = balances.find((b) => b.state === "collateral" && b.marketId === row.marketSlug)
      const shares = Number(row.collateralShares) / 1e18
      const tokens = shares > 0 ? shares : (pledged?.amount ?? 0)
      const price = pool?.lpTokenPriceUsd ?? market?.priceUsd ?? 0
      // A balance row that still counts USD (about $1 a token) is no token count.
      const countsUsd = !(shares > 0) && pledged && Math.abs(pledged.valueUsd / pledged.amount - 1) < 1e-3 && price > 2
      const maxLtvPct = pool?.maxLtvPct ?? market?.maxLtvPct
      if ((!pool && maxLtvPct == null) || !(tokens > 0) || !(price > 0) || countsUsd) return null
      const thresholdPct = pool?.liquidationThresholdPct ?? liquidationThresholdPctFromMaxLtvPct(maxLtvPct ?? 75)
      collateralUsd += tokens * price
      liquidationUsd += (tokens * price * thresholdPct) / 100
    }
    for (const debt of debts) {
      const owed = (Number(debt.debtSharesUsd6) * Number(debt.debtIndexRay)) / 1e33
      const atBorrow = Number(debt.priceAtBorrowUsd6 ?? 0) / 1e6
      const now = atBorrow > 0 && debt.baseAssetId ? await loopOraclePriceUsd(ctx, debt.baseAssetId) : null
      const usd = owed > 0 ? owed : Number(debt.principalBorrowedUsd6) / 1e6
      debtUsd += now ? (usd * now) / atBorrow : usd
    }
  }
  return { collateralUsd, liquidationUsd, debtUsd }
}

/**
 * The risk history with its latest entry at today's prices, as Portfolio values each Borrow market: LP tokens x the
 * pool's price x its liquidation threshold / the debt owed. The stored entry values a starter pledge at its seeded USD,
 * so an alert read 1.36 beside Portfolio's 1.41. A market without a price or a token count keeps its stored figure.
 */
export async function withLiveBorrowHealth<T extends FeedRiskSnapshot>(ctx: Ctx, wallet: string, snapshots: readonly T[]): Promise<T[]> {
  const latest = snapshots.reduce<T | undefined>((last, row) => (!last || row.at >= last.at ? row : last), undefined)
  if (!latest?.markets?.length) return [...snapshots]
  const [positions, balances] = await Promise.all([
    ctx.db.query("positions").withIndex("by_wallet_product", (q) => q.eq("wallet", wallet).eq("product", "borrow")).collect(),
    ctx.db.query("walletBorrowBalances").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).collect(),
  ])
  const live = async (marketSlug: string): Promise<number | null> => {
    const open = positions.filter((position) => position.status === "open" && position.marketSlug === marketSlug)
    const values = await liveBorrowValues(ctx, open, balances)
    return values && values.debtUsd > 0 && values.liquidationUsd > 0 ? values.liquidationUsd / values.debtUsd : null
  }
  const markets = await Promise.all(
    latest.markets.map(async (market) => {
      const health = await live(market.marketSlug)
      return health === null ? market : { ...market, healthFactorWad: String(BigInt(Math.round(health * 1e9)) * 1_000_000_000n) }
    }),
  )
  return snapshots.map((row) => (row === latest ? { ...row, markets, live: true } : row))
}

async function readRecords(ctx: Ctx, wallet: string): Promise<FeedRecords> {
  const [transactions, tranches, riskSnapshots, loops, markets, checkinFires] = await Promise.all([
    ctx.db
      .query("transactions")
      .withIndex("by_wallet_at", (q) => q.eq("wallet", wallet))
      .collect(),
    ctx.db
      .query("umbrellaCooldownTranches")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .collect(),
    ctx.db
      .query("riskSnapshots")
      .withIndex("by_wallet_at", (q) => q.eq("wallet", wallet))
      .collect(),
    ctx.db
      .query("positions")
      .withIndex("by_wallet_product", (q) => q.eq("wallet", wallet).eq("product", "multiply"))
      .collect(),
    ctx.db.query("markets").collect(),
    readCheckinFires(ctx, wallet),
  ])
  const marketNames = new Map<string, string>()
  const venues = new Map<string, string>()
  for (const market of markets) {
    marketNames.set(`${market.scope}:${market.slug}`, market.scope === "multiply" ? market.name : market.symbol)
    if (market.scope === "pool" && market.spokeId && market.venueLabel && !venues.has(market.spokeId)) {
      venues.set(market.spokeId, market.venueLabel)
    }
  }
  return {
    checkinFires,
    transactions: transactions.map((row) => ({ ...row, id: String(row._id) })),
    tranches: tranches.map((row) => ({ ...row, id: String(row._id) })),
    riskSnapshots: await withLiveBorrowHealth(ctx, wallet, riskSnapshots),
    loops: await liveLoops(ctx, loops),
    names: {
      market: (scope, slug) => (slug ? marketNames.get(`${scope}:${slug}`) : undefined),
      spoke: (spokeId) => venues.get(spokeId),
    },
  }
}

async function readState(ctx: Ctx, wallet: string) {
  return ctx.db
    .query("notificationState")
    .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
    .unique()
}

async function readRows(ctx: Ctx, wallet: string, alerts?: FeedAlerts) {
  const [records, state] = await Promise.all([readRecords(ctx, wallet), readState(ctx, wallet)])
  return { rows: applyFeedState(buildFeed(records, Date.now(), alerts), state), state }
}

async function writeState(ctx: MutationCtx, wallet: string, current: { _id: string } | null, next: FeedState) {
  const fields = {
    readIds: [...next.readIds].slice(-MAX_READ_IDS),
    readThrough: next.readThrough,
    clearedThrough: next.clearedThrough,
    updatedAt: Date.now(),
  }
  if (current) await ctx.db.patch(current._id, fields)
  else await ctx.db.insert("notificationState", { wallet, ...fields })
}

/** The wallet's notifications, newest first: `limit` defaults to 50 and is at most 100. */
export const list = query({
  args: {
    wallet: v.string(),
    category: v.optional(v.string()),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
    alerts: alertsValidator,
  },
  handler: async (ctx, args): Promise<NotificationRow[]> => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const { rows } = await readRows(ctx, wallet, args.alerts)
    const requested = Number.isFinite(args.limit) ? Math.floor(args.limit as number) : DEFAULT_LIMIT
    const limit = Math.min(Math.max(requested, 1), MAX_LIMIT)
    const needle = args.search?.trim().toLowerCase().slice(0, 100) ?? ""
    return rows
      .filter(
        (row) =>
          (!args.category || row.category === args.category) &&
          (!needle || row.title.toLowerCase().includes(needle) || row.body.toLowerCase().includes(needle)),
      )
      .slice(0, limit)
  },
})

export const unreadCount = query({
  args: { wallet: v.string(), alerts: alertsValidator },
  handler: async (ctx, args): Promise<number> => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const { rows } = await readRows(ctx, wallet, args.alerts)
    return Math.min(rows.filter((row) => !row.read).length, UNREAD_CAP)
  },
})

/** Marks the given notifications read (a dismissed For you card, or a notification opened from the panel). */
export const markRead = mutation({
  args: { wallet: v.string(), ids: v.array(v.string()) },
  handler: async (ctx, args): Promise<{ updated: number }> => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const ids = args.ids.filter((id) => typeof id === "string" && id.length > 0 && id.length <= 200).slice(0, MAX_MARK_IDS)
    if (ids.length === 0) return { updated: 0 }
    const current = await readState(ctx, wallet)
    const known = new Set<string>(current?.readIds ?? [])
    const added = ids.filter((id) => !known.has(id))
    if (added.length === 0) return { updated: 0 }
    await writeState(ctx, wallet, current, {
      readIds: [...known, ...added],
      readThrough: current?.readThrough ?? 0,
      clearedThrough: current?.clearedThrough ?? 0,
    })
    return { updated: added.length }
  },
})

/** Marks every notification up to now read; returns how many were unread. */
export const markAllRead = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, args): Promise<{ updated: number }> => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const { rows, state } = await readRows(ctx, wallet)
    await writeState(ctx, wallet, state, {
      readIds: [],
      readThrough: Date.now(),
      clearedThrough: state?.clearedThrough ?? 0,
    })
    return { updated: rows.filter((row) => !row.read).length }
  },
})

/** Hides every notification up to now; later ones still arrive. Returns how many were hidden. */
export const clearAll = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, args): Promise<{ deleted: number }> => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const { rows, state } = await readRows(ctx, wallet)
    const now = Date.now()
    await writeState(ctx, wallet, state, { readIds: [], readThrough: now, clearedThrough: now })
    return { deleted: rows.length }
  },
})

// ---------------------------------------------------------------------------------------------------------------------
// The drawer's digest (services/convex lib/digest.ts), from the Sandbox wallet's simulated positions: a brief of what
// they earned over the last day, the items that need the visitor, what to watch (each borrow and loop with its health,
// and opportunities for what the wallet holds) and the critical moment. `previewCritical` shows that moment on demand.
// ---------------------------------------------------------------------------------------------------------------------

/** How long "Preview alert" keeps the critical banner up. */
export const PREVIEW_CRITICAL_MS = 10 * 60 * 1000
/** The scripted health a preview shows, so it reads like the real moment (labelled Preview, never stored). */
export const PREVIEW_HEALTH_FACTOR = 1.08
/** A loop's page. The Loop market id is `<multiply id>--<debt symbol>`; an id the catalog lost opens the Loop list. */
function loopHref(multiplyId: string): string {
  const market = getMultiplyMarketById(multiplyId)
  return market ? sandboxLoopMarketHref(market.id, market.borrowAsset.symbol) : "/leverage"
}

/** A held token worth less than this is not an opportunity. */
const IDLE_MIN_USD = 50
/** A Lend rate below this is not worth suggesting. */
const IDLE_MIN_APY_PCT = 2
/** A daily Lend rate move this large (points, or share of itself) is worth a line in the brief. */
const RATE_MOVE_PP = 0.25
const RATE_MOVE_RELATIVE = 0.15

const usd6 = (value: string | undefined) => {
  const n = Number(value ?? 0) / 1_000_000
  return Number.isFinite(n) ? n : 0
}

export type DigestPosition = {
  key: string
  subject: string
  href: string
  healthFactor: number | null
  at: number
}

export type DigestInputs = {
  now: number
  name: string | null
  alerts: FeedAlerts
  /** Open Lend supplies: value, rate and page. */
  supplies: ReadonlyArray<{ subject: string; slug: string; valueUsd: number; apyPct: number }>
  /** Open loops: equity and net rate. */
  loops: ReadonlyArray<{ subject: string; slug: string; equityUsd: number; netApyPct: number | null }>
  /** Borrow markets and loops with debt, with their live health. */
  positions: readonly DigestPosition[]
  tranches: readonly FeedTranche[]
  transactions: ReadonlyArray<FeedTransaction & { syntheticTxHash?: string }>
  /** Plain wallet holdings by symbol, in USD. */
  holdings: ReadonlyArray<{ symbol: string; valueUsd: number }>
  /** Lend markets by symbol with today's and yesterday's supply rate. */
  lendRates: ReadonlyArray<{ symbol: string; slug: string; apyPct: number; prevApyPct: number | null }>
  previewUntil: number
  /**
   * Each Loop market's headline Net APY (%) by its Multiply id, the figure the Loop list shows (`sandboxLoopMarkets` on
   * the market snapshot). Unset or missing a market: its catalog estimate.
   */
  loopNetApyPct?: ReadonlyMap<string, number>
  /**
   * Whether the wallet's available points reach one redemption step (services/convex lib/redemption.ts
   * `checkRewardsReady`). Unset: the item follows the history alone, as before.
   */
  rewardsRedeemable?: boolean
  /** Ask AI check-in crossings (wallet/askCheckins.ts); unset before check-ins. */
  checkinFires?: readonly FeedCheckinFire[]
  /** Feed ids the visitor read one at a time, and the time of the last "Mark all read". */
  readIds?: ReadonlySet<string>
  readThrough?: number
}

/** The digest of the Sandbox wallet from its records (pure, so tests can feed it). */
export function buildDigest(input: DigestInputs): Digest {
  const { now, alerts } = input
  const since = now - DIGEST_PERIOD_MS

  const { needs, watch } = positionItems(
    input.positions.map((p) => ({ ...p, alertBelow: positionAlertLevel(alerts, p.key) })),
  )

  for (const tranche of input.tranches) {
    if (tranche.status === "consumed" || tranche.status === "expired" || now < tranche.endsAt) continue
    const windowEndsAt = (tranche as FeedTranche & { windowEndsAt?: number }).windowEndsAt
    if (windowEndsAt !== undefined && now >= windowEndsAt) continue
    needs.push({
      id: `cooldown-ready:${tranche.id}`,
      kind: "cooldown-ready",
      // The withdrawal window closes; one closing soon ranks above a fresh one.
      urgency: windowEndsAt !== undefined && windowEndsAt - now < DIGEST_PERIOD_MS ? 80 : 60,
      subject: symbolOf(tranche.marketId) ?? tranche.marketId,
      href: "/umbrella",
      at: tranche.endsAt,
      amountUsd: Number(tranche.amountUsd6) / 1_000_000,
      ...(windowEndsAt !== undefined ? { endsAt: windowEndsAt } : {}),
    })
  }

  const claimed = input.transactions.some((tx) => tx.product === "rewards" && tx.status === "success")
  // A redemption is written to its own table, not the history, so the points balance decides when it is known: the
  // item read "Rewards ready" after a redemption had left the wallet below one step.
  const ready = input.rewardsRedeemable ?? !claimed
  if (alerts.rewardsReady && ready && input.transactions.length > 0) {
    needs.push({ id: "rewards-ready", kind: "rewards-ready", urgency: 35, subject: "", href: "/rewards", at: since })
  }

  needs.push(
    ...checkinItems(
      (input.checkinFires ?? []).map((fire) => ({
        id: fire.id,
        title: fire.title,
        body: nowLine(fire.kind, fire.value),
        href: checkinHref(fire),
        at: fire.at,
        read: Boolean(input.readIds?.has(fire.id)) || fire.at <= (input.readThrough ?? 0),
      })),
      since,
    ),
  )

  for (const tx of input.transactions) {
    if (tx.intentId?.startsWith("seed-")) continue
    const href = `/activity/${encodeURIComponent(tx.syntheticTxHash ?? tx.id)}`
    if (tx.status === "pending" && now - tx.at > STUCK_TX_MS) {
      needs.push({ id: `tx-pending:${tx.id}`, kind: "tx-pending", urgency: 70, subject: "", action: tx.kind, href, at: tx.at })
    } else if (tx.status === "failed" && tx.at > since) {
      needs.push({ id: `tx-failed:${tx.id}`, kind: "tx-failed", urgency: 50, subject: "", action: tx.kind, href, at: tx.at })
    }
  }

  // Opportunities: a held token Lend pays for, and a loop on a held token.
  const ratesBySymbol = new Map(input.lendRates.map((r) => [r.symbol.toUpperCase(), r]))
  const supplied = new Set(input.supplies.map((s) => s.slug))
  const idle = input.holdings
    .filter((h) => h.valueUsd >= IDLE_MIN_USD)
    .flatMap((h) => {
      const rate = ratesBySymbol.get(h.symbol.toUpperCase())
      return rate && rate.apyPct >= IDLE_MIN_APY_PCT ? [{ h, rate }] : []
    })
    .sort((a, b) => b.h.valueUsd * b.rate.apyPct - a.h.valueUsd * a.rate.apyPct)
    .slice(0, 2)
  for (const { h, rate } of idle) {
    watch.push({
      id: `earn-idle:${rate.slug}`,
      kind: "earn-idle",
      urgency: supplied.has(rate.slug) ? 15 : 25,
      subject: h.symbol.toUpperCase(),
      href: marketHref("earn", rate.slug),
      at: now,
      amountUsd: h.valueUsd,
      ratePct: rate.apyPct,
    })
  }
  const held = new Set(input.holdings.filter((h) => h.valueUsd >= IDLE_MIN_USD).map((h) => h.symbol.toUpperCase()))
  const looped = new Set(input.loops.map((l) => l.slug))
  // The Leverage list's own figure ("Leverage USDC/GHO up to 11.05%" beside the list's 20.81%).
  const loopApyPct = (m: (typeof MULTIPLY_MARKET_CATALOG)[number]) =>
    input.loopNetApyPct?.get(m.id) ?? m.economics.estimatedMaxApy * 100
  const loopFit = MULTIPLY_MARKET_CATALOG.filter(
    (m) => held.has(m.collateralAsset.symbol.toUpperCase()) && !looped.has(m.id) && m.ui.status === "active",
  ).sort((a, b) => loopApyPct(b) - loopApyPct(a))[0]
  if (loopFit) {
    watch.push({
      id: `loop-fit:${loopFit.id}`,
      kind: "loop-fit",
      urgency: 20,
      subject: `${loopFit.collateralAsset.symbol}/${loopFit.borrowAsset.symbol}`,
      href: sandboxLoopMarketHref(loopFit.id, loopFit.borrowAsset.symbol),
      at: now,
      ratePct: loopApyPct(loopFit),
    })
  }

  // The brief: a day's interest at today's rates, the best performer, and moves on rates the wallet earns.
  const earned =
    input.supplies.reduce((sum, s) => sum + (s.valueUsd * s.apyPct) / 100, 0) / 365 +
    input.loops.reduce((sum, l) => sum + (l.equityUsd * Math.max(0, l.netApyPct ?? 0)) / 100, 0) / 365
  const performers = [
    ...input.supplies.map((s) => ({ subject: s.subject, apyPct: s.apyPct, href: marketHref("earn", s.slug), weight: s.valueUsd })),
    ...input.loops.flatMap((l) =>
      l.netApyPct === null ? [] : [{ subject: l.subject, apyPct: l.netApyPct, href: loopHref(l.slug), weight: l.equityUsd }],
    ),
  ].filter((p) => p.weight > 0 && Number.isFinite(p.apyPct))
  const best = performers.sort((a, b) => b.apyPct - a.apyPct)[0] ?? null
  const rateMoves: DigestItem[] = []
  for (const s of input.supplies) {
    const rate = input.lendRates.find((r) => r.slug === s.slug)
    if (!rate || rate.prevApyPct === null) continue
    const delta = rate.apyPct - rate.prevApyPct
    const moved = Math.abs(delta) >= RATE_MOVE_PP || (rate.prevApyPct > 0 && Math.abs(delta) / rate.prevApyPct >= RATE_MOVE_RELATIVE)
    if (!moved) continue
    rateMoves.push({
      id: `rate-move:${rate.slug}:supply`,
      kind: "rate-move",
      urgency: delta < 0 ? 30 : 20,
      subject: s.subject,
      href: marketHref("earn", rate.slug),
      at: now,
      side: "supply",
      ratePct: rate.apyPct,
      prevRatePct: rate.prevApyPct,
    })
  }
  rateMoves.sort((a, b) => b.urgency - a.urgency)

  const finished = finishDigest({
    name: input.name,
    brief: {
      periodMs: DIGEST_PERIOD_MS,
      netValueUsd: null,
      changeUsd: null,
      earnedUsd: input.supplies.length + input.loops.length > 0 ? earned : null,
      best: best ? { subject: best.subject, apyPct: best.apyPct, href: best.href } : null,
      rateMoves: rateMoves.slice(0, 2),
    },
    needs,
    watch,
  })
  if (finished.critical || now >= input.previewUntil) return finished
  // The preview: the riskiest real position, marked so the banner says it is a preview.
  const riskiest = [...finished.needs, ...finished.watch]
    .filter((i) => typeof i.healthFactor === "number")
    .sort((a, b) => (a.healthFactor as number) - (b.healthFactor as number))[0]
  return {
    ...finished,
    critical: riskiest
      ? { ...riskiest, kind: "liquidation-risk", healthFactor: PREVIEW_HEALTH_FACTOR, preview: true }
      : (criticalOf(finished.needs) ?? null),
  }
}

function lastDays(rows: ReadonlyArray<{ day: string; supplyApyPct: number }>) {
  const sorted = [...rows].sort((a, b) => (a.day < b.day ? 1 : -1))
  return { today: sorted[0]?.supplyApyPct ?? null, yesterday: sorted[1]?.supplyApyPct ?? null }
}

async function readDigestInputs(ctx: Ctx, wallet: string, alerts: FeedAlerts): Promise<DigestInputs> {
  const now = Date.now()
  const [records, state, positions, balances, lendMarkets, profile, points] = await Promise.all([
    readRecords(ctx, wallet),
    readState(ctx, wallet),
    ctx.db
      .query("positions")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .collect(),
    ctx.db
      .query("walletBalances")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .collect(),
    ctx.db.query("lendMarkets").collect(),
    ctx.db
      .query("walletProfiles")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .unique(),
    readPointsLedger(ctx, wallet, now),
  ])
  const open = positions.filter((p) => p.status === "open")
  const loopNetApyPct = await readLoopNetApyPct()
  const lendRates = await Promise.all(
    lendMarkets.map(async (m) => {
      const rows = await ctx.db
        .query("lendDailyStats")
        .withIndex("by_slug_day", (q) => q.eq("slug", m.slug))
        .order("desc")
        .take(2)
      const { today, yesterday } = lastDays(rows)
      return { symbol: m.symbol, slug: m.slug, apyPct: today ?? 0, prevApyPct: yesterday }
    }),
  )
  const supplies = open
    .filter((p) => p.product === "lend" && usd6(p.suppliedUsd6) > 0)
    .map((p) => {
      const rate = lendRates.find((r) => r.slug === p.marketSlug)
      return {
        subject: records.names.market("lend", p.marketSlug) ?? symbolOf(p.marketSlug) ?? p.marketSlug,
        slug: p.marketSlug,
        valueUsd: usd6(p.suppliedUsd6),
        apyPct: p.supplyApyPct ?? rate?.apyPct ?? 0,
      }
    })
  const loopRows = open.filter((p) => p.product === "multiply")
  const liveLoopsBySlug = new Map(records.loops.map((l) => [l.marketSlug, l]))
  const loops = loopRows.map((p) => {
    const collateral = p.collateralValueUsd ?? 0
    const debt = p.debtValueUsd ?? 0
    return {
      subject: records.names.market("multiply", p.marketSlug) ?? p.marketSlug,
      slug: p.marketSlug,
      equityUsd: Math.max(0, collateral - debt),
      netApyPct: catalogMultiplyNetApyPct(p.marketSlug, collateral, debt),
    }
  })
  // Borrow health per market from the latest risk snapshot; loops from their live health.
  const latest = [...records.riskSnapshots].sort((a, b) => b.at - a.at)[0]
  const digestPositions: DigestPosition[] = []
  for (const m of latest?.markets ?? []) {
    if (m.healthFactorWad === null) continue
    digestPositions.push({
      key: `market:${m.marketSlug}`,
      subject: records.names.market("pool", m.marketSlug) ?? m.marketSlug,
      // Its button is "Repay now": the Repay form on this market, the pool page has none.
      href: `/actions/repay?market=${encodeURIComponent(m.marketSlug)}`,
      healthFactor: healthOf(m.healthFactorWad),
      at: latest!.at,
    })
  }
  for (const p of loopRows) {
    const live = liveLoopsBySlug.get(p.marketSlug)
    const hf = live?.healthFactor
    if (typeof hf !== "number") continue
    digestPositions.push({
      key: `loop:${p.marketSlug}`,
      subject: records.names.market("multiply", p.marketSlug) ?? p.marketSlug,
      href: loopHref(p.marketSlug),
      healthFactor: hf,
      at: p.lastUpdatedAt,
    })
  }
  const holdings = balances
    .filter((b) => (b.assetKind ?? "wallet") === "wallet" && b.sourceType === "wallet")
    .map((b) => ({ symbol: b.symbol ?? symbolOf(b.assetId) ?? b.assetId, valueUsd: usd6(b.valueUsd6) }))
  const preferences = (profile as { preferences?: { name?: string } } | null)?.preferences
  return {
    now,
    name: preferences?.name ?? null,
    alerts,
    supplies,
    loops,
    positions: digestPositions,
    tranches: records.tranches,
    transactions: records.transactions,
    holdings,
    lendRates,
    previewUntil: (state as { previewUntil?: number } | null)?.previewUntil ?? 0,
    loopNetApyPct,
    checkinFires: records.checkinFires,
    readIds: new Set(state?.readIds ?? []),
    readThrough: state?.readThrough ?? 0,
    rewardsRedeemable:
      points.sinceMs !== null &&
      redeemableSteps(points.summary.availablePoints, points.summary.activeRedemptions.reduce((sum, r) => sum + r.bps, 0), SANDBOX_REDEMPTION) > 0,
  }
}

/**
 * Each Loop market's headline Net APY (%), read the way the Loop list reads it: the market snapshot through
 * `sandboxLoopMarkets`. Null when the snapshot cannot be read: the digest then quotes the catalog's estimate.
 */
async function readLoopNetApyPct(): Promise<ReadonlyMap<string, number> | undefined> {
  try {
    const [{ resolveSnapshotQuery }, { sandboxLoopMarkets }] = await Promise.all([
      import("@sandbox/app/lib/sandbox-data/snapshot-resolver"),
      import("@/app/lib/sandbox-mode/loop-markets"),
    ])
    const rows = await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots")
    return new Map(
      sandboxLoopMarkets(Array.isArray(rows) ? rows : [])
        .filter((market) => Number.isFinite(market.netApyAtMax))
        .map((market) => [market.poolSlug, market.netApyAtMax * 100] as const),
    )
  } catch {
    return undefined
  }
}

/** The drawer's digest for the Sandbox wallet. */
export const digest = query({
  args: { wallet: v.string(), alerts: alertsValidator },
  handler: async (ctx, args): Promise<Digest> => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    return buildDigest(await readDigestInputs(ctx, wallet, args.alerts ?? DEFAULT_FEED_ALERTS))
  },
})

/** Shows the critical banner on the riskiest position for ten minutes, so the Sandbox can show what it looks like. */
export const previewCritical = mutation({
  args: { wallet: v.string(), on: v.boolean() },
  handler: async (ctx, args): Promise<{ previewUntil: number }> => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const current = await readState(ctx, wallet)
    const previewUntil = args.on ? Date.now() + PREVIEW_CRITICAL_MS : 0
    if (current) await ctx.db.patch(current._id, { previewUntil, updatedAt: Date.now() })
    else await ctx.db.insert("notificationState", { wallet, readIds: [], readThrough: 0, clearedThrough: 0, previewUntil, updatedAt: Date.now() })
    return { previewUntil }
  },
})
