"use client"

import { HotMarketTrend } from "@/app/components/hot-markets/hot-market-trend"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatApy } from "@/app/lib/format"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { priceTrendOf, usePriceTrends } from "@/app/lib/prices/use-price-trends"
import { cn } from "@/lib/utils"

export function usePickerPrices(open: boolean, symbols: readonly string[]) {
  const { price: format } = useCurrency()
  const priceFor = useCanonicalPriceFor()
  const trends = usePriceTrends(open)
  const labelOf = (symbol: string) => {
    const price = priceFor(symbol)
    return price === undefined ? "" : format(price)
  }
  const columnWidth = `${Math.max(8, ...symbols.map((symbol) => labelOf(symbol).length))}ch`

  return function PickerPrice(symbol: string) {
    const trend = priceTrendOf(trends, symbol, priceFor(symbol))
    const change = trend?.changePct ?? 0
    const up = change >= 0
    return (
      <>
        <HotMarketTrend series={trend?.points} up={up} />
        <span className="shrink-0 whitespace-nowrap text-right font-data text-[15px]" style={{ minWidth: columnWidth }}>
          <span className="block font-normal leading-6 text-foreground">{labelOf(symbol)}</span>
          {/* Every row has its day's change: a flat one reads 0.00% with no arrow, one with no market series "—". */}
          {trends === undefined ? null : Math.abs(change) >= 0.005 ? (
            <span className={cn("block text-[12px] leading-4", up ? "text-success" : "text-danger")}>
              {up ? "\u25B2" : "\u25BC"} {formatApy(Math.abs(change))}
            </span>
          ) : (
            <span className="block text-[12px] leading-4 text-muted-foreground">{trend ? formatApy(0) : "\u2014"}</span>
          )}
        </span>
      </>
    )
  }
}
