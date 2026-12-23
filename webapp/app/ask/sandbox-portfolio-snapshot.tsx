"use client"

import { Component, useCallback, useEffect, useMemo, useState, type MutableRefObject, type ReactNode } from "react"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import { ConvexProvider, type ConvexReactClient } from "convex/react"
import { getSandboxConvexClient } from "@/app/lib/sandbox-mode/convex-client"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import type { BorrowSpokeGroup } from "@/app/portfolio-2/borrow-groups"
import { loopKindLabel } from "@/app/portfolio-2/loop-groups"
import type { PortfolioFigures } from "@/app/portfolio-2/portfolio-hero"
import { usePortfolioFigures } from "@/app/portfolio-2/use-portfolio-figures"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio/types"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import { SAFE_BORROW_HEALTH_FACTOR } from "@/app/lib/borrow-system/borrow-limits"
import type { WalletHolding } from "@/app/portfolio-2/use-depositable-tokens"
import { SANDBOX_SNAPSHOT_LIMITS, type SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"
import { marketRowsForOlderBackend } from "./sandbox-market-rows"

/** An LP the wallet holds and has not pledged, with the most it could borrow at the app's safe maximum. */
export type WalletLpRow = { pair: string; venue: string; marketId: string; valueUsd: number; canBorrowUsd?: number }

/**
 * The wallet's unpledged LPs from the Borrow session, the read the Pledge card and the pickers use, largest first. What
 * each could borrow is its value × the market's collateral factor, kept at a health factor of 1.10: the form's own Max.
 */
export function walletLpRows(state: Pick<BorrowSystemState, "accounts" | "markets">, walletId: string | null | undefined): WalletLpRow[] {
  const balances = walletId ? state.accounts[walletId]?.walletLpBalancesUsd6 : undefined
  return Object.entries(balances ?? {})
    .flatMap(([marketId, usd6]): WalletLpRow[] => {
      const market = state.markets[marketId]
      const valueUsd = Number(usd6) / 1e6
      if (!market || !(valueUsd >= 0.01)) return []
      const factor = Number(market.riskConfig.collateralFactorWad) / 1e18
      return [
        {
          pair: market.display.name,
          venue: market.spokeName ?? market.display.venue,
          marketId,
          valueUsd,
          ...(factor > 0 ? { canBorrowUsd: (valueUsd * factor) / SAFE_BORROW_HEALTH_FACTOR } : {}),
        },
      ]
    })
    .sort((a, b) => b.valueUsd - a.valueUsd)
}

/** What the snapshot is built from: the Sandbox Portfolio's own figures and rows. */
export type SandboxSnapshotInput = {
  figures: PortfolioFigures
  walletUsd: number
  holdings: readonly WalletHolding[]
  supplies: ReadonlyArray<{ symbol: string; balance: number; suppliedUsd: number; apyPct: number }>
  groups: readonly BorrowSpokeGroup[]
  loops: ReadonlyArray<Pick<DashboardLoopRow, "position" | "market">>
  /** The wallet's unpledged LPs (walletLpRows); absent while they are still being read, so they are never sent as none. */
  walletLps?: readonly WalletLpRow[]
  /** What the tab is still reading ("loops", "wallet LPs"). */
  notReadYet?: readonly string[]
  /** The Portfolio's Activity rows (useSessionActivityRows), so Ask AI can read Sandbox Activity. */
  activity?: readonly PortfolioActivityRow[]
  /** The wallet's Umbrella stakes. */
  umbrella?: ReadonlyArray<{ symbol: string; amount: number; valueUsd: number; inCooldown: boolean }>
  /** "wallet": a connected wallet's live positions on a chain (not simulated). Absent or "sandbox": the Sandbox tab's. */
  source?: "sandbox" | "wallet"
  /** The asker's time zone, so Activity times are given as their app shows them (never UTC). */
  timeZone?: string
  /** The markets, so each Borrow account says which tokens it lends (a Borrow card opens only where the token is lent). */
  borrowState?: Pick<BorrowSystemState, "markets" | "assets">
  now: number
}

/** The tokens an account's market lends ("USDC", "GHO"), or undefined when the market is not known here. */
function lentBy(state: SandboxSnapshotInput["borrowState"], marketId: string): string[] | undefined {
  const market = state?.markets[marketId]
  if (!market) return undefined
  const symbols = market.relations.supportedBorrowAssetIds.map((id) => state?.assets[id]?.symbol).filter((symbol): symbol is string => Boolean(symbol))
  return [...new Set(symbols)].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows).map(label)
}

