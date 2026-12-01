import { formatChartValue, type ChartFeed, type ChartPoint, type ChartRangeData } from "@/app/components/charts"

/** One change of the wallet's position value in a market, in USD at the time. */
export type WalletPositionEvent = {
  timestamp: number
  deltaUsd: number
  /** The transaction's hash, so the session's copy of an indexed event is counted once. */
  hash?: string
}

/** The fields of an indexed activity row (services/convex `wallet.activity.listForWallet`) read here. */
export type IndexedWalletActivityRow = {
  at: string
  kind: string
  amountUsd?: number
  txHash?: string
  page?: { scope: string; slug: string }
}

/**
 * The position an indexed event changes: a Borrow pool's pledged collateral, a Loop market's position on its pool, a
 * Borrow asset's debt, or a Lend supply.
 */
export type WalletPositionScope = "pool" | "loop" | "asset" | "lend"

/** The page whose indexed rows each position reads: a Loop market reads its pool's. */
const PAGE_OF: Record<WalletPositionScope, "pool" | "asset" | "lend"> = {
  pool: "pool",
  loop: "pool",
  asset: "asset",
  lend: "lend",
}

/**
 * How each indexed event moves a position. A Borrow pool's collateral grows with pledges and loops and shrinks with
 * unwinds and liquidations; its borrows and repays are the debt side and leave it. A Loop position also grows with
 * each step's borrow, whose proceeds are added to the pledged NFT's liquidity, and shrinks with each repay (a loop's
 * steps read as `borrow` / `repay` rows when its LoopExecutor event is not indexed). Asset pages value the debt, Lend
 * pages the supply.
 */
const EVENT_SIGNS: Record<WalletPositionScope, Readonly<Record<string, 1 | -1>>> = {
  pool: { supply: 1, loop: 1, deleverage: -1, close: -1, liquidation: -1 },
  loop: { supply: 1, borrow: 1, repay: -1, loop: 1, deleverage: -1, close: -1, liquidation: -1 },
  asset: { borrow: 1, repay: -1, liquidation: -1 },
  lend: { supply: 1, withdraw: -1 },
}

/** The value of the position below which the wallet counts as holding none (dust left by rounding). */
const DUST_USD = 0.005

const DAY_MS = 86_400_000

/** The wallet's indexed events on one detail page, as position value changes. Rows without a USD value are skipped. */
export function indexedPositionEvents(
  rows: readonly IndexedWalletActivityRow[],
  scope: WalletPositionScope,
  slug: string,
): WalletPositionEvent[] {
  const signs = EVENT_SIGNS[scope]
  const page = PAGE_OF[scope]
  const out: WalletPositionEvent[] = []
  for (const row of rows) {
    if (row.page?.scope !== page || row.page.slug !== slug) continue
    const sign = signs[row.kind]
    const timestamp = Date.parse(row.at)
    if (!sign || row.amountUsd === undefined || !Number.isFinite(row.amountUsd) || !Number.isFinite(timestamp)) continue
    out.push({ timestamp, deltaUsd: sign * Math.abs(row.amountUsd), ...(row.txHash ? { hash: row.txHash } : {}) })
  }
  return out
}

/** Indexed events, plus the session's confirmed events the index does not hold yet (matched by transaction hash). */
export function mergePositionEvents(
  indexed: readonly WalletPositionEvent[],
  session: readonly WalletPositionEvent[],
): WalletPositionEvent[] {
  const seen = new Set(indexed.flatMap((event) => (event.hash ? [event.hash.toLowerCase()] : [])))
  return [...indexed, ...session.filter((event) => !event.hash || !seen.has(event.hash.toLowerCase()))]
}

/** Whether the wallet holds, or has held, a position worth charting. */
export function hasWalletPosition(currentValueUsd: number, events: readonly WalletPositionEvent[]): boolean {
  return currentValueUsd > DUST_USD || events.some((event) => Number.isFinite(event.deltaUsd) && event.deltaUsd !== 0)
}

function ranges(points: ChartPoint[]): ChartRangeData {
  return { "1D": points, "1W": points, "1M": points, "3M": points, "1Y": points, All: points }
}

/**
 * The position's value over time: walked back from its current value through its events, so the last point is always
 * the value the chain reports now. Without events the current value is drawn over the last day.
 */
export function buildWalletPositionFeed(currentValueUsd: number, events: readonly WalletPositionEvent[]): ChartFeed {
  const now = Date.now()
  const ordered = [...events]
    .filter((event) => Number.isFinite(event.deltaUsd) && Number.isFinite(event.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp)
  const totalDelta = ordered.reduce((sum, event) => sum + event.deltaUsd, 0)
  // A start within a cent of zero is rounding left by the walk back: start at zero, so the headline shows the gain
  // without a percentage of a near-zero base.
  const start = currentValueUsd - totalDelta
  let value = start < 0.01 ? 0 : start
  const points: ChartPoint[] = [
    { time: ordered[0] ? ordered[0].timestamp - 1 : now - DAY_MS, value, label: "Start" },
  ]
  for (const event of ordered) {
    value = Math.max(0, value + event.deltaUsd)
    points.push({
      time: event.timestamp,
      value,
      label: new Date(event.timestamp).toLocaleString([], { month: "short", day: "numeric", hour: "numeric" }),
    })
  }
  // The line runs to now at the current value (interest, prices and unindexed changes land here).
  const last = points[points.length - 1]!
  if (last.time < now || Math.abs(last.value - currentValueUsd) > 0.01) {
    points.push({ time: Math.max(now, last.time + 1), value: Math.max(0, currentValueUsd), label: "Now" })
  }
  const first = points[0]?.value ?? currentValueUsd
  const change = currentValueUsd - first
  return {
    headlineValue: formatChartValue("usdCompact", currentValueUsd),
    headlineDelta: `${Math.abs(first ? (change / first) * 100 : 0).toFixed(2)}%`,
    deltaTone: change < 0 ? "negative" : "positive",
    rangeData: ranges(points),
    valueFormat: "usdCompact",
  }
}
