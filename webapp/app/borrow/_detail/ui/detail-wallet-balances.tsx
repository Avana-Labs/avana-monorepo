"use client"

import { useCallback, useContext } from "react"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useShowDollarAmounts } from "@/app/components/display-preferences"
import { formatTokenAmount } from "@/app/lib/format"
import { formatTokenQuantityShort } from "@/app/lib/currency/format"
import { Skeleton } from "@/components/ui/skeleton"
import { TABLE_CELL_NUMERIC, TABLE_CELL_SECONDARY } from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"
import { DETAIL_FIGURE_CLASS, DETAIL_FIGURE_MUTED_CLASS } from "@/app/lib/ui/detail-table"
import {
  AvanaIdentityContext,
  BorrowSessionContext,
  LendSessionContext,
} from "@/app/lib/avana-session/avana-sessions-context"
import { usd6ToNumber } from "@/app/lib/borrow-system/model/units"
import { resolveLendMarketId } from "@/app/lib/lend-system/market-ids"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useSandboxPage } from "@/app/lib/network-mode/client"
import { useSandboxWalletBalances } from "@/app/lib/sandbox-mode/wallet-balances"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import { useTransactAccess } from "@/app/lib/transact-access"
import { actionPagePath } from "@/app/lib/action-system/contracts"
// The catalog file only: the swap-system barrel pulls in the swap session and its quote stack.
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"

/** A wallet's balance of one token: the amount, and its USD value when the token has a price. */
export type DetailWalletTokenBalance = { amount: number; usd: number | undefined }

export type DetailWalletBalances = {
  /** A wallet is connected (the Sandbox wallet counts): the tables show their Wallet balance column. */
  connected: boolean
  /** The wallet's token read has not landed yet (the Lend session's positions read carries the balances). */
  loading: boolean
  /** The wallet's balance of a token, by symbol, from the Lend session's wallet read. */
  token: (symbol: string) => DetailWalletTokenBalance
  /** The wallet's LP read has not landed yet (the Borrow session's own read). */
  lpLoading: boolean
  /** The USD value of the wallet's LP in a Borrow market, or in all of a row's band markets (walletLpBalancesUsd6). */
  lpUsd: (marketIds: string | readonly string[]) => number
  /** The band market among these that holds the wallet's largest LP; null when it holds none. */
  lpMarketIn: (marketIds: readonly string[]) => string | null
  /** The wallet supplies to this Lend market (an active position): its row's menu offers Withdraw. */
  hasDeposit: (lendMarketId: string) => boolean
  /** The first of these band markets the wallet has LP pledged in: its row's menu offers Remove and Collect there. */
  pledgedIn: (marketIds: readonly string[]) => string | null
  /** The wallet's open debt in this asset (by asset id or symbol), for Repay: its market and debt id. */
  debtIn: (asset: string) => { marketId: string; debtId: string } | null
}

/**
 * A wallet is connected (the Sandbox wallet counts). The market tables show their wallet columns (Wallet balance, Your
 * deposit) only then: a guest browsing the markets sees no empty column. Known in the server HTML (the gate's access
 * comes from the SIWE cookie), so a table never changes shape on load.
 */
export function useWalletConnected(): boolean {
  const access = useTransactAccess()
  const identity = useContext(AvanaIdentityContext)
  return access !== "guest" && (identity?.walletId ?? null) !== null
}

/**
 * The connected wallet's balances for a detail page's tables (D7), from the session data the detail sidebars already
 * read: the Lend session's token balances and the Borrow session's LP balances. No query of its own.
 */
/** A native token and its wrapped form: on a chain Earn's ETH reserve is the wallet's WETH, read under one name. */
const WRAPPED_ALIASES: Readonly<Record<string, readonly string[]>> = { weth: ["eth"], eth: ["weth"] }

/** The Sandbox wallet's own token rows; none on a chain, whose token balances come with the Lend session's read. */
function useSandboxTokenRows(walletId: string | null): UserAssetBalance[] | undefined {
  const sandbox = useSandboxPage()
  if (!sandbox) return undefined
  return useSandboxWalletBalances(walletId)
}

