"use client"

import { useCallback, useContext, useMemo } from "react"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useShowDollarAmounts } from "@/app/components/display-preferences"
import { formatTokenAmount } from "@/app/lib/format"
import { formatTokenQuantityShort } from "@/app/lib/currency/format"
import { Skeleton } from "@/components/ui/skeleton"
import { TABLE_CELL_NUMERIC, TABLE_CELL_SECONDARY } from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { DETAIL_FIGURE_CLASS, DETAIL_FIGURE_MUTED_CLASS } from "@/app/lib/ui/detail-table"
import { LIST_DASH, LIST_FIGURE, LIST_FIGURE_SUB, listCents } from "@/app/lib/ui/market-list-table"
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
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import { readDeviceCopy, WALLET_LP_COPY } from "@/app/lib/chain/device-copy"
import { useHasMounted } from "@/app/lib/ui/use-has-mounted"
import { useSteadyFigures } from "@/app/portfolio-2/use-steady-figures"
import { swapHref } from "@/app/lib/action-system/swap-address"

export type DetailWalletTokenBalance = { amount: number; usd: number | undefined }

export type DetailWalletBalances = {
  connected: boolean
  loading: boolean
  token: (symbol: string) => DetailWalletTokenBalance
  lpLoading: boolean
  lpUsd: (marketIds: string | readonly string[]) => number
  lpMarketIn: (marketIds: readonly string[]) => string | null
  hasDeposit: (lendMarketId: string) => boolean
  pledgedIn: (marketIds: readonly string[]) => string | null
  debtIn: (asset: string) => { marketId: string; debtId: string } | null
}

/** A wallet is connected (the Sandbox wallet counts). Known in the server HTML (the gate's access comes from the SIWE cookie), so a table never changes shape on load. */
export function useWalletConnected(): boolean {
  const access = useTransactAccess()
  const identity = useContext(AvanaIdentityContext)
  return access !== "guest" && (identity?.walletId ?? null) !== null
}