const finite = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined
const money = (value: number) => finite(value) ?? 0
const label = (text: string) => text.slice(0, SANDBOX_SNAPSHOT_LIMITS.text)
const rows = <T,>(list: readonly T[]) => list.slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)

/**
 * The Sandbox positions Ask AI is sent with each question, since they exist only in this tab: the Portfolio hero's
 * figures, then its wallet, Earn, Borrow and Loop rows. Within the server's bounds (row counts, label length, finite
 * numbers), so a large Sandbox never fails a question.
 */
export function buildSandboxSnapshot(input: SandboxSnapshotInput): SandboxSnapshot {
  const { figures } = input
  return {
    asOf: input.now,
    ...(input.source === "wallet" ? { source: "wallet" as const } : {}),
    ...(input.timeZone ? { timeZone: label(input.timeZone) } : {}),
    ...(input.umbrella?.length
      ? {
          umbrella: rows(input.umbrella.filter((row) => row.amount > 0)).map((row) => ({
            symbol: label(row.symbol),
            amount: money(row.amount),
            valueUsd: money(row.valueUsd),
            ...(row.inCooldown ? { inCooldown: true } : {}),
          })),
        }
      : {}),
    ...(input.activity?.length ? { activity: rows([...input.activity].sort((a, b) => b.at.localeCompare(a.at))).map((row) => ({
      at: row.at,
      product: label(row.product),
      kind: label(row.kind),
      status: label(row.status),
      label: label(row.primaryLabel),
      detail: label(row.secondaryLabel),
      ...(finite(row.amountUsd) != null ? { amountUsd: finite(row.amountUsd) } : {}),
      ...(row.tokenAmountLabel ? { amount: label(row.tokenAmountLabel) } : {}),
    })) } : {}),
    ...(input.walletLps
      ? {
          walletLps: rows(input.walletLps).map((row) => ({
            pair: label(row.pair),
            venue: label(row.venue),
            marketId: label(row.marketId),
            valueUsd: money(row.valueUsd),
            ...(finite(row.canBorrowUsd) != null ? { canBorrowUsd: finite(row.canBorrowUsd) } : {}),
          })),
          // Every LP's count and totals: the rows stop at the server's limit, a wallet can hold more (43, 22 Dec).
          walletLpTotals: {
            count: input.walletLps.length,
            valueUsd: input.walletLps.reduce((total, row) => total + money(row.valueUsd), 0),
            canBorrowUsd: input.walletLps.reduce((total, row) => total + (finite(row.canBorrowUsd) ?? 0), 0),
          },
        }
      : {}),
    ...(input.notReadYet?.length ? { notReadYet: [...input.notReadYet] } : {}),
    netValueUsd: money(figures.netValueUsd),
    walletUsd: money(input.walletUsd),
    suppliedUsd: money(figures.suppliedUsd),
    borrowedUsd: money(figures.borrowedUsd),
    availableToBorrowUsd: money(figures.availableToBorrowUsd),
    netApyPct: finite(figures.netApyPct),
    lowestHealthFactor: finite(figures.lowestHealthFactor),
    lowestHealthWhere: figures.lowestHealthWhere ? label(figures.lowestHealthWhere) : undefined,
    wallet: rows(input.holdings.filter((row) => row.valueUsd > 0)).map((row) => ({
      symbol: label(row.symbol),
      amount: money(row.balance),
      valueUsd: money(row.valueUsd),
    })),
    lend: rows(input.supplies.filter((row) => row.suppliedUsd > 0)).map((row) => ({
      symbol: label(row.symbol),
      amount: money(row.balance),
      valueUsd: money(row.suppliedUsd),
      apyPct: finite(row.apyPct),
    })),
    borrow: rows(
      input.groups.flatMap((group) =>
        group.accounts
          .filter((block) => block.collateralUsd > 0 || block.borrowedUsd > 0)
          .map((block) => ({
            venue: label(group.venue),
            // The account's market: what a Repay, Borrow or Remove card for this row is opened on.
            marketId: label(block.accountId),
            pair: label(block.supply?.pool.name ?? block.debts[0]?.pool.name ?? group.venue),
            collateralUsd: money(block.collateralUsd),
            debtUsd: money(block.borrowedUsd),
            availableUsd: money(block.availableUsd),
            ...(lentBy(input.borrowState, block.accountId) ? { lends: lentBy(input.borrowState, block.accountId) } : {}),
            healthFactor: finite(block.healthFactor),
            debts: block.debts
              .filter((debt) => debt.borrowedUsd > 0)
              .slice(0, SANDBOX_SNAPSHOT_LIMITS.debtsPerRow)
              .map((debt) => ({
                symbol: label(debt.debtAssetSymbol),
                ...(debt.debtAssetId ? { assetId: label(debt.debtAssetId) } : {}),
                usd: money(debt.borrowedUsd),
                aprPct: finite(debt.borrowApr),
              })),
          })),
      ),
    ),
    loops: rows(input.loops).map(({ position, market }) => ({
      pair: label(`${loopKindLabel(market)} · ${market.pairLabel}`),
      collateralUsd: money(position.collateralValueUsd),
      debtUsd: money(position.debtValueUsd),
      debtSymbol: label(market.debt.symbol),
      leverage: finite(position.leverage),
      healthFactor: finite(position.healthFactor),
      ...(market.id ? { marketId: label(market.id) } : {}),
    })),
  }
}

