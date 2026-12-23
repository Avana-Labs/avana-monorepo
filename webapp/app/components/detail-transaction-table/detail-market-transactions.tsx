"use client"

import * as React from "react"
import { DetailTransactionTable } from "@/app/components/detail-transaction-table/DetailTransactionTable"
import {
  BORROW_ASSET_KIND_CONFIG,
  BORROW_POOL_KIND_CONFIG,
  LEND_KIND_CONFIG,
  LOOP_KIND_CONFIG,
  type DetailTransactionPreset,
  type TransactionKindConfig,
} from "@/app/components/detail-transaction-table/kind-configs"
import type { DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"
import { enrichDetailTransactionRow } from "@/app/lib/detail-page/transaction-history"
import { useDetailMarketTransactions } from "@/app/lib/detail-page/use-detail-market-transactions"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { useChainNowMs } from "@/app/lib/network-mode/chain-clock"
import { useUmbrellaActivityRows, type UmbrellaActivityTarget } from "@/app/lib/umbrella/use-umbrella-activity-rows"

type Scope = "asset" | "pool" | "lend"

const NO_SESSION_ROWS: DetailTransactionRow[] = []

type Props = {
  scope: Scope
  slug: string | undefined
  seedRows: DetailTransactionRow[]
  sessionRows?: DetailTransactionRow[]
  preset?: DetailTransactionPreset
  kindConfig: TransactionKindConfig
  context?: Record<string, string>
  title?: string
  /** An Earn market: the wallet's Umbrella actions on its asset join its own Supply and Withdraw rows. */
  umbrella?: UmbrellaActivityTarget
  /** `seedRows` are listed with the market's indexed rows, not only without them (a Loop market's executions). */
  keepSeedRows?: boolean
}

/** Provides live public activity when the surrounding page has no wallet runtime. */
export function DetailMarketTransactions(props: Props) {
  return (
    <SiweConvexProvider>
      <MarketTransactions {...props} />
    </SiweConvexProvider>
  )
}

function MarketTransactions({
  scope,
  slug,
  seedRows,
  sessionRows = NO_SESSION_ROWS,
  preset = "standard",
  kindConfig,
  context,
  title,
  umbrella,
  keepSeedRows = false,
}: Props) {
  // Umbrella is in no indexed export: its rows are the wallet's own, merged like the session's (newest first, one per hash).
  const umbrellaRows = useUmbrellaActivityRows(scope === "lend" && umbrella ? umbrella : null)
  const walletRows = React.useMemo(() => {
    if (umbrellaRows.length === 0) return sessionRows
    const hashes = new Set(sessionRows.flatMap((row) => (row.txHash ? [row.txHash.toLowerCase()] : [])))
    return [...sessionRows, ...umbrellaRows.filter((row) => !row.txHash || !hashes.has(row.txHash.toLowerCase()))]
  }, [sessionRows, umbrellaRows])
  const { rows: transactions, hasMore, loadingMore, showMore } = useDetailMarketTransactions({
    scope,
    slug,
    seedRows,
    sessionRows: walletRows,
    keepSeedRows,
    mapConvexRow: (row) => ({
      id: row.id,
      at: row.at,
      kind: row.kind,
      amountLabel: row.amountLabel,
      amountUsd: row.amountUsd,
      tokenAmountLabel: row.tokenAmountLabel,
      token0AmountLabel: row.token0AmountLabel,
      token1AmountLabel: row.token1AmountLabel,
      tokenSymbol: row.tokenSymbol,
      tokenSymbolSecondary: row.tokenSymbolSecondary,
      counterpartyLabel: row.counterpartyLabel,
      walletLabel: row.walletLabel,
      txHashShort: row.txHashShort,
      txHash: row.txHash,
    }),
  })

  // Indexed rows carry block times: their ages run on the chain's clock (session rows bring their own `timeLabel`).
  const nowMs = useChainNowMs()
  const enrichedTransactions = React.useMemo(
    () => transactions.map((row) => enrichDetailTransactionRow(row, context ?? {}, preset)),
    [context, preset, transactions],
  )

  return (
    <DetailTransactionTable
      transactions={enrichedTransactions}
      preset={
        preset === "pool" && enrichedTransactions.some((row) => row.txHash && !row.tokenAmountLabel?.includes("/"))
          ? "standard"
          : preset
      }
      kindConfig={kindConfig}
      context={context}
      title={title}
      nowMs={nowMs}
      // Borrow DEBT feed: each row is a single borrowed token whose record stores only USD, so
      // reconcile the token quantity to that USD at the live price. Pool/lend carry real
      // recorded amounts and keep the frozen-of-record display.
      reconcileTokenToLiveUsd={scope === "asset"}
      // Older rows than the first page, a page at a time (B7, 23 Dec: the page stopped at its newest 25).
      {...(hasMore ? { onShowMore: showMore } : {})}
      loadingMore={loadingMore}
    />
  )
}

export { BORROW_ASSET_KIND_CONFIG, BORROW_POOL_KIND_CONFIG, LEND_KIND_CONFIG, LOOP_KIND_CONFIG }
