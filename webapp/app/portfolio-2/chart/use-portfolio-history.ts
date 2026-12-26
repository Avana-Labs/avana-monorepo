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
import { readDeviceCopy, saveDeviceCopy } from "@/app/lib/chain/device-copy"
import { useHasMounted } from "@/app/lib/ui/use-has-mounted"
import { useSandboxPage } from "@/app/lib/network-mode/client"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import type { ComboSeries } from "./combo-chart-model"
import {
  drawnPoints,
  EMPTY_HISTORY,
  figuresMoved,
  POINT_EVERY_MS,
  seededSandboxHistory,
  snapshotHistory,
  withPoints,
  type FigurePoint,
  type HistoryFigures,
  type PortfolioSeries,
  type SnapshotRow,
} from "./portfolio-history"
import { useBorrowHistory } from "./use-borrow-history"

export type PortfolioHistory = {
  history: PortfolioSeries
  pending: boolean
  /** False when the wallet's snapshots were not read (a signed-out frame): the chart then is not one to keep. */
  read?: boolean
}

/** After every figure has loaded, the snapshot waits this long, so a balance still settling is not recorded. */
const RECORD_SETTLE_MS = 5_000
/** The days the chart may ask for ("All"). */
const SNAPSHOT_DAYS = 730
const RECORDED_KEY = (wallet: string) => `avana.portfolio-point.${wallet}`
export const SANDBOX_ANCHOR_KEY = "avana.sandbox.portfolio-anchor.v1"
export const SANDBOX_POINTS_KEY = "avana.sandbox.portfolio-points.v1"
/** The Sandbox points kept: a session's moves, never an unbounded list. */
const MAX_SANDBOX_POINTS = 500

const isAddress = (value: string | null | undefined): value is string => Boolean(value && /^0x[0-9a-fA-F]{40}$/.test(value))

function useFiguresReady(walletId: string | null | undefined): boolean {
  const borrow = useBorrowSessionContextOptional()
  const lend = useLendSessionContextOptional()
  const loop = useLoopSessionContextOptional()
  const balances = useConvexProductWalletBalances(walletId)
  return Boolean(borrow?.positionsLoaded && lend?.positionsLoaded && loop?.positionsLoaded && balances !== undefined)
}

/** A pledged or staked sum worth keeping: a finite figure, never below 0. */
const keptUsd = (value: number | undefined): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0

function finiteFigures(figures: HistoryFigures): HistoryFigures | null {
  const { netValueUsd, suppliedUsd, borrowedUsd, lowestHealthFactor, pledgedUsd, stakedUsd } = figures
  if (![netValueUsd, suppliedUsd, borrowedUsd].every(Number.isFinite)) return null
  return {
    netValueUsd,
    suppliedUsd,
    borrowedUsd,
    lowestHealthFactor: lowestHealthFactor != null && Number.isFinite(lowestHealthFactor) && lowestHealthFactor > 0 ? lowestHealthFactor : null,
    ...(keptUsd(pledgedUsd) ? { pledgedUsd } : {}),
    ...(keptUsd(stakedUsd) ? { stakedUsd } : {}),
  }
}

/** Pending until those figures have loaded: the chart never shows its "no history" note in Sandbox. */
function useSandboxHistory(
  walletId: string,
  figures: HistoryFigures,
  label: (time: number) => string,
  figuresSettled: boolean,
): PortfolioHistory {
  const ready = useFiguresReady(walletId) && figuresSettled
  const [anchor, setAnchor] = useState<{ at: number; figures: HistoryFigures } | null>(() => readSandboxAnchor(walletId))
  const latest = useRef(figures)
  latest.current = figures
  const opened = useRef<{ at: number; figures: HistoryFigures } | null>(null)
  if (!anchor && ready) {
    const now = finiteFigures(figures)
    if (now) opened.current = { at: opened.current?.at ?? Date.now(), figures: now }
  }
  useEffect(() => {
    if (anchor || !ready) return
    const timer = window.setTimeout(() => {
      const settled = finiteFigures(latest.current)
      if (!settled) return
      const next = { wallet: walletId, at: opened.current?.at ?? Date.now(), figures: settled }
      try {
        window.sessionStorage.setItem(SANDBOX_ANCHOR_KEY, JSON.stringify(next))
      } catch {
        // Storage blocked: the history is drawn for this page load only.
      }
      setAnchor({ at: next.at, figures: next.figures })
    }, 1_000)
    return () => window.clearTimeout(timer)
  }, [anchor, ready, walletId])
  const drawn = anchor ?? opened.current
  const [points, setPoints] = useState<FigurePoint[]>(() => readSandboxPoints(walletId))
  useRecordPoints(ready && anchor !== null, figures, points.at(-1) ?? anchor, (point) => {
    setPoints((current) => {
      const next = [...current, point].slice(-MAX_SANDBOX_POINTS)
      try {
        window.sessionStorage.setItem(SANDBOX_POINTS_KEY, JSON.stringify({ wallet: walletId, points: next }))
      } catch {
        // Storage blocked: the points last for this page load only.
      }
      return next
    })
    return Promise.resolve()
  })
  const drawnAt = drawn?.at ?? null
  const { netValueUsd, suppliedUsd, borrowedUsd, lowestHealthFactor, pledgedUsd, stakedUsd } = drawn?.figures ?? NO_FIGURES
  const history = useMemo(
    () =>
      drawnAt === null
        ? EMPTY_HISTORY
        : withPoints(
            seededSandboxHistory(
              {
                at: drawnAt,
                figures: {
                  netValueUsd,
                  suppliedUsd,
                  borrowedUsd,
                  lowestHealthFactor,
                  ...(pledgedUsd !== undefined ? { pledgedUsd } : {}),
                  ...(stakedUsd !== undefined ? { stakedUsd } : {}),
                },
              },
              `${walletId}:portfolio`,
              label,
            ),
            drawnPoints(points),
            label,
          ),
    [borrowedUsd, drawnAt, label, lowestHealthFactor, netValueUsd, pledgedUsd, points, stakedUsd, suppliedUsd, walletId],
  )
  return { history, pending: drawn === null }
}

