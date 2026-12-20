"use client"

import { Component, useEffect, useState, type MutableRefObject, type ReactNode } from "react"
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
import type { WalletHolding } from "@/app/portfolio-2/use-depositable-tokens"
import { SANDBOX_SNAPSHOT_LIMITS, type SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"

/** What the snapshot is built from: the Sandbox Portfolio's own figures and rows. */
export type SandboxSnapshotInput = {
  figures: PortfolioFigures
  walletUsd: number
  holdings: readonly WalletHolding[]
  supplies: ReadonlyArray<{ symbol: string; balance: number; suppliedUsd: number; apyPct: number }>
  groups: readonly BorrowSpokeGroup[]
  loops: ReadonlyArray<Pick<DashboardLoopRow, "position" | "market">>
  /** The Portfolio's Activity rows (useSessionActivityRows), so Ask AI can read Sandbox Activity. */
  activity?: readonly PortfolioActivityRow[]
  /** The wallet's Umbrella stakes. */
  umbrella?: ReadonlyArray<{ symbol: string; amount: number; valueUsd: number; inCooldown: boolean }>
  /** "wallet": a connected wallet's live positions on a chain (not simulated). Absent or "sandbox": the Sandbox tab's. */
  source?: "sandbox" | "wallet"
  now: number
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
    })),
  }
}

/** Hands the Activity rows up; mounted inside its own boundary, so a failed read never takes down Ask AI. */
function ActivityRowsReader({ onRows }: { onRows: (rows: readonly PortfolioActivityRow[]) => void }) {
  const { rows } = useSessionActivityRows()
  useEffect(() => onRows(rows), [onRows, rows])
  return null
}

class ActivityBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const sandboxClient = (): ConvexReactClient => getSandboxConvexClient()

const NO_ACTIVITY: readonly PortfolioActivityRow[] = []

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
  const { summary, lend, borrow, loops, wallet, umbrella, figures } = usePortfolioFigures(walletId)
  // The wallet rows too: built before balances and prices load, the snapshot told Ask AI "0 GHO" beside 50,892 GHO
  // (14 Dec 2026). A funded wallet with no priced row yet is still loading.
  const walletReady = wallet.loaded && !(summary.walletBalanceUsd > 0 && wallet.holdings.length === 0)
  const ready = summary.ready && lend.loaded && borrow.loaded && walletReady && umbrella.loaded
  // Without Activity (its read failed or has not answered), the snapshot still carries the positions.
  const [activity, setActivity] = useState<readonly PortfolioActivityRow[]>(NO_ACTIVITY)

  useEffect(() => {
    snapshotRef.current = ready
      ? buildSandboxSnapshot({
          figures,
          walletUsd: summary.walletBalanceUsd,
          holdings: wallet.holdings,
          supplies: lend.data.investments,
          groups: borrow.groups,
          loops: loops.rows,
          activity,
          umbrella: umbrella.rows,
          source,
          now: Date.now(),
        })
      : null
  }, [activity, borrow.groups, figures, lend.data.investments, loops.rows, ready, snapshotRef, source, summary.walletBalanceUsd, umbrella.rows, wallet.holdings])

  useEffect(() => () => void (snapshotRef.current = null), [snapshotRef])
  const reader = <ActivityRowsReader onRows={setActivity} />
  return (
    <ActivityBoundary>
      {/* Ask AI's own backend connection wraps this page, so in Sandbox the Activity read is sent to the tab's
          engine explicitly; sent to the backend it failed with a Server Error and Ask AI never saw Activity. */}
      {source === "sandbox" ? <ConvexProvider client={sandboxClient()}>{reader}</ConvexProvider> : reader}
    </ActivityBoundary>
  )
}
