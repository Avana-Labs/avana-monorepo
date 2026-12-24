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
import { formatCompactUsd } from "@/app/lib/borrow-market-rows"
import { formatShortUnit } from "@/app/lib/currency/format"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { openExternal } from "@/app/lib/safe-links"
import { useWalletActivity } from "@/app/lib/activity/use-wallet-activity"
import { withoutIndexedSessionRows } from "@/app/lib/activity/indexed-session-rows"
import { useChainNowMs } from "@/app/lib/network-mode/chain-clock"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { activityReceiptLink, useActiveChainExplorerBase } from "@/app/lib/activity/receipt-links"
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

const MASK = "••••"
const ACTIVITY_PAGE_SIZE = 10
const ACTIVITY_MAX = 200

/** A pool's LP collateral actions, as the pool page names them ("Remove USDC/USDT LP"). */
const LP_KIND_LABELS: Readonly<Record<string, string>> = { pledge: "Pledge", withdraw: "Remove", addCollateral: "Increase" }
/** A pool's rows are Borrow-product rows from the index and pool-product rows from the Sandbox engine. */
const isLpMove = (row: Pick<PortfolioActivityRow, "kind" | "product">) =>
  (row.product === "borrow" || row.product === "pool") && Boolean(LP_KIND_LABELS[row.kind])
const LP_INTENT_KINDS: ReadonlySet<string> = new Set(["pledge", "addCollateral", "withdrawCollateral", "withdraw"])

/**
 * The feed's kind names, the ones Portfolio's rail rows use too. A Borrow fee claim reads "Collect fees", not the "Claim" it
 * shares with Umbrella's reward claim (`activityKindLabelKey`).
 */
export function kindLabel(row: Pick<PortfolioActivityRow, "kind" | "product">): string {
  if (isLpMove(row)) return LP_KIND_LABELS[row.kind]!
  return PORTFOLIO_ACTIVITY_KIND_CONFIG.labels[activityKindLabelKey(row.kind, row.product)] ?? intentLabel(row.kind)
}

/**
 * A row's whole title, the same in every list: its action, then the token it moved ("Supply USDC"), the pool's pair
 * ("Loop USDC/USDe") or the pair's LP ("Remove USDC/USDT LP"). A faucet grant names what it sent, never a guess.
 */
export function activityRowTitle(row: PortfolioActivityRow, t: (key: string) => string): string {
  const pair = inferActivityTokenSymbols(row)
  const name = pair
    ? `${pair[0]}/${pair[1]}${isLpMove(row) || row.kind === "grant" ? " LP" : ""}`
    : row.kind === "grant"
      ? row.primaryLabel
      : inferActivityTokenSymbol(row)
  return `${t(kindLabel(row))} ${name}`
}

/** A candidate resolves to a real logo only when the icon registry has an image for it. */
function resolvesToLogo(symbol: string | undefined): symbol is string {
  return Boolean(symbol && getTokenIconMeta(symbol).iconUrl)
}

function firstLogoCandidate(candidates: Array<string | undefined>) {
  for (const candidate of candidates) {
    if (resolvesToLogo(candidate)) return getTokenIconMeta(candidate).symbol
  }
  return undefined
}

/**
 * Resolve the row's token symbol for the icon. Rewards → AVA. Otherwise we prefer the
 * row's real market/asset data (`marketId`, which encodes the underlying token — "gho",
 * "wsteth", "wbtc-weth-…") and only accept a candidate that maps to an actual logo, so
 * label words that are NOT tokens ("claim") can never leak through as a
 * letter-circle fallback. Ends on ETH — a real logo — so a row always shows a logo.
 */