const NO_FIGURES: HistoryFigures = { netValueUsd: 0, suppliedUsd: 0, borrowedUsd: 0, lowestHealthFactor: null }

function readSandboxPoints(walletId: string): FigurePoint[] {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(SANDBOX_POINTS_KEY) ?? "null") as { wallet?: string; points?: FigurePoint[] } | null
    if (parsed?.wallet !== walletId || !Array.isArray(parsed.points)) return []
    return parsed.points.flatMap((p) => {
      const figures = p && typeof p.at === "number" ? finiteFigures(p.figures) : null
      return figures ? [{ at: p.at, figures }] : []
    })
  } catch {
    return []
  }
}

function useRecordPoints(
  ready: boolean,
  figures: HistoryFigures,
  last: FigurePoint | null,
  save: (point: FigurePoint) => Promise<void>,
) {
  const latest = useRef(figures)
  latest.current = figures
  const kept = useRef<FigurePoint | null>(last)
  if (!kept.current && last) kept.current = last
  const saveRef = useRef(save)
  saveRef.current = save
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!ready) return
    const timer = window.setTimeout(() => {
      const settled = finiteFigures(latest.current)
      if (!settled) return
      const now = Date.now()
      const prev = kept.current
      if (prev && !figuresMoved(settled, prev.figures) && now - prev.at < POINT_EVERY_MS) return
      const point = { at: now, figures: settled }
      kept.current = point
      void saveRef.current(point).catch(() => {
        // Offline, signed out or over the write budget: the next change or hour records it.
        kept.current = prev
      })
    }, RECORD_SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [ready, figures, tick])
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

function useChainHistory(
  walletId: string,
  figures: HistoryFigures,
  label: (time: number) => string,
  figuresSettled: boolean,
): PortfolioHistory {
  const borrow = useBorrowHistory(walletId, label)
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  const borrowOnly = useMemo(() => ({ ...EMPTY_HISTORY, borrowed: borrow.borrowed }), [borrow.borrowed])
  const live = hasConvexClient
    ? useSnapshotHistory(walletId, figures, label, borrow, figuresSettled)
    : { history: borrowOnly, pending: borrow.loading }
  return useKeptHistory(walletId, live)
}

const HISTORY_COPY = "portfolio-history"

/** The chart this device last drew paints at once after a refresh (after hydration, so the server's frame still matches), then the live read replaces it. */
export function useKeptHistory(walletId: string, live: PortfolioHistory): PortfolioHistory {
  const hydrated = useHasMounted()
  const wallet = isAddress(walletId) ? walletId.toLowerCase() : null
  const copy = useMemo(() => (hydrated && wallet ? readDeviceCopy<PortfolioSeries>(HISTORY_COPY, wallet) : null), [hydrated, wallet])
  useEffect(() => {
    if (wallet && !live.pending && live.read !== false) saveDeviceCopy(HISTORY_COPY, wallet, live.history)
  }, [live.history, live.pending, live.read, wallet])
  if (!live.pending || !copy) return live
  return { history: copy, pending: false }
}

function useSnapshotHistory(
  walletId: string,
  figures: HistoryFigures,
  label: (time: number) => string,
  borrow: { borrowed: ComboSeries["borrowed"]; loading: boolean },
  figuresSettled: boolean,
): PortfolioHistory {
  const { isAuthenticated, isLoading: authLoading } = useConvexAuth()
  const wallet = isAddress(walletId) ? walletId.toLowerCase() : null
  const rows = useQuery(api.wallet.snapshots.list, wallet && isAuthenticated ? { wallet, days: SNAPSHOT_DAYS } : "skip") as
    | SnapshotRow[]
    | undefined
  const record = useMutation(api.wallet.snapshots.record)
  const ready = useFiguresReady(walletId) && figuresSettled
  useRecordPoints(Boolean(wallet) && isAuthenticated && ready, figures, wallet ? recordedPoint(wallet) : null, async (point) => {
    if (!wallet) return
    await record({ wallet, ...point.figures })
    markRecorded(wallet, point)
  })

  const [nowMs] = useState(() => Date.now())
  const history = useMemo(() => snapshotHistory(rows ?? [], borrow.borrowed, nowMs, label), [borrow.borrowed, label, nowMs, rows])
  // Still signing in to Convex counts as loading: an empty chart then is not the wallet's history.
  return {
    history,
    pending: borrow.loading || (Boolean(wallet) && (authLoading || (isAuthenticated && rows === undefined))),
    read: rows !== undefined,
  }
}

function recordedPoint(wallet: string): FigurePoint | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECORDED_KEY(wallet)) ?? "null") as FigurePoint | null
    const figures = parsed && typeof parsed.at === "number" ? finiteFigures(parsed.figures) : null
    return figures && parsed ? { at: parsed.at, figures } : null
  } catch {
    return null
  }
}

function markRecorded(wallet: string, point: FigurePoint) {
  try {
    window.localStorage.setItem(RECORDED_KEY(wallet), JSON.stringify(point))
  } catch {
    // Storage blocked: the server merges a resend within seconds.
  }
}

export function usePortfolioHistory(
  walletId: string,
  figures: HistoryFigures,
  label: (time: number) => string,
  figuresSettled = true,
): PortfolioHistory {
  return useSandboxPage()
    ? useSandboxHistory(walletId, figures, label, figuresSettled)
    : useChainHistory(walletId, figures, label, figuresSettled)
}
