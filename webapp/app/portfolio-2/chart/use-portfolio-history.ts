"use client"

import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { useEffect, useMemo, useRef, useState } from "react"
import { api } from "@/convex/_generated/api"
import {
  useBorrowSessionContextOptional,
  useLendSessionContextOptional,
  useLoopSessionContextOptional,
} from "@/app/lib/avana-session/avana-sessions-context"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { isSandboxPage } from "@/app/lib/network-mode/client"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import type { ComboSeries } from "./combo-chart-model"
import {
  EMPTY_HISTORY,
  seededSandboxHistory,
  snapshotHistory,
  utcDayStart,
  type HistoryFigures,
  type SnapshotRow,
} from "./portfolio-history"
import { useBorrowHistory } from "./use-borrow-history"

/** Portfolio 2's chart history, and whether it is still loading (the chart waits for it instead of showing its note). */
export type PortfolioHistory = { history: ComboSeries; pending: boolean }

/** After every figure has loaded, the snapshot waits this long, so a balance still settling is not recorded. */
const RECORD_SETTLE_MS = 5_000
/** The days the chart may ask for ("All"). */
const SNAPSHOT_DAYS = 730
const RECORDED_KEY = (wallet: string) => `avana.portfolio-snapshot.${wallet}`
/** sessionStorage: the Sandbox figures the seeded history ends on, kept for the tab's Sandbox session. */
export const SANDBOX_ANCHOR_KEY = "avana.sandbox.portfolio-anchor.v1"

const isAddress = (value: string | null | undefined): value is string => Boolean(value && /^0x[0-9a-fA-F]{40}$/.test(value))

/** Whether the headline's figures are complete: the wallet's balances and its Lend, Borrow and Loop positions. */
function useFiguresReady(walletId: string | null | undefined): boolean {
  const borrow = useBorrowSessionContextOptional()
  const lend = useLendSessionContextOptional()
  const loop = useLoopSessionContextOptional()
  const balances = useConvexProductWalletBalances(walletId)
  return Boolean(borrow?.positionsLoaded && lend?.positionsLoaded && loop?.positionsLoaded && balances !== undefined)
}

function finiteFigures(figures: HistoryFigures): HistoryFigures | null {
  const { netValueUsd, suppliedUsd, borrowedUsd, lowestHealthFactor } = figures
  if (![netValueUsd, suppliedUsd, borrowedUsd].every(Number.isFinite)) return null
  return {
    netValueUsd,
    suppliedUsd,
    borrowedUsd,
    lowestHealthFactor: lowestHealthFactor != null && Number.isFinite(lowestHealthFactor) && lowestHealthFactor > 0 ? lowestHealthFactor : null,
  }
}

/**
 * Sandbox: a seeded year ending on the figures this tab's Sandbox session first showed (kept for the session, so a
 * reload draws the same past and later actions move only today's point). Pending until those figures have loaded:
 * the chart never shows its "no history" note in Sandbox.
 */
function useSandboxHistory(walletId: string, figures: HistoryFigures, label: (time: number) => string): PortfolioHistory {
  const ready = useFiguresReady(walletId)
  const [anchor, setAnchor] = useState<{ at: number; figures: HistoryFigures } | null>(() => readSandboxAnchor(walletId))
  const latest = useRef(figures)
  latest.current = figures
  useEffect(() => {
    if (anchor || !ready) return
    // One more frame of settling: the wallet's balances and its positions arrive in the same tick, their prices just after.
    const timer = window.setTimeout(() => {
      const settled = finiteFigures(latest.current)
      if (!settled) return
      const next = { wallet: walletId, at: Date.now(), figures: settled }
      try {
        window.sessionStorage.setItem(SANDBOX_ANCHOR_KEY, JSON.stringify(next))
      } catch {
        // Storage blocked: the history is drawn for this page load only.
      }
      setAnchor({ at: next.at, figures: next.figures })
    }, 1_000)
    return () => window.clearTimeout(timer)
  }, [anchor, ready, walletId])
  const history = useMemo(
    () => (anchor ? seededSandboxHistory(anchor, `${walletId}:portfolio`, label) : EMPTY_HISTORY),
    [anchor, label, walletId],
  )
  return { history, pending: anchor === null }
}