export function useDetailWalletBalances(): DetailWalletBalances {
  const identity = useContext(AvanaIdentityContext)
  const lend = useContext(LendSessionContext)
  const borrow = useContext(BorrowSessionContext)
  const priceFor = useCanonicalPriceFor()
  const walletId = identity?.walletId ?? null
  const connected = useWalletConnected()

  const sandboxRows = useSandboxTokenRows(connected ? walletId : null)

  const lendState = lend?.state
  const token = useCallback(
    (symbol: string): DetailWalletTokenBalance => {
      const balances = walletId ? lendState?.walletBalances[walletId] : undefined
      let amount = 0
      const key = symbol.toLowerCase()
      const price = priceFor(symbol)
      // The Sandbox wallet holds ETH and WETH apart, and Earn lists only ETH: a WETH row reads the wallet's own WETH,
      // never its ETH (3.55 stood in for 5.00).
      const own = sandboxRows?.filter((row) => row.sourceType === "wallet")
      if (own && WRAPPED_ALIASES[key]) {
        for (const row of own) if (row.assetId.toLowerCase() === key || row.symbol?.toLowerCase() === key) amount += row.amount
        return { amount, usd: price === undefined ? undefined : amount * price }
      }
      const wanted = new Set([key, ...(WRAPPED_ALIASES[key] ?? [])])
      if (balances && lendState) {
        for (const market of Object.values(lendState.markets)) {
          if (!wanted.has(market.asset.symbol.toLowerCase())) continue
          amount = Math.max(amount, balances[market.marketId] ?? 0)
        }
        for (const name of wanted) amount = Math.max(amount, balances[resolveLendMarketId(name)] ?? 0)
      }
      return { amount, usd: price === undefined ? undefined : amount * price }
    },
    [lendState, priceFor, sandboxRows, walletId],
  )

  const accounts = borrow?.state.accounts
  const lpUsd = useCallback(
    (marketIds: string | readonly string[]) => {
      const balances = walletId ? accounts?.[walletId]?.walletLpBalancesUsd6 : undefined
      if (!balances) return 0
      const ids = typeof marketIds === "string" ? [marketIds] : marketIds
      return usd6ToNumber(ids.reduce((sum, id) => sum + (balances[id] ?? BigInt(0)), BigInt(0)))
    },
    [accounts, walletId],
  )

  const lpMarketIn = useCallback(
    (marketIds: readonly string[]) => {
      const balances = walletId ? accounts?.[walletId]?.walletLpBalancesUsd6 : undefined
      let best: string | null = null
      for (const id of marketIds) {
        const value = balances?.[id] ?? BigInt(0)
        if (value > (best === null ? BigInt(0) : balances![best]!)) best = id
      }
      return best
    },
    [accounts, walletId],
  )

  const lendPositions = lendState?.positions
  const hasDeposit = useCallback(
    (lendMarketId: string) =>
      walletId !== null &&
      Object.values(lendPositions ?? {}).some(
        (position) =>
          position.walletId === walletId && position.marketId === lendMarketId && position.status === "active",
      ),
    [lendPositions, walletId],
  )
  const pledgedIn = useCallback(
    (marketIds: readonly string[]) =>
      (walletId ? accounts?.[walletId]?.collateralPositions : undefined)?.find(
        (position) => marketIds.includes(position.marketId) && position.collateralShares > BigInt(0),
      )?.marketId ?? null,
    [accounts, walletId],
  )
  const debtIn = useCallback(
    (asset: string) => {
      const wanted = asset.toLowerCase()
      const debt = (walletId ? accounts?.[walletId]?.debtPositions : undefined)?.find(
        (position) =>
          position.marketId !== undefined &&
          position.debtSharesUsd6 > BigInt(0) &&
          (position.assetId.toLowerCase() === wanted || position.baseAssetId.toLowerCase() === wanted),
      )
      return debt?.marketId ? { marketId: debt.marketId, debtId: debt.id } : null
    },
    [accounts, walletId],
  )

  const loading = connected && lend !== null && !lend.positionsLoaded
  // Only a chain session reads the wallet's LPs after the page: the Sandbox's session holds them from the start.
  const lpLoading = connected && borrow !== null && borrow.lpBalancesLoaded === false
  return { connected, loading, lpLoading, token, lpUsd, lpMarketIn, hasDeposit, pledgedIn, debtIn }
}

/** What a hidden balance reads, as the Portfolio's Wallet tab masks it. */
const HIDDEN_BALANCE = "••••"

/**
 * A Wallet balance cell in the detail tables' look (lib/ui/detail-table.ts), on one line and right-aligned: the amount,
 * then its USD value muted (a token held at zero reads "0 DAI $0.00"). An LP's balance is read in USD only, so it shows
 * the USD value alone, as the figure, or a muted "—" when there is none.
 */
