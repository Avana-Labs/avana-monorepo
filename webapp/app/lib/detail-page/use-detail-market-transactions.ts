"use client"

import * as React from "react"
import { useConvex, type ConvexReactClient } from "convex/react"
import { api } from "@/convex/_generated/api"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import type { DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"
import { mergeTransactionRows } from "@/app/lib/detail-page/transaction-history"

type Scope = "asset" | "pool" | "lend"

type ConvexDetailTx = {
  id: string
  at: string
  kind: string
  amountLabel: string
  amountUsd?: number
  tokenAmountLabel?: string
  token0AmountLabel?: string
  token1AmountLabel?: string
  tokenSymbol?: string
  tokenSymbolSecondary?: string
  counterpartyLabel?: string
  walletLabel?: string
  txHashShort: string
  txHash?: string
  source?: "wallet" | "seed"
}

/** Rows a "Show more" adds: the first page's size, so each press reads about as much as the page did. */
const OLDER_PAGE_ROWS = 25
const OLDER_PAGE_TRIES = 4

type OlderRows = {
  /** The market they belong to (`scope:slug`): another market's rows are never shown. */
  key: string
  /** The first page as it stood at the first press: a row the live first page drops later is kept, never lost. */
  anchor: ConvexDetailTx[]
  rows: ConvexDetailTx[]
  next: string | null
  loading: boolean
}

export type DetailMarketTransactions = {
  rows: DetailTransactionRow[]
  /** The market's indexed rows are still being read: an empty table is not "No transactions yet" until they answer. */
  loading: boolean
  hasMore: boolean
  loadingMore: boolean
  showMore: () => void
}

export function useDetailMarketTransactions({
  scope,
  slug,
  seedRows,
  sessionRows = [],
  limit = 25,
  mapConvexRow,
  keepSeedRows = false,
}: {
  scope: Scope
  slug: string | undefined
  seedRows: DetailTransactionRow[]
  sessionRows?: DetailTransactionRow[]
  limit?: number
  mapConvexRow: (row: ConvexDetailTx) => DetailTransactionRow
  keepSeedRows?: boolean
}): DetailMarketTransactions {
  const convexRows = useFastQuery(api.markets.getRecentTransactions, slug ? { scope, slug, limit } : "skip")
  const convex = useConvex() as ConvexReactClient | undefined
  const pageKey = `${scope}:${slug ?? ""}`
  const [older, setOlder] = React.useState<OlderRows | null>(null)
  const olderHere = older?.key === pageKey ? older : null
  const firstCursor = convexRows && convexRows.length >= limit ? convexRows.at(-1)?.id : undefined
  const hasMore = Boolean(convex && slug) && (olderHere ? olderHere.next !== null : Boolean(firstCursor))
  const loadingMore = olderHere?.loading ?? false

  const showMore = React.useCallback(() => {
    if (!convex || !slug || loadingMore) return
    const start = olderHere ? olderHere.next : (firstCursor ?? null)
    if (!start) return
    const anchor = olderHere?.anchor ?? convexRows ?? []
    const rows = olderHere?.rows ?? []
    setOlder({ key: pageKey, anchor, rows, next: start, loading: true })
    void (async () => {
      let after: string | null = start
      const got: ConvexDetailTx[] = []
      try {
        for (let tries = 0; after && got.length === 0 && tries < OLDER_PAGE_TRIES; tries += 1) {
          const page = (await convex.query(api.markets.getTransactionsPage, { scope, slug, after, limit: OLDER_PAGE_ROWS })) as {
            rows: ConvexDetailTx[]
            next: string | null
          } | null
          if (!page) {
            after = null
            break
          }
          got.push(...page.rows)
          after = page.next
        }
      } catch {
        setOlder((current) => (current?.key === pageKey ? { ...current, loading: false } : current))
        return
      }
      setOlder((current) =>
        current?.key === pageKey ? { ...current, rows: [...current.rows, ...got], next: after, loading: false } : current,
      )
    })()
  }, [convex, convexRows, firstCursor, loadingMore, olderHere, pageKey, scope, slug])

  const rows = React.useMemo(() => {
    if (convexRows === undefined) {
      return mergeTransactionRows(sessionRows, [], seedRows, limit)
    }
    const extra = olderHere ? [...olderHere.anchor, ...olderHere.rows] : []
    const indexed = [...convexRows, ...extra]
    const shown = olderHere ? Number.POSITIVE_INFINITY : limit
    const fromConvex = indexed.map(mapConvexRow)
    if (keepSeedRows) {
      const seedHashes = new Set(seedRows.flatMap((row) => (row.txHash ? [row.txHash.toLowerCase()] : [])))
      const others = fromConvex.filter((row) => !row.txHash || !seedHashes.has(row.txHash.toLowerCase()))
      return mergeTransactionRows(sessionRows, others, seedRows, shown)
    }
    if (fromConvex.length > 0) {
      return mergeTransactionRows(sessionRows, fromConvex, [], shown)
    }
    return mergeTransactionRows(sessionRows, [], seedRows, limit)
  }, [convexRows, keepSeedRows, limit, mapConvexRow, olderHere, seedRows, sessionRows])

  return { rows, loading: Boolean(slug) && convexRows === undefined, hasMore, loadingMore, showMore }
}
