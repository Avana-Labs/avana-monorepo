"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useConvexAuth, useQuery } from "convex/react"
import { isAddress } from "viem"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import {
  intentAsActivityRow,
  intentLabel,
  mergeInFlightIntents,
  withIntentTokens,
  type IntentActivityRow,
  type WalletIntent,
} from "@/app/lib/activity/intent-rows"
import { useIntentTokenHints } from "@/app/lib/activity/intent-token-hints"
import { useRememberedReceiptUsd } from "@/app/lib/activity/receipt-snapshots"
import { ChevronRight } from "@/app/components/icons"
import { TokenIcon } from "@/app/components/token-icon"
import { Skeleton } from "@/components/ui/skeleton"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio"
import { formatBorrowPairLabel, formatCompactUsd } from "@/app/lib/borrow-market-rows"
import { formatShortUnit } from "@/app/lib/currency/format"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { openExternal } from "@/app/lib/safe-links"
import { useWalletActivity } from "@/app/lib/activity/use-wallet-activity"
import { withoutIndexedSessionRows } from "@/app/lib/activity/indexed-session-rows"
import { useChainNowMs } from "@/app/lib/network-mode/chain-clock"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { activityReceiptLink, useActiveChainExplorerBase } from "@/app/lib/activity/receipt-links"
import { explorerName, explorerTxUrl } from "@/app/lib/activity/explorer"
import { cn } from "@/lib/utils"
import { formatDate, formatPointsValue } from "@/app/lib/format"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { TablePager, useTablePagination } from "@/app/components/table-pager"
import { LIST_ROW_ICON } from "@/app/lib/ui/list-row"
import {
  activityKindLabelKey,
  PORTFOLIO_ACTIVITY_KIND_CONFIG,
} from "@/app/components/detail-transaction-table/kind-configs"
import { plainFigure } from "@/app/lib/currency/locale-digits"
import { DetailTransactionRows } from "@/app/components/detail-transaction-table/DetailTransactionTable"
import type { TransactionKindConfig } from "@/app/components/detail-transaction-table/kind-configs"
import { formatWalletLabel, type DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"

/** The Activity table's labels: the wallet feed's own, with an LP's moves named as the list names them ("Remove"). */
const ACTIVITY_TABLE_KINDS: TransactionKindConfig = {
  labels: { ...PORTFOLIO_ACTIVITY_KIND_CONFIG.labels, "lp:pledge": "Pledge", "lp:withdraw": "Remove", "lp:addCollateral": "Increase" },
  tones: {
    ...PORTFOLIO_ACTIVITY_KIND_CONFIG.tones,
    "lp:pledge": PORTFOLIO_ACTIVITY_KIND_CONFIG.tones.pledge!,
    "lp:withdraw": PORTFOLIO_ACTIVITY_KIND_CONFIG.tones.withdraw!,
    "lp:addCollateral": PORTFOLIO_ACTIVITY_KIND_CONFIG.tones.addCollateral!,
  },
}

const MASK = "••••"
const ACTIVITY_PAGE_SIZE = 10
const ACTIVITY_MAX = 200

const LP_KIND_LABELS: Readonly<Record<string, string>> = { pledge: "Pledge", withdraw: "Remove", addCollateral: "Increase" }
const isLpMove = (row: Pick<PortfolioActivityRow, "kind" | "product">) =>
  (row.product === "borrow" || row.product === "pool") && Boolean(LP_KIND_LABELS[row.kind])
const LP_INTENT_KINDS: ReadonlySet<string> = new Set(["pledge", "addCollateral", "withdrawCollateral", "withdraw"])

export function kindLabel(row: Pick<PortfolioActivityRow, "kind" | "product">): string {
  if (isLpMove(row)) return LP_KIND_LABELS[row.kind]!
  return PORTFOLIO_ACTIVITY_KIND_CONFIG.labels[activityKindLabelKey(row.kind, row.product)] ?? intentLabel(row.kind)
}

/** A faucet grant names what it sent, never a guess. */
/** A row's action ("Leverage") and what it acted on ("CRV / crvUSD"): its title is the two together. The pair is named as
    the lists name it ("WETH / GHO", never "ETH/GHO"). */
export function activityRowParts(row: PortfolioActivityRow, t: (key: string) => string): { action: string; name: string } {
  const pair = inferActivityTokenSymbols(row)
  const name = pair
    ? `${formatBorrowPairLabel({ name: `${pair[0]} / ${pair[1]}` })}${isLpMove(row) || row.kind === "grant" ? " LP" : ""}`
    : row.kind === "grant"
      ? row.primaryLabel
      : inferActivityTokenSymbol(row)
  return { action: t(kindLabel(row)), name: name ?? "" }
}

export function activityRowTitle(row: PortfolioActivityRow, t: (key: string) => string): string {
  const { action, name } = activityRowParts(row, t)
  return `${action} ${name}`
}

function resolvesToLogo(symbol: string | undefined): symbol is string {
  return Boolean(symbol && getTokenIconMeta(symbol).iconUrl)
}

function firstLogoCandidate(candidates: Array<string | undefined>) {
  for (const candidate of candidates) {
    if (resolvesToLogo(candidate)) return getTokenIconMeta(candidate).symbol
  }
  return undefined
}

/** Otherwise we prefer the row's real market/asset data (`marketId`, which encodes the underlying token — "gho", "wsteth", "wbtc-weth-…") and only accept a candidate that maps to an actual logo, so label words that are NOT tokens ("claim") can never leak through as a letter-circle fallback. */
export function inferActivityTokenSymbol(row: PortfolioActivityRow): string {
  if (row.product === "rewards") return "AVA"

  const secondary = row.secondaryLabel.replace(/\s+claimed$/i, "").trim()
  const marketId = row.marketId?.trim()
  const scopedAsset = marketId?.includes(":") ? marketId.split(":").at(-1) : undefined
  const candidates = [
    scopedAsset,
    marketId,
    ...(marketId ? marketId.split(/[-_:]/).reverse() : []),
    secondary.split(/\s+/).at(-1),
    row.primaryLabel.trim().split(/\s+/).at(-1),
  ]
  const resolved = firstLogoCandidate(candidates)
  if (resolved) return resolved
  return "ETH"
}

function activityPairFromLabel(label: string | undefined): [string, string] | null {
  if (!label?.includes("/")) return null
  const symbols = label
    .replace(/\s+LP$/, "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => firstLogoCandidate([part]))
    .filter((symbol): symbol is string => Boolean(symbol))
  return symbols.length >= 2 ? [symbols[0]!, symbols[1]!] : null
}

export function inferActivityTokenSymbols(row: PortfolioActivityRow): [string, string] | null {
  const isPoolActivity =
    row.product === "pool" ||
    row.kind === "grant" ||
    (row.product === "borrow" && ["withdraw", "pledge", "addCollateral", "claim", "liquidation"].includes(row.kind))
  if (!isPoolActivity) return null

  const labeledPair = activityPairFromLabel(row.primaryLabel) ?? activityPairFromLabel(row.secondaryLabel)
  if (labeledPair) return labeledPair

  const slugParts = row.marketId?.split(/[-_:]/).filter(Boolean) ?? []
  const slugSymbols = slugParts
    .map((part) => firstLogoCandidate([part]))
    .filter((symbol): symbol is string => Boolean(symbol))
  return slugSymbols.length >= 2 ? [slugSymbols[slugSymbols.length - 2]!, slugSymbols[slugSymbols.length - 1]!] : null
}

export const AMOUNT_SIGN_BY_KIND: Record<PortfolioActivityRow["kind"], 1 | -1 | 0> = {
  borrow: 1,
  withdraw: 1,
  claim: 1,
  unstake: 1,
  reduce: 1,
  close: 1,
  supply: -1,
  repay: -1,
  pledge: -1,
  addLiquidity: 0,
  stake: -1,
  open: -1,
  addCollateral: -1,
  liquidation: -1,
  swap: 0,
  startCooldown: 0,
  rebalance: 0,
  interest: 0,
  // A loop or deleverage shows its total borrowed or repaid, which never left or reached the wallet.
  loop: 0,
  deleverage: 0,
  redeem: 0,
  grant: 1,
}

/** The smallest USD amount the feed prints; a smaller non-zero amount shows as "<$0.01". */
const SMALLEST_SHOWN_USD = 0.01

type PriceFor = (symbol: string) => number | undefined

/** A USD magnitude as the feed prints it: a non-zero amount under a cent reads as a bound, never "$0". */
function formatUsdMagnitude(magnitude: number) {
  if (magnitude > 0 && magnitude < SMALLEST_SHOWN_USD) return `<${formatCompactUsd(SMALLEST_SHOWN_USD)}`
  return formatCompactUsd(magnitude)
}

/** One unit for every row (new rows read "10 USDC" beside older rows in $): a row the indexer has not valued yet is valued here. */
export function usdFromTokenAmountLabel(label: string | undefined, priceFor: PriceFor | undefined): string | null {
  if (!label || !priceFor) return null
  let usd = 0
  for (const part of label.split(" + ")) {
    const [first, ...rest] = part.trim().split(/\s+/)
    const amount = first ? Number(plainFigure(first)) : Number.NaN
    const symbol = rest.join(" ")
    if (!Number.isFinite(amount) || !symbol) return null
    const price = priceFor(symbol)
    if (price === undefined || !Number.isFinite(price) || price <= 0) return null
    usd += Math.abs(amount) * price
  }
  return formatUsdMagnitude(usd)
}

/** Whether a label reads as one amount ("100 GHO", "$1,979.71"): never a pair's name or a list of tokens. */
const isOneAmount = (label: string) => /\d/.test(label.trim().split(/\s+/)[0] ?? "") && !/[/+]/.test(label)

/** The row's amount without a sign; its direction is the arrow beside it. */
export function formatRowAmount(row: PortfolioActivityRow, priceFor?: PriceFor) {
  if (row.amountUsd === undefined) {
    return usdFromTokenAmountLabel(row.tokenAmountLabel, priceFor) ?? row.tokenAmountLabel ?? "—"
  }
  const magnitude = Math.abs(row.amountUsd)
  if (row.product === "rewards" || row.kind === "redeem") return `${formatPointsValue(magnitude)} AVA`
  return formatUsdMagnitude(magnitude)
}

function amountToneClass(row: PortfolioActivityRow) {
  return AMOUNT_SIGN_BY_KIND[row.kind] === 0 ? "text-muted-foreground" : "text-foreground"
}

function AmountDirection({ row, t }: { row: PortfolioActivityRow; t: (key: string) => string }) {
  const sign = AMOUNT_SIGN_BY_KIND[row.kind]
  if (sign === 0) return null
  const label = sign > 0 ? t("Into your wallet") : t("Out of your wallet")
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-direction={sign > 0 ? "in" : "out"}
      className="text-[12px] leading-none text-muted-foreground"
    >
      {sign > 0 ? "↓" : "↑"}
    </span>
  )
}

function logicalActivityKey(row: PortfolioActivityRow) {
  if (!row.txHash) return `id\u0000${row.id}`
  return `${row.txHash}\u0000${row.product}\u0000${row.kind}\u0000${row.marketId ?? ""}`
}

function mergeActivityRows(
  indexedRows: readonly PortfolioActivityRow[],
  sessionRows: readonly PortfolioActivityRow[],
): PortfolioActivityRow[] {
  const byAction = new Map<string, PortfolioActivityRow>()
  for (const row of [...indexedRows, ...withoutIndexedSessionRows(sessionRows, indexedRows)]) {
    byAction.set(logicalActivityKey(row), row)
  }
  return [...byAction.values()].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
}

const NO_INTENTS: readonly WalletIntent[] = []

/** The signed-in wallet's transactions services/convex is following (`intents.listForWallet`); none in Sandbox, for a guest or before the session is authenticated. */
function useWalletIntents(walletId: string | null | undefined, sandbox: boolean): readonly WalletIntent[] {
  const { isAuthenticated } = useConvexAuth()
  const wallet = !sandbox && hasConvexClient && walletId && isAddress(walletId, { strict: false }) ? walletId : null
  // The newest 100 (the most `intents.listForWallet` returns): confirmed swaps and reverted transactions stay as rows.
  const intents = useQuery(api.intents.listForWallet, wallet && isAuthenticated ? { wallet, limit: 100 } : "skip") as
    readonly WalletIntent[] | undefined
  return intents ?? NO_INTENTS
}

type FeedItem = { type: "activity"; row: PortfolioActivityRow } | { type: "intent"; row: IntentActivityRow }

const shortHash = (hash: string) => `${hash.slice(0, 6)}…${hash.slice(-4)}`
const isHash = (value: string) => /^0x[0-9a-fA-F]{64}$/.test(value)

/** An in-flight row's token ("GHO", "WETH/USDC LP"), or nothing. */
function intentName(row: IntentActivityRow): string {
  if (!row.token) return ""
  if (!row.token.pairSymbol) return row.token.symbol
  return `${row.token.symbol}/${row.token.pairSymbol}${LP_INTENT_KINDS.has(row.kind) ? " LP" : ""}`
}

/** An in-flight row's title: its action and token ("Supply GHO", "Supply WETH/USDC"), or the action alone. */
function intentTitle(row: IntentActivityRow, label: string) {
  const name = intentName(row)
  return name ? `${label} ${name}` : label
}

/** An in-flight row's icon: its token's (a pair's two), else a plain dot (the ping dot while pending). */
function IntentIcon({
  row,
  pending,
  className,
  pairClassName,
}: {
  row: IntentActivityRow
  pending: boolean
  className: string
  pairClassName: string
}) {
  if (row.token?.pairSymbol) {
    return (
      <span className={cn("relative shrink-0", className)} aria-hidden>
        <TokenIcon symbol={row.token.symbol} size="sm" className={cn("absolute left-0 top-0", pairClassName)} />
        <TokenIcon
          symbol={row.token.pairSymbol}
          size="sm"
          className={cn("absolute bottom-0 right-0 rounded-full", pairClassName)}
        />
      </span>
    )
  }
  if (row.token) return <TokenIcon symbol={row.token.symbol} size="md" className={cn("shrink-0", className)} />
  return (
    <span className={cn("grid shrink-0 place-items-center rounded-full bg-muted", className)} aria-hidden>
      {pending ? <PendingDot /> : <span className="size-2 rounded-full bg-muted-foreground/50" />}
    </span>
  )
}

function PendingDot() {
  return (
    <span className="relative flex size-2 shrink-0" aria-hidden>
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand/60 motion-reduce:animate-none" />
      <span className="relative inline-flex size-2 rounded-full bg-brand" />
    </span>
  )
}

const LIST_ROW_SIZES = {
  default: { row: "grid-cols-[32px_minmax(0,1fr)_auto] py-3", ...LIST_ROW_ICON },
  large: { row: "grid-cols-[36px_minmax(0,1fr)_auto] py-3.5", icon: "size-9", pairIcon: "size-6" },
} as const

/** Rows older than the indexed window (30 days) show their date ("Oct 3") instead of an age. */
const DATED_AFTER_MS = 30 * 86_400_000

function formatRelativeTime(iso: string, nowMs: number = Date.now()) {
  const at = new Date(iso)
  const elapsedMs = Math.max(0, nowMs - at.getTime())
  if (elapsedMs >= DATED_AFTER_MS) {
    const sameYear = at.getFullYear() === new Date().getFullYear()
    return formatDate(at, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) })
  }
  const totalSeconds = Math.max(1, Math.floor(elapsedMs / 1000))

  if (totalSeconds < 60) return formatShortUnit(totalSeconds, "second")
  const totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60) return formatShortUnit(totalMinutes, "minute")
  const totalHours = Math.floor(totalMinutes / 60)
  if (totalHours < 24) return formatShortUnit(totalHours, "hour")
  return formatShortUnit(Math.floor(totalHours / 24), "day")
}

