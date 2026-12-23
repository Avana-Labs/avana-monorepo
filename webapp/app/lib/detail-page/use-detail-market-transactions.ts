"use client"

import * as React from "react"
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
  /**
   * The seed rows are a feed of their own, listed with the market's indexed rows rather than in their place (a Loop
   * market's executions beside its pool's pledges and borrows). An indexed row of an execution's transaction gives way.
   */
  keepSeedRows?: boolean
}) {
  // Everyone's activity on the market, the same for every visitor: from the CDN, a minute a copy (edge-queries.ts).
  const convexRows = useFastQuery(api.markets.getRecentTransactions, slug ? { scope, slug, limit } : "skip")

  return React.useMemo(() => {
    if (convexRows === undefined) {
      return mergeTransactionRows(sessionRows, [], seedRows, limit)
    }
    // The query already returns all users' activity when it exists and
    // seeded walletEvents only as a fallback, so map whatever it chose.
    const fromConvex = convexRows.map(mapConvexRow)
    if (keepSeedRows) {
      const seedHashes = new Set(seedRows.flatMap((row) => (row.txHash ? [row.txHash.toLowerCase()] : [])))
      const others = fromConvex.filter((row) => !row.txHash || !seedHashes.has(row.txHash.toLowerCase()))
      return mergeTransactionRows(sessionRows, others, seedRows, limit)
    }
    if (fromConvex.length > 0) {
      return mergeTransactionRows(sessionRows, fromConvex, [], limit)
    }
    return mergeTransactionRows(sessionRows, [], seedRows, limit)
  }, [convexRows, keepSeedRows, limit, mapConvexRow, seedRows, sessionRows])
}
