"use client"

import { useQueries } from "convex/react"
import { useMemo } from "react"
import { isAddress } from "viem"
import type { ChartPoint } from "@/app/components/charts/types"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"

type AccountPointer = { chainId: number; spoke: string; proxy: string }
type SeriesResult = { points: Array<{ t: number; v: string }> } | undefined

/** Daily series values are USD with 8 decimals. */
const USD8 = 1e8
const HISTORY_DAYS = 365

export function accountScopeKey(account: AccountPointer) {
  return `${account.chainId}:${account.spoke}:${account.proxy}`.toLowerCase()
}

/**
 * Sums per-account daily series into one wallet series: each day's value is the sum over the accounts that have a
 * point that day, carrying an account's last value forward over days it has none (a balance holds until it changes).
 */
export function sumAccountSeries(series: readonly (SeriesResult | null)[], label: (time: number) => string): ChartPoint[] {
  const perAccount = series
    .filter((entry): entry is NonNullable<SeriesResult> => Boolean(entry))
    .map((entry) =>
      entry.points
        .map((point) => ({ t: point.t, v: Number(point.v) / USD8 }))
        .filter((point) => Number.isFinite(point.v))
        .sort((a, b) => a.t - b.t),
    )
    .filter((points) => points.length > 0)
  if (perAccount.length === 0) return []
  const times = [...new Set(perAccount.flatMap((points) => points.map((point) => point.t)))].sort((a, b) => a - b)
  const cursors = perAccount.map(() => -1)
  return times.map((time) => {
    let total = 0
    perAccount.forEach((points, index) => {
      while (cursors[index] + 1 < points.length && points[cursors[index] + 1].t <= time) cursors[index] += 1
      if (cursors[index] >= 0) total += points[cursors[index]].v
    })
    return { time, value: total, label: label(time) }
  })
}

const NO_HISTORY = { borrowed: [] as ChartPoint[], loading: false }

/**
 * The wallet's Borrowed history: the daily debt of each borrow account (Convex `series`, scope `position`), summed.
 * It is the only per-wallet history Convex keeps; net value, Lend supply and health factor have none.
 */
export function useBorrowHistory(wallet: string | null | undefined, label: (time: number) => string) {
  if (!hasConvexClient) return NO_HISTORY
  return useBorrowHistoryWithConvex(wallet, label)
}

function useBorrowHistoryWithConvex(wallet: string | null | undefined, label: (time: number) => string) {
  const pointers = useTabRead(
    api.wallet.positions.borrowAccountPointers,
    wallet && isAddress(wallet) ? { wallet } : "skip",
  ) as AccountPointer[] | undefined
  const requests = useMemo(() => {
    const entries: Record<string, { query: typeof api.series.get; args: Record<string, unknown> }> = {}
    for (const account of pointers ?? []) {
      const scopeKey = accountScopeKey(account)
      entries[scopeKey] = {
        query: api.series.get,
        args: { scopeKind: "position", scopeKey, metric: "debtUsd8", resolution: "day", days: HISTORY_DAYS },
      }
    }
    return entries
  }, [pointers])
  // `useQueries` takes the requests as data, so the number of accounts may change between renders.
  const results = useQueries(requests as Parameters<typeof useQueries>[0]) as Record<string, SeriesResult | Error>
  return useMemo(() => {
    const series = Object.values(results).map((entry) => (entry instanceof Error ? null : entry))
    return {
      borrowed: sumAccountSeries(series, label),
      // No address (a guest): the query is skipped and has no debt to load, so it is never "loading".
      loading: Boolean(wallet && isAddress(wallet)) && (pointers === undefined || series.some((entry) => entry === undefined)),
    }
  }, [label, pointers, results])
}