function dayGroup(iso: string, t: (key: string) => string, nowMs: number = Date.now()) {
  const at = new Date(iso)
  const key = `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`
  const today = new Date(nowMs)
  const yesterday = new Date(nowMs - 86_400_000)
  const same = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  const label = same(at, today)
    ? t("Today")
    : same(at, yesterday)
      ? t("Yesterday")
      : formatDate(at, { month: "short", day: "numeric", year: "numeric" })
  return { key, label }
}

export function RecentActivity({
  rows: seedRows,
  loading = false,
  walletId,
  pageSize,
  maxRows,
  rowSize = "default",
  variant = "rail",
  pager = "numbered",
  panelClassName,
  filter,
  groupByDate = false,
  onFeedRows,
  emptyState,
  receiptFrom,
  leadWithAction = false,
  table = false,
}: {
  /** A paged feed draws as the detail pages' Activity History table (the Portfolio's Activity tab). */
  table?: boolean
  receiptFrom?: string
  /** The Portfolio's rail from lg: each row's action in a muted line over its value and name, its age on the right;
      five rows, with no pager (the rail links to the full Activity page). */
  leadWithAction?: boolean
  groupByDate?: boolean
  /** Every row the feed holds, and whether older rows are still to load. */
  onFeedRows?: (rows: readonly PortfolioActivityRow[], more: boolean) => void
  emptyState?: React.ReactNode
  /** Only the rows this keeps (the full Activity page's product filter), in-flight rows included. */
  filter?: (row: PortfolioActivityRow) => boolean
  rows: PortfolioActivityRow[]
  /** The seed rows are still loading (Sandbox's engine): skeleton rows, never "No recent activity" for a moment. */
  loading?: boolean
  walletId?: string | null
  pageSize?: number
  maxRows?: number
  rowSize?: keyof typeof LIST_ROW_SIZES
  variant?: "rail" | "panel"
  pager?: "numbered" | "plain"
  panelClassName?: string
}) {
  const panel = variant === "panel"
  const lead = leadWithAction && !panel
  const listClass = cn(
    panel ? "flex flex-col" : "divide-y divide-border",
    lead && "lg:divide-y-0 lg:[&>li:nth-child(n+6)]:hidden",
  )
  const listRow = LIST_ROW_SIZES[rowSize]
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { t } = useTranslation()
  const router = useRouter()
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [limit, setLimit] = React.useState(ACTIVITY_PAGE_SIZE)
  const activity = useWalletActivity(walletId)
  const isLoadingConvex = activity.isLoading || loading
  const isLoadingMore = activity.isLoadingMore
  const hasMore = activity.hasMore

  const mergedRows = React.useMemo(() => mergeActivityRows(activity.rows, seedRows), [activity.rows, seedRows])
  const sortedRows = React.useMemo(
    () => (filter ? mergedRows.filter(filter) : mergedRows),
    [filter, mergedRows],
  )
  const chainNowMs = useChainNowMs()
  const indexedIds = React.useMemo(() => new Set(activity.rows.map((row) => row.id)), [activity.rows])

  const sandbox = useIsSandbox()
  const intents = useWalletIntents(walletId, sandbox)
  const tokenHints = useIntentTokenHints()
  const { pendingHashes, intentRows } = React.useMemo(() => {
    const merged = mergeInFlightIntents(intents, mergedRows)
    // Each in-flight row names its token: its receipt's, or (an approval) the action's it was sent for.
    const others = mergedRows.map((row) => {
      const pair = inferActivityTokenSymbols(row)
      return {
        at: row.at,
        product: row.product,
        kind: row.kind,
        token: pair ? { symbol: pair[0], pairSymbol: pair[1] } : { symbol: inferActivityTokenSymbol(row) },
      }
    })
    return { ...merged, intentRows: withIntentTokens(merged.intentRows, tokenHints, others) }
  }, [intents, mergedRows, tokenHints])
  // Swaps, Umbrella actions and anything the indexer has not stored yet are in-flight rows: they belong to a tab too.
  const intentActivity = React.useMemo(() => intentRows.map((row) => ({ row, as: intentAsActivityRow(row) })), [intentRows])
  React.useEffect(
    () =>
      onFeedRows?.(intentActivity.length ? [...mergedRows, ...intentActivity.map((item) => item.as)] : mergedRows, hasMore),
    [hasMore, intentActivity, mergedRows, onFeedRows],
  )
  const feed = React.useMemo<FeedItem[]>(() => {
    const items: FeedItem[] = [
      ...intentActivity.filter((item) => !filter || filter(item.as)).map(({ row }) => ({ type: "intent" as const, row })),
      ...sortedRows.map((row) => ({ type: "activity" as const, row })),
    ]
    return items.sort((a, b) => new Date(b.row.at).getTime() - new Date(a.row.at).getTime())
  }, [filter, intentActivity, sortedRows])
  const isPending = (txHash: string | undefined) => Boolean(txHash && pendingHashes.has(txHash.toLowerCase()))
  const pendingAnnouncement = feed
    .filter((item) => (item.type === "intent" ? item.row.status === "pending" : isPending(item.row.txHash)))
    .map((item) => `${item.type === "intent" ? t(item.row.label) : item.row.primaryLabel}: ${t("Pending")}`)
    .join(". ")

  const loadMore = React.useCallback(() => {
    if ((!hasMore && feed.length <= limit) || isLoadingMore) return
    if (hasMore && feed.length <= limit + ACTIVITY_PAGE_SIZE) activity.loadMore()
    setLimit((current) => Math.min(current + ACTIVITY_PAGE_SIZE, ACTIVITY_MAX))
  }, [activity, feed.length, hasMore, isLoadingMore, limit])

  const paged = pageSize !== undefined && pageSize > 0
  const capped = !paged && maxRows !== undefined && maxRows > 0
  const pagination = useTablePagination(feed, paged ? pageSize : ACTIVITY_PAGE_SIZE)
  const onLastPage = pagination.page >= pagination.pageCount - 1
  React.useEffect(() => {
    if (paged && onLastPage && hasMore && !isLoadingMore && feed.length < ACTIVITY_MAX) activity.loadMore()
  }, [activity, feed.length, hasMore, isLoadingMore, onLastPage, paged])
  const shownItems = paged ? pagination.pageItems : capped ? feed.slice(0, maxRows) : feed.slice(0, limit)
  const grouped = paged && groupByDate
  const dateGroups = React.useMemo(() => {
    if (!grouped) return [{ key: "all", label: null as string | null, items: shownItems }]
    const groups: { key: string; label: string | null; items: FeedItem[] }[] = []
    for (const item of shownItems) {
      const day = dayGroup(item.row.at, t)
      const last = groups.at(-1)
      if (last?.key === day.key) last.items.push(item)
      else groups.push({ ...day, items: [item] })
    }
    return groups
  }, [grouped, shownItems, t])

  const priceFor = useCanonicalPriceFor()
  const amount = (row: PortfolioActivityRow) => (showDollarAmounts ? formatRowAmount(row, priceFor) : MASK)
  const receiptUsd = useRememberedReceiptUsd()
  /** An in-flight transaction's amount, one figure in $: its receipt's, else its receipt's tokens at today's price. */
  const intentAmount = (row: IntentActivityRow) => {
    const label = row.token?.amountLabel
    const usd = receiptUsd(row.txHash)
    if (usd !== undefined) return formatUsdMagnitude(usd)
    return usdFromTokenAmountLabel(label, priceFor) ?? (label && isOneAmount(label) ? label : null)
  }
  /** A row's figure: an in-flight transaction's amount (else its short hash), else its amount. */
  const value = (item: FeedItem) =>
    item.type === "intent"
      ? ((amount) => (amount === null ? shortHash(item.row.txHash) : showDollarAmounts ? amount : MASK))(
          item.row.status === "failed" ? null : intentAmount(item.row),
        )
      : item.row.status === "failed" && isHash(item.row.txHash)
        ? shortHash(item.row.txHash)
        : amount(item.row)

  const walletLabel = walletId && isAddress(walletId, { strict: false }) ? formatWalletLabel(walletId) : undefined
  /** A feed row as the detail pages' Activity History row: its kind, its token (or pair) and amount, its value, the wallet. */
  const detailRow = (item: FeedItem): DetailTransactionRow => {
    const row = item.type === "intent" ? intentAsActivityRow(item.row) : item.row
    const pending = item.type === "intent" ? item.row.status === "pending" : isPending(row.txHash)
    const state = pending ? t("Pending") : row.status === "failed" ? t("Failed") : undefined
    // The pair as the lists name it ("WETH / GHO", never "ETH / GHO").
    const pair = ((found) => (found ? formatBorrowPairLabel({ name: `${found[0]} / ${found[1]}` }).split(" / ") : null))(
      inferActivityTokenSymbols(row),
    )
    const symbol = pair ? pair[0]! : inferActivityTokenSymbol(row)
    const points = row.product === "rewards" || row.kind === "redeem"
    const usd = item.type === "intent" ? receiptUsd(item.row.txHash) : points ? undefined : row.amountUsd
    // "0.44 BTC" → "0.44": the cell puts the symbol after the amount itself.
    const tokenAmount = points && row.amountUsd !== undefined
      ? formatPointsValue(Math.abs(row.amountUsd))
      : ((label) => (label?.endsWith(` ${symbol}`) ? label.slice(0, -symbol.length - 1) : label)?.trim())(row.tokenAmountLabel)
    return {
      id: row.id,
      at: row.at,
      ...(state ? { timeLabel: state } : {}),
      kind: isLpMove(row) ? `lp:${row.kind}` : activityKindLabelKey(row.kind, row.product),
      amountLabel: usd !== undefined ? formatUsdMagnitude(Math.abs(usd)) : "—",
      ...(usd !== undefined ? { amountUsd: Math.abs(usd) } : {}),
      ...(pair
        ? { lpPair: true, tokenSymbol: pair[0], tokenSymbolSecondary: pair[1] ?? pair[0] }
        : { tokenSymbol: points ? "AVA" : symbol, ...(tokenAmount ? { tokenAmountLabel: tokenAmount } : {}) }),
      walletLabel: walletLabel ?? (isHash(row.txHash) ? shortHash(row.txHash) : "—"),
      txHashShort: isHash(row.txHash) ? shortHash(row.txHash) : "—",
      ...(row.txHash ? { txHash: row.txHash } : {}),
      // On a real network a mined row links its transaction on the explorer; Sandbox rows have only their receipt.
      ...(!sandbox && explorerBase && isHash(row.txHash)
        ? { explorerHref: explorerTxUrl(explorerBase, row.txHash), explorerLabel: explorerName(explorerBase) }
        : {}),
    }
  }

  // Sandbox rows open the in-app receipt; mined hashes open the active network's explorer in a new tab.
  const explorerBase = useActiveChainExplorerBase()
  const receiptLink = React.useCallback(
    (txHash: string) => activityReceiptLink(txHash, { sandbox, explorerBase }),
    [explorerBase, sandbox],
  )
  const openReceipt = React.useCallback(
    (txHash: string) => {
      const link = receiptLink(txHash)
      if (!link) return
      if (link.external) openExternal(link.href)
      else router.push(receiptFrom ? `${link.href}?from=${encodeURIComponent(receiptFrom)}` : link.href)
    },
    [receiptFrom, receiptLink, router],
  )

  // An in-flight row opens its in-app receipt like a mined row (the page shows it pending, then mined); the intent's explorer link is only the fallback.
  const openIntent = (row: IntentActivityRow) => {
    if (receiptLink(row.txHash)) openReceipt(row.txHash)
    else if (row.href) openExternal(row.href)
  }

  return (
    <div className="min-w-0 min-h-0">
      {/* Announces a transaction that is still pending (it was the Pending card's live list). */}
      <p className="sr-only" aria-live="polite">
        {pendingAnnouncement}
      </p>
      {isLoadingConvex && !feed.length ? (
        <ul
          aria-hidden
          data-testid="activity-rail-loading"
          className={cn(listClass, panelClassName)}
        >
          {Array.from({ length: Math.min(6, Math.max(4, pageSize ?? maxRows ?? 6)) }, (_, index) => (
            <li key={index}>
              <div
                data-testid="activity-rail-row-loading"
                className={cn("grid items-center gap-3", listRow.row, panel ? "px-4 py-2" : "px-3", lead && "lg:py-2")}
              >
                <Skeleton className={cn("shrink-0 rounded-full", listRow.icon)} />
                <div className="min-w-0 space-y-1.5">
                  <Skeleton className="h-3.5 w-28 rounded-xs" />
                  <Skeleton className="h-3 w-12 rounded-xs" />
                </div>
                <Skeleton className="h-3.5 w-14 rounded-xs" />
              </div>
            </li>
          ))}
        </ul>
      ) : feed.length && (paged || capped) ? (
        <div className="min-w-0">
          {table ? (
            // The full page's history is the detail pages' Activity History table, row for row: #, Time, Type, For, the
            // currency and Wallet; a row opens its receipt, and hovering its time shows the full date and time.
            <div data-testid="activity-table">
              <DetailTransactionRows
                rows={shownItems.map(detailRow)}
                startIndex={pagination.pageStart}
                kindConfig={ACTIVITY_TABLE_KINDS}
                label={t("Activity")}
                nowMs={chainNowMs}
                masked={!showDollarAmounts}
                onRowSelect={(row) => {
                  const item = shownItems.find((candidate) => candidate.row.id === row.id)
                  if (!item) return
                  if (item.type === "intent") openIntent(item.row)
                  else openReceipt(item.row.txHash)
                }}
                fullTimeOnHover
                fit
              />
            </div>
          ) : (
          <div className={panelClassName} data-testid="activity-panel">
          {dateGroups.map((group) => (
          <div
            key={group.key}
            data-testid={grouped ? "activity-date-group" : undefined}
            className={cn(
              grouped &&
                "border-b border-border last:border-b-0 md:grid md:grid-cols-[148px_minmax(0,1fr)] md:items-start",
            )}
          >
          {group.label ? (
            <h3 className="px-3 pb-1 pt-4 text-[13px] font-medium text-muted-foreground md:px-[18px] md:pt-[18px]">
              {group.label}
            </h3>
          ) : null}
          <ul aria-label={group.label ?? t("Activity")} className={listClass}>
            {group.items.map((item) => {
              const pending = item.type === "intent" ? item.row.status === "pending" : isPending(item.row.txHash)
              // A reverted transaction says so, with its hash as the row's figure.
              const failed = item.row.status === "failed"
              const age = grouped
                ? formatDate(new Date(item.row.at), { hour: "numeric", minute: "2-digit" })
                : formatRelativeTime(
                    item.row.at,
                    item.type === "activity" && indexedIds.has(item.row.id) ? chainNowMs : Date.now(),
                  )
              const open = () => (item.type === "intent" ? openIntent(item.row) : openReceipt(item.row.txHash))
              const pair = item.type === "activity" ? inferActivityTokenSymbols(item.row) : null
              const title =
                item.type === "intent"
                  ? intentTitle(item.row, t(item.row.label))
                  : activityRowTitle(item.row, t)
              const parts =
                item.type === "intent"
                  ? { action: t(item.row.label), name: intentName(item.row) }
                  : activityRowParts(item.row, t)
              const state = pending ? t("Pending") : failed ? t("Failed") : null
              return (
                <li key={item.row.id}>
                  <div
                    role="link"
                    tabIndex={0}
                    aria-label={`${t("View transaction")}: ${title}`}
                    onClick={open}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        open()
                      }
                    }}
                    data-testid="activity-rail-row"
                    className={cn(
                      "grid cursor-pointer items-center gap-3 transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none",
                      listRow.row,
                      panel ? "px-4 py-2" : "px-3",
                      lead && "lg:rounded-lg lg:py-2",
                    )}
                  >
                    {pair ? (
                      <span className={cn("relative", listRow.icon)} aria-hidden>
                        <TokenIcon
                          symbol={pair[0]}
                          size="sm"
                          className={cn("absolute left-0 top-0", listRow.pairIcon)}
                        />
                        <TokenIcon
                          symbol={pair[1]}
                          size="sm"
                          className={cn(
                            "absolute bottom-0 right-0 rounded-full",
                            listRow.pairIcon,
                          )}
                        />
                      </span>
                    ) : item.type === "activity" ? (
                      <TokenIcon symbol={inferActivityTokenSymbol(item.row)} size="md" className={listRow.icon} />
                    ) : (
                      <IntentIcon
                        row={item.row}
                        pending={pending}
                        className={listRow.icon}
                        pairClassName={listRow.pairIcon}
                      />
                    )}
                    <div className={cn("min-w-0", lead && "lg:hidden")}>
                      {/* One line, so the row is never more than two; the full title shows on hover and in the link's name. */}
                      <div
                        data-testid="activity-row-title"
                        title={title}
                        className={cn(
                          "truncate text-foreground",
                          panel ? "text-[13px] leading-[18px]" : "text-[14px] leading-5",
                        )}
                      >
                        {title}
                      </div>
                      <div
                        className={cn(
                          "flex min-w-0 items-center gap-1.5 leading-4 text-muted-foreground",
                          panel ? "text-[12px]" : "text-[12.5px]",
                        )}
                      >
                        {pending && (item.type === "activity" || item.row.token) ? <PendingDot /> : null}
                        <span className="truncate">
                          {pending ? t("Pending") : failed ? `${t("Failed")} · ${age}` : panel ? value(item) : age}
                        </span>
                      </div>
                    </div>
                    {lead ? (
                      // From lg: what happened over its value and what it acted on ("$20.05K · WETH / GHO").
                      <div className="hidden min-w-0 lg:block" data-testid="activity-row-lead">
                        <div className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
                          {pending && (item.type === "activity" || item.row.token) ? <PendingDot /> : null}
                          <span className="truncate">{state ? `${parts.action} · ${state}` : parts.action}</span>
                        </div>
                        <div title={title} className="truncate text-[14px] leading-5 text-foreground">
                          <span className="font-data tabular-nums">{value(item)}</span>
                          {parts.name ? ` · ${parts.name}` : null}
                        </div>
                      </div>
                    ) : null}
                    {panel ? (
                      <span className="whitespace-nowrap text-[12px] text-muted-foreground">{age}</span>
                    ) : (
                      <span
                        className={cn(
                          "whitespace-nowrap font-data text-[14px] tabular-nums text-foreground",
                          lead && "lg:hidden",
                        )}
                      >
                        {value(item)}
                      </span>
                    )}
                    {lead ? (
                      <span className="hidden whitespace-nowrap text-[13px] text-muted-foreground lg:inline">{age}</span>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
          </div>
          ))}
          </div>
          )}
          {paged && (pager === "plain" || table) ? (
            <TablePager
              page={pagination.page}
              pageCount={pagination.pageCount}
              onPageChange={pagination.setPage}
              label={t("Activity pages")}
              className={lead ? "lg:hidden" : undefined}
            />
          ) : paged ? (
            <TablePager
              variant="numbered"
              page={pagination.page}
              pageCount={pagination.pageCount}
              onPageChange={pagination.setPage}
              label={t("Activity pages")}
              rangeLabel={t("{from}–{to} of {total}")
                .replace("{from}", String(pagination.pageStart + 1))
                .replace("{to}", String(pagination.pageStart + shownItems.length))
                .replace("{total}", hasMore ? `${feed.length}+` : String(feed.length))}
              className="border-t border-border px-[18px] py-3"
            />
          ) : null}
        </div>
      ) : feed.length ? (
        <div
          ref={scrollRef}
          className="max-h-80 overflow-y-auto overscroll-contain rounded-radius-md border border-border lg:max-h-[560px]"
          aria-label={t("Activity")}
          role="region"
          tabIndex={0}
        >
          <div className="divide-y divide-border">
            {shownItems.map((item) => {
              if (item.type === "intent") {
                const intent = item.row
                const label = intentTitle(intent, t(intent.label))
                const linked = Boolean(intent.href) || receiptLink(intent.txHash) !== null
                return (
                  <div
                    key={intent.id}
                    data-testid="activity-intent-row"
                    data-status={intent.status}
                    {...(linked
                      ? {
                          role: "link" as const,
                          tabIndex: 0,
                          "aria-label": `${t("View transaction")}: ${label}`,
                          onClick: () => openIntent(intent),
                          onKeyDown: (event: React.KeyboardEvent) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault()
                              openIntent(intent)
                            }
                          },
                        }
                      : {})}
                    className={cn(
                      "group flex items-center gap-3 bg-transparent px-3.5 py-3.5",
                      linked &&
                        "cursor-pointer transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40",
                    )}
                  >
                    <IntentIcon
                      row={intent}
                      pending={intent.status === "pending"}
                      className="size-8"
                      pairClassName="size-[22px]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium leading-5 tracking-[-0.02em] text-foreground">
                        {label}
                      </div>
                      <div className="mt-0.5 truncate text-[12px] leading-4 text-muted-foreground">
                        {[
                          intent.status === "pending" ? t("Pending") : intent.status === "failed" ? t("Failed") : null,
                          formatRelativeTime(intent.at),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className="shrink-0 font-data text-[13px] tabular-nums text-muted-foreground"
                        title={intent.txHash}
                      >
                        {value(item)}
                      </span>
                      <ChevronRight
                        className={cn(
                          "size-3.5 shrink-0 transition-opacity",
                          linked
                            ? "text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                            : "invisible",
                        )}
                        aria-hidden
                      />
                    </div>
                  </div>
                )
              }
              const row = item.row
              const pending = isPending(row.txHash)
              const interactive = receiptLink(row.txHash) !== null
              return (
                <div
                  key={row.id}
                  {...(interactive
                    ? {
                        role: "link" as const,
                        tabIndex: 0,
                        "aria-label": `${t("View transaction")}: ${row.primaryLabel}`,
                        onClick: () => openReceipt(row.txHash),
                        onKeyDown: (event: React.KeyboardEvent) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault()
                            openReceipt(row.txHash)
                          }
                        },
                      }
                    : {})}
                  className={cn(
                    "group flex items-center gap-3 bg-transparent px-3.5 py-3.5",
                    interactive &&
                      "cursor-pointer transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40",
                  )}
                >
                  {(() => {
                    const pair = inferActivityTokenSymbols(row)
                    return pair ? (
                      <span className="relative inline-flex h-8 w-12 shrink-0 items-center" aria-hidden>
                        <TokenIcon symbol={pair[0]} size="md" className="absolute left-0 top-0 z-10" />
                        <TokenIcon symbol={pair[1]} size="md" className="absolute left-4 top-0" />
                      </span>
                    ) : (
                      <TokenIcon symbol={inferActivityTokenSymbol(row)} size="md" className="shrink-0" />
                    )
                  })()}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium leading-5 tracking-[-0.02em] text-foreground">
                      {row.primaryLabel}
                    </div>
                    <div
                      className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground"
                      data-pending={pending || undefined}
                    >
                      {pending ? <PendingDot /> : null}
                      <span className="truncate">
                        {[
                          pending ? t("Pending") : row.status === "failed" ? t("Failed") : null,
                          t(kindLabel(row)),
                          row.secondaryLabel && row.secondaryLabel.toLowerCase() !== kindLabel(row).toLowerCase()
                            ? row.secondaryLabel
                            : null,
                          formatRelativeTime(row.at, indexedIds.has(row.id) ? chainNowMs : Date.now()),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {showDollarAmounts ? <AmountDirection row={row} t={t} /> : null}
                    <span
                      className={cn(
                        "shrink-0 font-data text-[14px] font-medium tabular-nums tracking-normal",
                        amountToneClass(row),
                      )}
                    >
                      {amount(row)}
                    </span>
                    <ChevronRight
                      className={cn(
                        "size-3.5 shrink-0 transition-opacity",
                        interactive
                          ? "text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                          : "invisible",
                      )}
                      aria-hidden
                    />
                  </div>
                </div>
              )
            })}
          </div>
          {/* 10 rows, then "Show more". */}
          {hasMore || feed.length > limit ? (
            <div className="border-t border-border px-3.5 py-2.5 text-center" aria-live="polite">
              <button
                type="button"
                onClick={loadMore}
                disabled={isLoadingMore}
                className="text-[13px] font-medium text-brand hover:underline disabled:text-muted-foreground disabled:no-underline"
              >
                {isLoadingMore ? `${t("Loading")}…` : t("Show more")}
              </button>
            </div>
          ) : null}
        </div>
      ) : emptyState ? (
        emptyState
      ) : (
        <div
          className={cn(
            "px-4 py-8 text-center text-[13px] text-muted-foreground",
            panelClassName ?? "rounded-radius-md border border-border",
          )}
        >
          {t("No recent activity.")}
        </div>
      )}
    </div>
  )
}
