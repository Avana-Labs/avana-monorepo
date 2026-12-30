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
import { FitFigure } from "@/app/lib/ui/fit-figure"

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
      <span className={AMOUNT_CLASS}>
        <FitFigure value={amount} />
      </span>
    </div>
  )
}

/** A compact amount, then the whole symbol: where room runs short the amount goes shorter, never the symbol. */
function CompactTokenAmountWithIcon({ symbol, amount }: { symbol: string; amount: string }) {
  const quantity = Number(plainFigure(amount))
  return (
    <div className="flex w-full min-w-0 items-center justify-start gap-1.5">
      <TokenIcon symbol={symbol} size="sm" className="size-5 shrink-0" />
      <span className={AMOUNT_CLASS}>
        <FitFigure value={Number.isFinite(quantity) ? formatCompactTokenAmount(quantity) : amount} />
      </span>
      {/* The space only separates them for a reader: a flex item's leading space never shows. */}
      <span className="shrink-0 font-data text-[14px] font-normal tracking-normal text-foreground">{` ${symbol}`}</span>
    </div>
  )
}

function LpPairWithIcons({ token0, token1 }: { token0: string; token1: string }) {
  return (
    <div className="flex w-full min-w-0 items-center justify-start gap-1.5">
      <span className="flex shrink-0 items-center" aria-hidden>
        <TokenIcon symbol={token0} size="sm" className="size-5 shrink-0" />
        <TokenIcon symbol={token1} size="sm" className="-ml-1.5 size-5 shrink-0" />
      </span>
      <span className={cn(AMOUNT_CLASS, "truncate")}>{`${token0} / ${token1}`}</span>
    </div>
  )
}

export function TransactionTokenCell({
  row,
  priceContext,
  reconcileToLiveUsd = false,
  compactAmount = false,
  pairOrder,
}: {
  row: DetailTransactionRow
  priceContext?: TransactionPriceContext
  reconcileToLiveUsd?: boolean
  /** A narrow column: the amount compact (about three digits) and the symbol never cut. */
  compactAmount?: boolean
  /** The page title's pair: a row's pair of the same two tokens is written in this order. */
  pairOrder?: readonly [string, string] | null
}) {
  if (row.lpPair && row.tokenSymbol && row.tokenSymbolSecondary) {
    const [token0, token1] = orderPair([row.tokenSymbol, row.tokenSymbolSecondary], pairOrder)
    return <LpPairWithIcons token0={token0} token1={token1} />
  }
  const vaultPair = row.tokenSymbol ? vaultTokenPair(row.tokenSymbol) : null
  if (vaultPair) {
    const [token0, token1] = orderPair(vaultPair, pairOrder)
    return <LpPairWithIcons token0={token0} token1={token1} />
  }
  const token = resolveTransactionTokenDisplay(row, priceContext, reconcileToLiveUsd)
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
        <FitFigure value={compact(usdValue)} />
      </span>
    </div>
  )
}

export function useDetailTransactionPriceContext(context: Record<string, string> = {}) {
  return useTransactionPriceContext(context)
}

export function vaultTokenPair(symbol: string): [string, string] | null {
  // A venue or kind part before the pair ("avuni-v2-WBTC-USDC-F", "avuni-loop-USDC-USDT-F") is all lower case; a token symbol has a capital ("cbBTC"), so the pair is never read as "v2/WBTC" or "loop/USDC".
  const token = "([A-Za-z0-9.]*[A-Z][A-Za-z0-9.]*)"
  const match = symbol.match(new RegExp(`^av[a-z0-9]*-(?:[a-z][a-z0-9]*-)*${token}-${token}(?:-|$)`))
  return match ? [match[1]!, match[2]!] : null
}

/** The pair a page's title names: the pool's two tokens, or a Loop page's "USDC / WETH" label. */
export function pagePairOrder(context: Record<string, string>): [string, string] | null {
  if (context.token0Symbol && context.token1Symbol) return [context.token0Symbol, context.token1Symbol]
  const parts = (context.collateralSymbol ?? "").split("/").map((part) => part.trim())
  return parts.length === 2 && parts[0] && parts[1] ? [parts[0], parts[1]] : null
}

/** The pair in the title's order when it holds the same two tokens (any letter case); otherwise as it came. */
export function orderPair(pair: readonly [string, string], order: readonly [string, string] | null | undefined): [string, string] {
  if (!order) return [pair[0], pair[1]]
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  return same(pair[0], order[1]) && same(pair[1], order[0]) && !same(pair[0], pair[1]) ? [pair[1], pair[0]] : [pair[0], pair[1]]
}
