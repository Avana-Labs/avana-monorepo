"use client"

import * as React from "react"
import { TokenIcon } from "@/app/components/token-icon"
import type { DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { cn } from "@/lib/utils"
import {
  formatCompactTokenAmount,
  resolvePoolTokenAmounts,
  resolvePoolUsdValue,
  resolveTransactionTokenDisplay,
  resolveTransactionUsdValue,
  type TransactionPriceContext,
} from "@/app/lib/detail-page/transaction-display"
import { plainFigure } from "@/app/lib/currency/locale-digits"

const AMOUNT_CLASS = "min-w-0 font-data text-[14px] font-normal tabular-nums tracking-normal text-foreground"

function useTransactionPriceContext(context: Record<string, string> = {}): TransactionPriceContext {
  const getLivePriceUsd = useCanonicalPriceFor()
  const token0Weight = context.token0Weight ? Number(context.token0Weight) : undefined
  const token1Weight = context.token1Weight ? Number(context.token1Weight) : undefined
  return React.useMemo(
    () => ({
      getLivePriceUsd,
      token0Weight: Number.isFinite(token0Weight) ? token0Weight : undefined,
      token1Weight: Number.isFinite(token1Weight) ? token1Weight : undefined,
    }),
    [getLivePriceUsd, token0Weight, token1Weight],
  )
}

/** A phone table's figure (the Activity History's value): right-aligned and in the foreground below sm. */
const PHONE_FIGURE_ALIGN = "max-sm:justify-end"
const PHONE_FIGURE_TEXT = "max-sm:text-foreground"

function EmptyAlign({ phoneFigure = false }: { phoneFigure?: boolean }) {
  return (
    <div className={cn("flex w-full items-center justify-start", phoneFigure && PHONE_FIGURE_ALIGN)}>
      <span className={cn(AMOUNT_CLASS, "text-muted-foreground")}>—</span>
    </div>
  )
}

function TokenAmountWithIcon({ symbol, amount }: { symbol: string; amount: string }) {
  return (
    <div className="flex w-full items-center justify-start gap-1.5">
      <TokenIcon symbol={symbol} size="sm" className="size-5 shrink-0" />
      <span className={AMOUNT_CLASS}>{amount}</span>
    </div>
  )
}

/** A compact amount, then the whole symbol: where room runs short the amount gives way, never the symbol. */
function CompactTokenAmountWithIcon({ symbol, amount }: { symbol: string; amount: string }) {
  const quantity = Number(plainFigure(amount))
  return (
    <div className="flex w-full min-w-0 items-center justify-start gap-1.5">
      <TokenIcon symbol={symbol} size="sm" className="size-5 shrink-0" />
      <span className={cn(AMOUNT_CLASS, "truncate")}>
        {Number.isFinite(quantity) ? formatCompactTokenAmount(quantity) : amount}
      </span>
      {/* The space only separates them for a reader: a flex item's leading space never shows. */}
      <span className="shrink-0 font-data text-[14px] font-normal tracking-normal text-foreground">{` ${symbol}`}</span>
    </div>
  )
}

/** An LP pair with no amount of either token on record: both tokens' icons and the pair's name. */
function LpPairWithIcons({ token0, token1 }: { token0: string; token1: string }) {
  return (
    <div className="flex w-full min-w-0 items-center justify-start gap-1.5">
      <span className="flex shrink-0 items-center" aria-hidden>
        <TokenIcon symbol={token0} size="sm" className="size-5 shrink-0" />
        <TokenIcon symbol={token1} size="sm" className="-ml-1.5 size-5 shrink-0" />
      </span>
      <span className={cn(AMOUNT_CLASS, "truncate")}>{`${token0}/${token1}`}</span>
    </div>
  )
}

export function TransactionTokenCell({
  row,
  priceContext,
  reconcileToLiveUsd = false,
  compactAmount = false,
}: {
  row: DetailTransactionRow
  priceContext?: TransactionPriceContext
  reconcileToLiveUsd?: boolean
  /** A narrow column: the amount compact (about three digits) and the symbol never cut. */
  compactAmount?: boolean
}) {
  if (row.lpPair && row.tokenSymbol && row.tokenSymbolSecondary) {
    return <LpPairWithIcons token0={row.tokenSymbol} token1={row.tokenSymbolSecondary} />
  }
  // A pledge row named by the market's vault token ("1,000.59 avuni-USDC-USDT-100-F"): the pair with its icons (#36).
  const vaultPair = row.tokenSymbol ? vaultTokenPair(row.tokenSymbol) : null
  if (vaultPair) return <LpPairWithIcons token0={vaultPair[0]} token1={vaultPair[1]} />
  const token = resolveTransactionTokenDisplay(row, priceContext, reconcileToLiveUsd)
  // S15: no amount (a session row with only a USD figure) read "U — USD"; leave the cell empty instead.
  if (!token || !token.amount || token.amount === "—" || token.symbol === "USD") return <EmptyAlign />
  if (compactAmount) return <CompactTokenAmountWithIcon symbol={token.symbol} amount={token.amount} />

  return <TokenAmountWithIcon symbol={token.symbol} amount={`${token.amount} ${token.symbol}`} />
}

export function TransactionPoolTokenCell({
  row,
  leg,
  token0Symbol,
  token1Symbol,
  priceContext,
}: {
  row: DetailTransactionRow
  leg: "token0" | "token1"
  token0Symbol: string
  token1Symbol: string
  priceContext?: TransactionPriceContext
}) {
  const { token0Amount, token1Amount } = resolvePoolTokenAmounts(row, token0Symbol, token1Symbol, priceContext)
  const amount = leg === "token0" ? token0Amount : token1Amount
  const symbol = leg === "token0" ? token0Symbol : token1Symbol

  if (!amount || amount === "—") return <EmptyAlign />
  return <TokenAmountWithIcon symbol={symbol} amount={amount} />
}

export function TransactionUsdCell({
  row,
  priceContext,
  poolSymbols,
  reconcileToLiveUsd = false,
  phoneFigure = false,
}: {
  row: DetailTransactionRow
  priceContext?: TransactionPriceContext
  poolSymbols?: { token0: string; token1: string }
  reconcileToLiveUsd?: boolean
  /** The figure a phone row keeps (the Activity History's): right-aligned and in the foreground below sm. */
  phoneFigure?: boolean
}) {
  const { compact } = useCurrency()
  const usdValue = poolSymbols
    ? resolvePoolUsdValue(row, poolSymbols.token0, poolSymbols.token1, priceContext)
    : resolveTransactionUsdValue(row, priceContext, reconcileToLiveUsd)

  if (usdValue == null) return <EmptyAlign phoneFigure={phoneFigure} />

  return (
    <div className={cn("flex w-full items-center justify-start", phoneFigure && PHONE_FIGURE_ALIGN)}>
      <span className={cn(AMOUNT_CLASS, "text-muted-foreground", phoneFigure && PHONE_FIGURE_TEXT)}>
        {compact(usdValue)}
      </span>
    </div>
  )
}

export function useDetailTransactionPriceContext(context: Record<string, string> = {}) {
  return useTransactionPriceContext(context)
}

/** Pool / legacy combined cell — prefer split columns on pool preset. */
export function TransactionAmountCell({
  row,
  priceContext,
}: {
  row: DetailTransactionRow
  priceContext?: TransactionPriceContext
}) {
  return (
    <div className="flex w-full items-center justify-start gap-3">
      <TransactionTokenCell row={row} priceContext={priceContext} />
      <TransactionUsdCell row={row} priceContext={priceContext} />
    </div>
  )
}

/** The pair of an Avana vault token symbol ("avuni-USDC-USDT-100-F" → USDC, USDT); null for any other symbol. */
export function vaultTokenPair(symbol: string): [string, string] | null {
  // A venue or kind part before the pair ("avuni-v2-WBTC-USDC-F", "avuni-loop-USDC-USDT-F") is all lower case; a token
  // symbol has a capital ("cbBTC"), so the pair is never read as "v2/WBTC" or "loop/USDC".
  const token = "([A-Za-z0-9.]*[A-Z][A-Za-z0-9.]*)"
  const match = symbol.match(new RegExp(`^av[a-z0-9]*-(?:[a-z][a-z0-9]*-)*${token}-${token}(?:-|$)`))
  return match ? [match[1]!, match[2]!] : null
}