/** The asker's own time zone ("America/New_York"), or none where the browser does not say. */
export function askerTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

/**
 * What a question carries while the Portfolio is still loading the positions: that they are loading, and no figure,
 * so Ask AI says "still loading" instead of answering from a part of them (23 Dec review: "$55,777.62 deposited" 4 s
 * after the page opened, while Portfolio read $301,234.00).
 */
export function positionsLoadingSnapshot({ now, source, timeZone }: { now: number; source?: "sandbox" | "wallet"; timeZone?: string }): SandboxSnapshot {
  return {
    asOf: now,
    ...(source === "wallet" ? { source: "wallet" as const } : {}),
    ...(timeZone ? { timeZone: label(timeZone) } : {}),
    notReadYet: ["positions"],
    netValueUsd: 0,
    walletUsd: 0,
    suppliedUsd: 0,
    borrowedUsd: 0,
    availableToBorrowUsd: 0,
    wallet: [],
    lend: [],
    borrow: [],
    loops: [],
  }
}

/** Whether the snapshot only says the positions are still loading (positionsLoadingSnapshot): it holds no figure. */
export function positionsStillLoading(snapshot: SandboxSnapshot | null | undefined): boolean {
  return Boolean(snapshot?.notReadYet?.some((part) => part === "positions"))
}

/**
 * The snapshot for a backend from before 23 Dec: the Sandbox market rows in their first shape, without the Loop net
 * APY, leverage and borrow APY its validator rejects, so its market answers keep every row until it is deployed. The
 * time zone too, which it does not know.
 */
export function snapshotBeforeMarkets(snapshot: SandboxSnapshot): SandboxSnapshot {
  const { timeZone: _timeZone, checkins: _checkins, ...older } = snapshot
  return older.markets ? { ...older, markets: marketRowsForOlderBackend(older.markets) } : older
}

/** The snapshot with the fields a backend from before 21 Dec rejects left out (the markets and LP totals too). */
export function snapshotForOlderBackend(snapshot: SandboxSnapshot): SandboxSnapshot {
  const { walletLps: _walletLps, notReadYet: _notReadYet, markets: _markets, walletLpTotals: _walletLpTotals, timeZone: _timeZone, checkins: _checkins, ...older } = snapshot
  return {
    ...older,
    loops: older.loops.map(({ marketId: _marketId, ...row }) => row),
    borrow: older.borrow.map(({ lends: _lends, ...row }) => row),
  }
}

/** How long a question waits for positions that are still loading. */
const SNAPSHOT_WAIT_MS = 15_000

/**
 * The asker's positions for this question. Just after the page opens they are still being read: every question waits
 * until they are (in any language, worded any way: "Combien j'ai emprunté ?" is as much about the wallet as "my debt"),
 * so an answer never comes from a part of them. Still loading after the wait: the snapshot says so, never a part.
 */
export async function snapshotWhenRead(
  read: () => SandboxSnapshot | null,
  { expected, waitMs = SNAPSHOT_WAIT_MS, everyMs = 100 }: { expected: boolean; waitMs?: number; everyMs?: number },
): Promise<SandboxSnapshot | null> {
  const settled = () => {
    const snapshot = read()
    return Boolean(snapshot && !snapshot.notReadYet?.length)
  }
  if (expected) {
    const until = Date.now() + waitMs
    while (!settled() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, everyMs))
  }
  return read()
}

type ActivityRead = { rows: readonly PortfolioActivityRow[]; loading: boolean }