const WRAPPED_ALIASES: Readonly<Record<string, readonly string[]>> = { weth: ["eth"], eth: ["weth"] }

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
  const sandbox = useSandboxPage()

  const lendState = lend?.state
  const accounts = borrow?.state.accounts
  // Until the wallet's LPs are read, the values this device last read stand in (after hydration, so the server's frame still matches).
  const mounted = useHasMounted()
  // The Sandbox's LPs are read with its borrow session (it has no separate LP read); the hydration frame keeps the server's.
  const lpRead = sandbox ? !mounted || borrow?.positionsLoaded !== false : borrow?.lpBalancesLoaded !== false
  const lendRead = lend?.positionsLoaded !== false
  const liveTokens = walletId ? lendState?.walletBalances?.[walletId] : undefined
  const liveLp = walletId ? accounts?.[walletId]?.walletLpBalancesUsd6 : undefined
  const tabCopy = useSandboxBalancesCopy(sandbox && connected ? walletId : null, lendRead && lpRead, liveTokens, liveLp)
  const tokenBalances = !lendRead && tabCopy ? tabCopy.tokens : liveTokens

  const token = useCallback(
    (symbol: string): DetailWalletTokenBalance => {
      const balances = tokenBalances
      let amount = 0
      const key = symbol.toLowerCase()
      const price = priceFor(symbol)
      // The Sandbox wallet holds ETH and WETH apart, and Earn lists only ETH: a WETH row reads the wallet's own WETH, never its ETH (3.55 stood in for 5.00).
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
    [lendState, priceFor, sandboxRows, tokenBalances],
  )

  const lpCopy = useMemo(
    () =>
      mounted && connected && walletId && !lpRead && !sandbox
        ? readDeviceCopy<Record<string, bigint>>(WALLET_LP_COPY, walletId)
        : null,
    [connected, lpRead, mounted, sandbox, walletId],
  )
  const tabLp = !lpRead && tabCopy ? tabCopy.lp : null
  const lpBalances = lpCopy ?? tabLp ?? liveLp
  const lpUsd = useCallback(
    (marketIds: string | readonly string[]) => {
      const balances = lpBalances
      if (!balances) return 0
      const ids = typeof marketIds === "string" ? [marketIds] : marketIds
      return usd6ToNumber(ids.reduce((sum, id) => sum + (balances[id] ?? BigInt(0)), BigInt(0)))
    },
    [lpBalances],
  )

  const lpMarketIn = useCallback(
    (marketIds: readonly string[]) => {
      const balances = lpBalances
      let best: string | null = null
      for (const id of marketIds) {
        const value = balances?.[id] ?? BigInt(0)
        if (value > (best === null ? BigInt(0) : balances![best]!)) best = id
      }
      return best
    },
    [lpBalances],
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

  // A balance already known (this device's last read, painted while the chain is read again) shows in place of a skeleton.
  const tokensKnown = Object.keys(tokenBalances ?? {}).length > 0
  const loading = connected && lend !== null && !lend.positionsLoaded && !tokensKnown
  const lpLoading = connected && borrow !== null && !lpRead && !lpCopy && !tabLp
  return { connected, loading, lpLoading, token, lpUsd, lpMarketIn, hasDeposit, pledgedIn, debtIn }
}

type SandboxBalancesCopy = { tokens: Record<string, number>; lp: Record<string, string> }

/** The Sandbox tab's last wallet balances (the Portfolio hero's tab copy): a reload paints them while the Sandbox engine starts, never a skeleton or "—". */
function useSandboxBalancesCopy(
  walletId: string | null,
  read: boolean,
  tokens: Record<string, number> | undefined,
  lp: Record<string, bigint> | undefined,
): { tokens: Record<string, number>; lp: Record<string, bigint> } | null {
  const live = useMemo<SandboxBalancesCopy>(
    () => ({ tokens: tokens ?? {}, lp: Object.fromEntries(Object.entries(lp ?? {}).map(([id, usd6]) => [id, String(usd6)])) }),
    [lp, tokens],
  )
  const steady = useSteadyFigures(walletId ? `sandbox-wallet:${walletId}` : null, live, read, { session: true })
  return useMemo(() => {
    if (!walletId || read || !steady) return null
    try {
      const lpUsd6 = Object.fromEntries(Object.entries(steady.lp ?? {}).map(([id, usd6]) => [id, BigInt(usd6)]))
      return { tokens: steady.tokens ?? {}, lp: lpUsd6 }
    } catch {
      return null
    }
  }, [read, steady, walletId])
}

const HIDDEN_BALANCE = "••••"

export function WalletBalanceCell({ amount, symbol, usd }: { amount?: number; symbol?: string; usd: number | undefined }) {
  const { exact } = useCurrency()
  const showDollarAmounts = useShowDollarAmounts()
  // None held reads "—", never "0.00 DAI $0.00".
  const held = (amount ?? 0) > 0 || (amount === undefined && (usd ?? 0) > 0)
  if (held && !showDollarAmounts) {
    return (
      <div className="flex items-center justify-end">
        <span className={DETAIL_FIGURE_CLASS}>{HIDDEN_BALANCE}</span>
      </div>
    )
  }
  return (
    <div className="flex items-center justify-end gap-2 max-sm:flex-col max-sm:items-end max-sm:gap-0">
      {!held ? (
        <span className={DETAIL_FIGURE_MUTED_CLASS}>—</span>
      ) : amount === undefined ? (
        <span className={DETAIL_FIGURE_CLASS}>{exact(usd ?? 0)}</span>
      ) : (
        <>
          <span className={DETAIL_FIGURE_CLASS}>{formatTokenAmount(amount, symbol, { display: true })}</span>
          {usd !== undefined ? <span className={DETAIL_FIGURE_MUTED_CLASS}>{exact(usd)}</span> : null}
        </>
      )}
    </div>
  )
}

/** The default table look, and the Earn and Borrow lists' own (14px over 12px, cents muted on a full currency figure). */
const WALLET_CELL_LOOK = {
  table: {
    figure: TABLE_CELL_NUMERIC,
    sub: cn(TABLE_CELL_SECONDARY, "tabular-nums whitespace-nowrap"),
    dash: cn(TABLE_CELL_SECONDARY, "tabular-nums"),
    cents: undefined,
  },
  list: { figure: LIST_FIGURE, sub: LIST_FIGURE_SUB, dash: LIST_DASH, cents: listCents },
} as const

export function TableWalletBalanceCell({
  wallet,
  symbol,
  lpMarketIds,
  look = "table",
}: {
  wallet: DetailWalletBalances
  symbol?: string
  lpMarketIds?: readonly string[]
  look?: keyof typeof WALLET_CELL_LOOK
}) {
  const { compact } = useCurrency()
  const showDollarAmounts = useShowDollarAmounts()
  const style = WALLET_CELL_LOOK[look]
  if (lpMarketIds === undefined ? wallet.loading : wallet.lpLoading) {
    return (
      <div aria-hidden>
        <div className={style.figure}>
          <Skeleton className="inline-block h-3.5 w-16 align-middle" />
        </div>
        {lpMarketIds === undefined ? (
          <div className={style.sub}>
            <Skeleton className="inline-block h-3 w-10 align-middle" />
          </div>
        ) : null}
      </div>
    )
  }
  if (!wallet.connected) return <div className={style.dash}>—</div>
  if (lpMarketIds !== undefined) return <LpUsdFigure usd={wallet.lpUsd(lpMarketIds)} look={look} />
  const held = symbol ? wallet.token(symbol) : { amount: 0, usd: undefined }
  if (!symbol) return <div className={style.dash}>—</div>
  if (!showDollarAmounts) return <div className={style.figure}>{HIDDEN_BALANCE}</div>
  // None held reads "—", as the LP column and the market pages' wallet column do.
  if (held.amount <= 0) return <div className={style.dash}>—</div>
  return (
    <>
      {/* Drawn smaller where an 8-figure balance would run over the next column. */}
      <div className={style.figure}>
        <FitFigure value={formatTokenQuantityShort(held.amount, symbol)} />
      </div>
      {held.usd !== undefined ? (
        <div className={style.sub}>
          <FitFigure value={compact(held.usd)} />
        </div>
      ) : null}
    </>
  )
}

function LpUsdFigure({ usd, look }: { usd: number; look: keyof typeof WALLET_CELL_LOOK }) {
  const { compact } = useCurrency()
  const showDollarAmounts = useShowDollarAmounts()
  const style = WALLET_CELL_LOOK[look]
  return usd > 0 ? (
    <div className={style.figure}>
      <FitFigure value={showDollarAmounts ? compact(usd) : HIDDEN_BALANCE} render={showDollarAmounts ? style.cents : undefined} />
    </div>
  ) : (
    <div className={style.dash}>—</div>
  )
}

/** A row's LP balance cell from the figures its table read once, as `TableWalletBalanceCell` draws it from the wallet. */
export function LpWalletBalanceCell({
  connected,
  loading,
  usd,
  look = "table",
}: {
  connected: boolean
  loading: boolean
  usd: number
  look?: keyof typeof WALLET_CELL_LOOK
}) {
  const style = WALLET_CELL_LOOK[look]
  if (loading) {
    return (
      <div aria-hidden>
        <div className={style.figure}>
          <Skeleton className="inline-block h-3.5 w-16 align-middle" />
        </div>
      </div>
    )
  }
  if (!connected) return <div className={style.dash}>—</div>
  return <LpUsdFigure usd={usd} look={look} />
}

/** The list a menu's action returns to: a market list, or a Portfolio tab. */
type MenuReturn = "/earn" | "/borrow" | "/leverage" | `/portfolio?tab=${string}`

export function swapFromHref(symbol: string, returnHref: MenuReturn): string | null {
  const wanted = symbol.toLowerCase()
  const asset = SWAP_ASSETS.find(
    (item) => item.isSwapEnabled && !item.isLpToken && (item.symbol.toLowerCase() === wanted || item.id === wanted),
  )
  return asset ? swapHref({ from: asset.id, return: returnHref }) : null
}

export function repayDebtHref(debt: { marketId: string; debtId: string }, returnHref: MenuReturn): string {
  return actionPagePath("borrow", "repay", { market: debt.marketId, debt: debt.debtId, return: returnHref })
}