export function WalletBalanceCell({ amount, symbol, usd }: { amount?: number; symbol?: string; usd: number | undefined }) {
  const { exact } = useCurrency()
  const showDollarAmounts = useShowDollarAmounts()
  // A token the wallet holds none of reads "0 DAI $0.00" like its neighbours; only an empty LP, read in USD alone, is a dash.
  const held = amount !== undefined || (usd ?? 0) > 0
  // Hide balances (Settings) masks the wallet's own holdings here as everywhere else (Sandbox check 52).
  if (held && !showDollarAmounts) {
    return (
      <div className="flex items-center justify-end">
        <span className={DETAIL_FIGURE_CLASS}>{HIDDEN_BALANCE}</span>
      </div>
    )
  }
  return (
    // On a phone the amount and its value stack, so the column stays narrow enough for the screen.
    <div className="flex items-center justify-end gap-2 max-sm:flex-col max-sm:items-end max-sm:gap-0">
      {!held ? (
        <span className={DETAIL_FIGURE_MUTED_CLASS}>—</span>
      ) : amount === undefined ? (
        <span className={DETAIL_FIGURE_CLASS}>{exact(usd ?? 0)}</span>
      ) : (
        <>
          <span className={DETAIL_FIGURE_CLASS}>{formatTokenAmount(amount, symbol, { display: true })}</span>
          {/* Nothing held is worth $0.00 whatever the price, so a zero row needs no price to say so. */}
          {usd !== undefined || amount === 0 ? <span className={DETAIL_FIGURE_MUTED_CLASS}>{exact(usd ?? 0)}</span> : null}
        </>
      )}
    </div>
  )
}

/**
 * The market tables' Wallet balance cell (Earn and Borrow lists, Aave's "Wallet balance"): the token amount over its
 * USD value, muted, as Total Deposits reads; an LP read in USD only shows the value alone. A dash with no wallet or
 * nothing held, a skeleton while the wallet's read is loading.
 */
export function TableWalletBalanceCell({
  wallet,
  symbol,
  lpMarketIds,
}: {
  wallet: DetailWalletBalances
  symbol?: string
  /** The band markets of an LP row; their balances are summed. */
  lpMarketIds?: readonly string[]
}) {
  const { compact } = useCurrency()
  const showDollarAmounts = useShowDollarAmounts()
  if (lpMarketIds === undefined ? wallet.loading : wallet.lpLoading) {
    // The figure's own lines (one for an LP's value, two for a token over its value), so it lands where it stood.
    return (
      <div aria-hidden>
        <div className={TABLE_CELL_NUMERIC}>
          <Skeleton className="inline-block h-3.5 w-16 align-middle" />
        </div>
        {lpMarketIds === undefined ? (
          <div className={TABLE_CELL_SECONDARY}>
            <Skeleton className="inline-block h-3 w-10 align-middle" />
          </div>
        ) : null}
      </div>
    )
  }
  if (!wallet.connected) return <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>—</div>
  if (lpMarketIds !== undefined) {
    const usd = wallet.lpUsd(lpMarketIds)
    return usd > 0 ? (
      <div className={TABLE_CELL_NUMERIC}>{showDollarAmounts ? compact(usd) : HIDDEN_BALANCE}</div>
    ) : (
      <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>—</div>
    )
  }
  const held = symbol ? wallet.token(symbol) : { amount: 0, usd: undefined }
  if (!symbol || held.amount <= 0) return <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>—</div>
  // Hide balances (Settings) masks what the wallet holds, as the Portfolio does (Sandbox check 52).
  if (!showDollarAmounts) return <div className={TABLE_CELL_NUMERIC}>{HIDDEN_BALANCE}</div>
  return (
    <>
      <div className={TABLE_CELL_NUMERIC}>{formatTokenQuantityShort(held.amount, symbol)}</div>
      {held.usd !== undefined ? (
        <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>{compact(held.usd)}</div>
      ) : null}
    </>
  )
}

/** The page a list row's menu returns to after an action: the list it was opened from. */
type MenuReturn = "/earn" | "/borrow" | "/loop"

/** A Swap page link with this token picked to sell, back to the list after; null for a token Swap does not trade. */
export function swapFromHref(symbol: string, returnHref: MenuReturn): string | null {
  const wanted = symbol.toLowerCase()
  const asset = SWAP_ASSETS.find(
    (item) => item.isSwapEnabled && !item.isLpToken && (item.symbol.toLowerCase() === wanted || item.id === wanted),
  )
  return asset ? `/swap?${new URLSearchParams({ from: asset.id, return: returnHref }).toString()}` : null
}

/** Repay the wallet's debt in this asset, when it has one (the Portfolio's Repay link). */
export function repayDebtHref(debt: { marketId: string; debtId: string }, returnHref: MenuReturn): string {
  return actionPagePath("borrow", "repay", { market: debt.marketId, debt: debt.debtId, return: returnHref })
}