/** Hands the Activity rows up, and whether they are still loading; mounted inside its own boundary, so a failed read never takes down Ask AI. */
function ActivityRowsReader({ onRead }: { onRead: (read: ActivityRead) => void }) {
  const { rows, loading } = useSessionActivityRows()
  useEffect(() => onRead({ rows, loading }), [loading, onRead, rows])
  return null
}

class ActivityBoundary extends Component<{ children: ReactNode; onFailed: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    // A failed read is not a loading one: questions stop waiting for it.
    this.props.onFailed()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const sandboxClient = (): ConvexReactClient => getSandboxConvexClient()

const ACTIVITY_LOADING: ActivityRead = { rows: [], loading: true }
const ACTIVITY_FAILED: ActivityRead = { rows: [], loading: false }

/**
 * Keeps `snapshotRef` on the Portfolio's current figures (the Sandbox tab's, or a connected wallet's live read), so
 * the next question carries them. Holds null until the Portfolio has loaded, so a question never carries zeros that are not the user's.
 */
export function SandboxPortfolioSnapshotSource({
  snapshotRef,
  source = "sandbox",
}: {
  snapshotRef: MutableRefObject<SandboxSnapshot | null>
  /** "wallet" on a chain: the same live read the side panel and the Portfolio show. */
  source?: "sandbox" | "wallet"
}) {
  const { walletId } = useAvanaIdentity()
  // The hero's own figures, so Ask AI states the net value the Portfolio shows, to the cent (S7-124). While the hero
  // still shows its loading frame, the net value is named as not read yet.
  const { summary, lend, borrow, loops, wallet, umbrella, heroFigures: figures, figuresSettled } = usePortfolioFigures(walletId)
  // The wallet rows too: built before balances and prices load, the snapshot told Ask AI "0 GHO" beside 50,892 GHO
  // (14 Dec 2026). A funded wallet with no priced row yet is still loading.
  const walletReady = wallet.loaded && !(summary.walletBalanceUsd > 0 && wallet.holdings.length === 0)
  const ready = summary.ready && lend.loaded && borrow.loaded && walletReady && umbrella.loaded
  const lpsLoaded = borrow.session.lpBalancesLoaded !== false
  const borrowState = borrow.session.state
  const walletLps = useMemo(() => (lpsLoaded ? walletLpRows(borrowState, walletId) : undefined), [borrowState, lpsLoaded, walletId])
  const loopsLoading = loops.loading
  // Without Activity (its read failed), the snapshot still carries the positions; while it loads, it says so.
  const [activity, setActivity] = useState<ActivityRead>(ACTIVITY_LOADING)
  const activityFailed = useCallback(() => setActivity(ACTIVITY_FAILED), [])
  const timeZone = useMemo(() => askerTimeZone(), [])

  useEffect(() => {
    // Until the Portfolio has loaded, a question says the positions are loading, never a part of them. The figures are
    // the hero's only once they are settled: a stored copy, or prices from the server's seed, are not yet the user's.
    snapshotRef.current = ready
      ? buildSandboxSnapshot({
          figures,
          walletUsd: summary.walletBalanceUsd,
          holdings: wallet.holdings,
          supplies: lend.data.investments,
          groups: borrow.groups,
          loops: loops.rows,
          walletLps,
          borrowState,
          notReadYet: [
            ...(figuresSettled ? [] : ["net value"]),
            ...(loopsLoading ? ["loops"] : []),
            ...(walletLps ? [] : ["wallet LPs"]),
            ...(activity.loading ? ["activity"] : []),
          ],
          activity: activity.rows,
          umbrella: umbrella.rows,
          source,
          timeZone,
          now: Date.now(),
        })
      : positionsLoadingSnapshot({ now: Date.now(), source, timeZone })
  }, [activity, borrow.groups, figures, figuresSettled, lend.data.investments, loops.rows, loopsLoading, ready, snapshotRef, source, summary.walletBalanceUsd, timeZone, umbrella.rows, wallet.holdings, walletLps, borrowState])

  useEffect(() => () => void (snapshotRef.current = null), [snapshotRef])
  const reader = <ActivityRowsReader onRead={setActivity} />
  return (
    <ActivityBoundary onFailed={activityFailed}>
      {/* Ask AI's own backend connection wraps this page, so in Sandbox the Activity read is sent to the tab's
          engine explicitly; sent to the backend it failed with a Server Error and Ask AI never saw Activity. */}
      {source === "sandbox" ? <ConvexProvider client={sandboxClient()}>{reader}</ConvexProvider> : reader}
    </ActivityBoundary>
  )
}
