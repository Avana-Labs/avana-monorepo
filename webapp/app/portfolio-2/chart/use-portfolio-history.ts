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

/**
 * Portfolio 2's chart history, and whether it is still loading (the chart waits for it instead of showing its note).
 * Besides the drawn lines it carries pledged and staked point by point, which the hero's summary reads on hover.
 */
export type PortfolioHistory = { history: PortfolioSeries; pending: boolean }

/** After every figure has loaded, the snapshot waits this long, so a balance still settling is not recorded. */
const RECORD_SETTLE_MS = 5_000
/** The days the chart may ask for ("All"). */
const SNAPSHOT_DAYS = 730
const RECORDED_KEY = (wallet: string) => `avana.portfolio-point.${wallet}`
/** sessionStorage: the Sandbox figures the seeded history ends on, kept for the tab's Sandbox session. */
export const SANDBOX_ANCHOR_KEY = "avana.sandbox.portfolio-anchor.v1"
/** sessionStorage: the Sandbox session's own points after its seeded history (#27). */
export const SANDBOX_POINTS_KEY = "avana.sandbox.portfolio-points.v1"
/** The Sandbox points kept: a session's moves, never an unbounded list. */
const MAX_SANDBOX_POINTS = 500

const isAddress = (value: string | null | undefined): value is string => Boolean(value && /^0x[0-9a-fA-F]{40}$/.test(value))

/** Whether the headline's figures are complete: the wallet's balances and its Lend, Borrow and Loop positions. */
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
    // Left out, not undefined, when unknown: the point is stored and sent as it is.
    ...(keptUsd(pledgedUsd) ? { pledgedUsd } : {}),
    ...(keptUsd(stakedUsd) ? { stakedUsd } : {}),
  }
}

/**
 * Sandbox: a seeded year ending on the figures this tab's Sandbox session first showed (kept for the session, so a
 * reload draws the same past and later actions move only today's point). Pending until those figures have loaded:
 * the chart never shows its "no history" note in Sandbox.
 */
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
  // A new session draws its history from the moment its figures are ready, on those figures; it is kept a second
  // later, on the figures as they then stand (their prices can land just after the balances). The hero used to stay a
  // loading frame for that whole second: the total showed a second after everything it needs had arrived.
  const opened = useRef<{ at: number; figures: HistoryFigures } | null>(null)
  if (!anchor && ready) {
    const now = finiteFigures(figures)
    if (now) opened.current = { at: opened.current?.at ?? Date.now(), figures: now }
  }
  useEffect(() => {
    if (anchor || !ready) return
    // One more frame of settling: the wallet's balances and its positions arrive in the same tick, their prices just after.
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
  // Keyed by the figures themselves: the page hands a new object on every draw, and the year is drawn once per change.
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

/**
 * Records a point once the figures have loaded and settled: whenever a transaction moves them, and at least hourly
 * while the page is open (#27). `last` is the latest point already kept, so a reload does not repeat it.
 */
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

/**
 * Chain mode: the wallet's snapshots (Convex `wallet.snapshots`), recorded here after every change and hourly from the
 * figures the headline shows once every one of them has loaded, and the accounts' daily debt for Borrowed.
 */
function useChainHistory(
  walletId: string,
  figures: HistoryFigures,
  label: (time: number) => string,
  figuresSettled: boolean,
): PortfolioHistory {
  const borrow = useBorrowHistory(walletId, label)
  // `hasConvexClient` is a build-time constant: every render takes the same branch.
  if (!hasConvexClient) return { history: { ...EMPTY_HISTORY, borrowed: borrow.borrowed }, pending: borrow.loading }
  return useSnapshotHistory(walletId, figures, label, borrow, figuresSettled)
}

function useSnapshotHistory(
  walletId: string,
  figures: HistoryFigures,
  label: (time: number) => string,
  borrow: { borrowed: ComboSeries["borrowed"]; loading: boolean },
  figuresSettled: boolean,
): PortfolioHistory {
  const { isAuthenticated } = useConvexAuth()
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
  return { history, pending: borrow.loading || (Boolean(wallet) && isAuthenticated && rows === undefined) }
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

/**
 * Portfolio 2's history: seeded in Sandbox, stored daily snapshots on a chain. A Sandbox page is Sandbox for its whole
 * life (a switch mounts the page again), so every render takes the same branch.
 */
export function usePortfolioHistory(
  walletId: string,
  figures: HistoryFigures,
  label: (time: number) => string,
  /** False while any part of `figures` is still loading: nothing is recorded then, or the chart keeps a false point. */
  figuresSettled = true,
): PortfolioHistory {
  return useSandboxPage()
    ? useSandboxHistory(walletId, figures, label, figuresSettled)
    : useChainHistory(walletId, figures, label, figuresSettled)
}