function readSandboxAnchor(walletId: string): { at: number; figures: HistoryFigures } | null {
  try {
    const raw = window.sessionStorage.getItem(SANDBOX_ANCHOR_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { wallet?: string; at?: number; figures?: HistoryFigures }
    if (parsed.wallet !== walletId || typeof parsed.at !== "number" || !parsed.figures) return null
    const figures = finiteFigures(parsed.figures)
    return figures ? { at: parsed.at, figures } : null
  } catch {
    return null
  }
}

/**
 * Chain mode: the wallet's daily snapshots (Convex `wallet.snapshots`), recorded here once a UTC day from the figures
 * the headline shows once every one of them has loaded, and the accounts' daily debt for Borrowed.
 */
function useChainHistory(walletId: string, figures: HistoryFigures, label: (time: number) => string): PortfolioHistory {
  const borrow = useBorrowHistory(walletId, label)
  // `hasConvexClient` is a build-time constant: every render takes the same branch.
  if (!hasConvexClient) return { history: { ...EMPTY_HISTORY, borrowed: borrow.borrowed }, pending: borrow.loading }
  return useSnapshotHistory(walletId, figures, label, borrow)
}

function useSnapshotHistory(
  walletId: string,
  figures: HistoryFigures,
  label: (time: number) => string,
  borrow: { borrowed: ComboSeries["borrowed"]; loading: boolean },
): PortfolioHistory {
  const { isAuthenticated } = useConvexAuth()
  const wallet = isAddress(walletId) ? walletId.toLowerCase() : null
  const rows = useQuery(api.wallet.snapshots.list, wallet && isAuthenticated ? { wallet, days: SNAPSHOT_DAYS } : "skip") as
    | SnapshotRow[]
    | undefined
  const record = useMutation(api.wallet.snapshots.record)
  const ready = useFiguresReady(walletId)
  const latest = useRef(figures)
  latest.current = figures

  useEffect(() => {
    if (!wallet || !isAuthenticated || !ready) return
    const today = utcDayStart(Date.now())
    if (recordedDay(wallet) === today) return
    const timer = window.setTimeout(() => {
      const settled = finiteFigures(latest.current)
      if (!settled) return
      void record({ wallet, ...settled })
        .then(() => markRecorded(wallet, today))
        .catch(() => {
          // Offline, signed out or over the write budget: the next visit records the day.
        })
    }, RECORD_SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [isAuthenticated, ready, record, wallet])

  const [nowMs] = useState(() => Date.now())
  const history = useMemo(() => snapshotHistory(rows ?? [], borrow.borrowed, nowMs, label), [borrow.borrowed, label, nowMs, rows])
  return { history, pending: borrow.loading || (Boolean(wallet) && isAuthenticated && rows === undefined) }
}

function recordedDay(wallet: string): number | null {
  try {
    const value = Number(window.localStorage.getItem(RECORDED_KEY(wallet)))
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

function markRecorded(wallet: string, day: number) {
  try {
    window.localStorage.setItem(RECORDED_KEY(wallet), String(day))
  } catch {
    // Storage blocked: the server keeps one row a day whatever is sent.
  }
}

/**
 * Portfolio 2's history: seeded in Sandbox, stored daily snapshots on a chain. A Sandbox page is Sandbox for its whole
 * life (a switch mounts the page again), so every render takes the same branch.
 */
export function usePortfolioHistory(
  walletId: string,
  figures: HistoryFigures,
  label: (time: number) => string,
): PortfolioHistory {
  return isSandboxPage() ? useSandboxHistory(walletId, figures, label) : useChainHistory(walletId, figures, label)
}