export function inferActivityTokenSymbol(row: PortfolioActivityRow): string {
  if (row.product === "rewards") return "AVA"

  const secondary = row.secondaryLabel.replace(/\s+claimed$/i, "").trim()
  const marketId = row.marketId?.trim()
  const scopedAsset = marketId?.includes(":") ? marketId.split(":").at(-1) : undefined
  const candidates = [
    // A scoped asset id (`aero-slipstream-bluechip:usdc`) identifies the traded
    // token exactly. Checking the whole slug first used to select AERO from the
    // venue prefix, so USDC debt rows rendered with the Aerodrome logo.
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

/** Pool collateral activity represents an LP pair, so show both constituent token icons. */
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

// Amount-column direction: user CASH FLOW. 1 = into the wallet, -1 = out of it, 0 = neither. The feed shows it as an
// arrow beside an unsigned amount, so a supply or repay does not read as a loss.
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
  // Tokens became LP inside the wallet: nothing left it.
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
  // Points spent on a fee discount: nothing enters or leaves the wallet.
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

/**
 * A token amount label ("10 USDC", "1,000.5 GHO") at today's price, as the feed prints USD; null when the label has no
 * amount or its token has no price. One unit for every row (check 104, 17 Dec: new rows read "10 USDC" beside older
 * rows in $): a row the indexer has not valued yet is valued here.
 */
export function usdFromTokenAmountLabel(label: string | undefined, priceFor: PriceFor | undefined): string | null {
  if (!label || !priceFor) return null
  let usd = 0
  // A removed LP pays two tokens ("990.21 USDC + 990.9 USDT"): one amount, their sum.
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
  // A row with no USD value (not valued by the indexer yet, or older than its window) is valued at today's price; the
  // token amount shows only when its token has no price.
  if (row.amountUsd === undefined) {
    return usdFromTokenAmountLabel(row.tokenAmountLabel, priceFor) ?? row.tokenAmountLabel ?? "—"
  }
  const magnitude = Math.abs(row.amountUsd)
  // Reward points are AVA, earned or redeemed.
  if (row.product === "rewards" || row.kind === "redeem") return `${formatPointsValue(magnitude)} AVA`
  return formatUsdMagnitude(magnitude)
}

function amountToneClass(row: PortfolioActivityRow) {
  return AMOUNT_SIGN_BY_KIND[row.kind] === 0 ? "text-muted-foreground" : "text-foreground"
}

/** Arrow for a row's cash flow: up and out of the wallet, or down and into it. Nothing for a neutral row. */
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

/**
 * The indexed rows and the session's rows no indexed row covers (indexed-session-rows), deduped by id and by logical
 * action, newest first.
 */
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

/**
 * The signed-in wallet's transactions services/convex is following (`intents.listForWallet`); none in Sandbox, for a
 * guest or before the session is authenticated.
 */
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

/** An in-flight row's title: its action and token ("Supply GHO", "Supply WETH/USDC"), or the action alone. */
function intentTitle(row: IntentActivityRow, label: string) {
  if (!row.token) return label
  if (!row.token.pairSymbol) return `${label} ${row.token.symbol}`
  return `${label} ${row.token.symbol}/${row.token.pairSymbol}${LP_INTENT_KINDS.has(row.kind) ? " LP" : ""}`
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

/** The ping dot of a transaction sent and not mined yet. */
function PendingDot() {
  return (
    <span className="relative flex size-2 shrink-0" aria-hidden>
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand/60 motion-reduce:animate-none" />
      <span className="relative inline-flex size-2 rounded-full bg-brand" />
    </span>
  )
}

/**
 * The paged and capped rows (P27): the icon column and the row's padding, the icon's box and a pair's two icons in it.
 * "large" is one step up each (P31, Portfolio's rail beside its compact chart): 36px icons in 64px rows, a pair's two
 * 24px icons overlapping by the same 12px; the default keeps 32px icons in 60px rows (the header's account panel).
 */
const LIST_ROW_SIZES = {
  default: { row: "grid-cols-[32px_minmax(0,1fr)_auto] py-3", ...LIST_ROW_ICON },
  large: { row: "grid-cols-[36px_minmax(0,1fr)_auto] py-3.5", icon: "size-9", pairIcon: "size-6" },
} as const

/** Rows older than the indexed window (30 days) show their date ("Oct 3") instead of an age. */
const DATED_AFTER_MS = 30 * 86_400_000

/** The age of an event at `iso`, measured from `nowMs` (an indexed row's block time runs on the chain's clock). */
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

/** A day's key and heading for the grouped feed: "Today", "Yesterday", else its date ("Dec 18, 2026"). */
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

/**
 * Compact Activity feed for the dashboard sidebar (and mobile stack).
 * Seed rows cover live session actions; Convex `getActivity` paginates the
 * durable history with lazy "load more" as the user scrolls.
 */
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
}: {
  /** The page a receipt it opens goes back to ("activity": the receipt's button reads "Back to activity"). */
  receiptFrom?: string
  /** Paged mode: the rows under their day (the Activity page), its date in a left column from md, a heading above on a phone. */
  groupByDate?: boolean
  /** Every merged row before `filter` (the Activity page builds its filter options from them). */
  onFeedRows?: (rows: readonly PortfolioActivityRow[]) => void
  /** Shown in place of "No recent activity." once loaded (the Activity page's filtered-out state). */
  emptyState?: React.ReactNode
  /** Only the rows this keeps (the full Activity page's product filter), in-flight rows included. */
  filter?: (row: PortfolioActivityRow) => boolean
  rows: PortfolioActivityRow[]
  /** The seed rows are still loading (Sandbox's engine): skeleton rows, never "No recent activity" for a moment. */
  loading?: boolean
  walletId?: string | null
  /** Pages of this many rows, with the numbered pager's footer (the shown range and the pages), in place of "Show more". */
  pageSize?: number
  /** Without a page size: only the newest this many rows, in the same compact rows, with no pager or "Show more". */
  maxRows?: number
  /** The paged and capped rows' size (LIST_ROW_SIZES): "large" on Portfolio's rail. */
  rowSize?: keyof typeof LIST_ROW_SIZES
  /**
   * "panel" (the header's account panel, H18): the capped rows with no rule between them, the amount as the muted
   * caption under the title and the age on the right.
   */
  variant?: "rail" | "panel"
  /**
   * The paged mode's footer: "numbered" (the shown range beside numbered pages), or "plain" (Portfolio's rail, UX6):
   * the detail pages' transaction table pager, the current page between ‹ and ›.
   */
  pager?: "numbered" | "plain"
  /** The rows' own surface (Portfolio's gray panel); the pager stays under it, on the page. */
  panelClassName?: string
}) {
  const panel = variant === "panel"
  const listClass = panel ? "flex flex-col" : "divide-y divide-border"
  const listRow = LIST_ROW_SIZES[rowSize]
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { t } = useTranslation()
  const router = useRouter()
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [limit, setLimit] = React.useState(ACTIVITY_PAGE_SIZE)
  // The wallet's indexed activity (services/convex: the last 30 days, then older pages on "Show more") merged with
  // the rows the session passes in.
  const activity = useWalletActivity(walletId)
  const isLoadingConvex = activity.isLoading || loading
  const isLoadingMore = activity.isLoadingMore
  const hasMore = activity.hasMore

  const mergedRows = React.useMemo(() => mergeActivityRows(activity.rows, seedRows), [activity.rows, seedRows])
  const sortedRows = React.useMemo(
    () => (filter ? mergedRows.filter(filter) : mergedRows),
    [filter, mergedRows],
  )
  // Indexed rows carry block times, so their ages run on the chain's clock; the session's rows carry the wall clock's.
  const chainNowMs = useChainNowMs()
  const indexedIds = React.useMemo(() => new Set(activity.rows.map((row) => row.id)), [activity.rows])

  // Transactions still on their way (QA F-050): a sent one shows Pending on its row, and one no row shows yet (a reload
  // right after the action, an approval) gets its own row until it is indexed. One transaction is one row.
  const sandbox = useIsSandbox()
  const intents = useWalletIntents(walletId, sandbox)
  const tokenHints = useIntentTokenHints()
  const { pendingHashes, intentRows } = React.useMemo(() => {
    // Against every row, whatever the filter hides: a filtered-out row still shows its transaction.
    const merged = mergeInFlightIntents(intents, mergedRows)
    // Each in-flight row names its token: its receipt's, or (an approval) the action's it was sent for.
    const others = mergedRows.map((row) => {
      const pair = inferActivityTokenSymbols(row)
      return {
        at: row.at,
        product: row.product,
        token: pair ? { symbol: pair[0], pairSymbol: pair[1] } : { symbol: inferActivityTokenSymbol(row) },
      }
    })
    return { ...merged, intentRows: withIntentTokens(merged.intentRows, tokenHints, others) }
  }, [intents, mergedRows, tokenHints])
  // Swaps, Umbrella actions and anything the indexer has not stored yet are in-flight rows: they belong to a tab too.
  const intentActivity = React.useMemo(() => intentRows.map((row) => ({ row, as: intentAsActivityRow(row) })), [intentRows])
  React.useEffect(
    () => onFeedRows?.(intentActivity.length ? [...mergedRows, ...intentActivity.map((item) => item.as)] : mergedRows),
    [intentActivity, mergedRows, onFeedRows],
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
    // Read the next page before the shown rows run out.
    if (hasMore && feed.length <= limit + ACTIVITY_PAGE_SIZE) activity.loadMore()
    setLimit((current) => Math.min(current + ACTIVITY_PAGE_SIZE, ACTIVITY_MAX))
  }, [activity, feed.length, hasMore, isLoadingMore, limit])

  // Paged mode: the detail tables' pager over the feed; reaching the last page reads the next indexed page.
  const paged = pageSize !== undefined && pageSize > 0
  // Capped mode (the header's account panel, H15): the newest few rows in the paged mode's compact rows.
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

  // An in-flight row opens its in-app receipt like a mined row (the page shows it pending, then mined); the
  // intent's explorer link is only the fallback.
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
        // Calm skeleton rows the size of real ones while the feed loads, as Hot markets above draws (not a "Loading…" box).
        <ul
          aria-hidden
          data-testid="activity-rail-loading"
          className={cn(listClass, panelClassName)}
        >
          {Array.from({ length: Math.min(6, Math.max(4, pageSize ?? maxRows ?? 6)) }, (_, index) => (
            <li key={index}>
              <div
                data-testid="activity-rail-row-loading"
                className={cn("grid items-center gap-3", listRow.row, panel ? "px-4 py-2" : "px-3")}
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
        // Paged: compact rows (the icon, "Supply WBTC" over its age, the amount), then the numbered pager with the shown
        // range ("1–6 of 24"). Capped (Portfolio's rail, the account panel): the same rows, with no pager. Every row opens
        // on its token's icon (a pool or Loop row on its pair's two), as the account panel does.
        <div className="min-w-0">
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
              // Under a day's heading a row shows its time ("3:42 PM"), not an age beside the date.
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
              return (
                // The list item stays a list item (a role on the <li> itself hid it from the list); the row inside is the link.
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
                    <div className="min-w-0">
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
                    {panel ? (
                      <span className="whitespace-nowrap text-[12px] text-muted-foreground">{age}</span>
                    ) : (
                      <span className="whitespace-nowrap font-data text-[14px] tabular-nums text-foreground">{value(item)}</span>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
          </div>
          ))}
          </div>
          {paged && pager === "plain" ? (
            <TablePager
              page={pagination.page}
              pageCount={pagination.pageCount}
              onPageChange={pagination.setPage}
              label={t("Activity pages")}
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
                // The feed reads older pages as the last one is reached: "24+" while more can load.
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
                          // A sub-label repeating the kind read "Claim · Claim".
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
          {/* 10 rows, then "Show more" (the feed used to scroll through every row). */}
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
