"use client"

import { cn } from "@/lib/utils"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"

const FACE =
  "block min-w-0 [grid-area:1/1] transition-[transform,opacity] duration-300 ease-out [backface-visibility:hidden] motion-reduce:transition-none"
/** A face's line: cut with an ellipsis, or with `wrap` kept whole on its one line (and never a third line). */
const LINE = { cut: "truncate", wrap: "truncate" } as const

/** Secondary line in a table row. Desktop (hover-capable, md+): `front` flips over to `back` while the row is hovered or focused — the row must carry Tailwind's `group` class. */
export function HoverFlip({
  front,
  back,
  touch = back,
  wrap = false,
}: {
  front: string
  back: string
  touch?: string
  /** Keep a long line whole instead of cutting it (a pool's venue and fee tier are never cut), on one line. */
  wrap?: boolean
}) {
  const line = LINE[wrap ? "wrap" : "cut"]
  return (
    <>
      {/* The figure line is never cut: too long for its column ("$12,345,678.90 Draw cap"), it fits itself as FitFigure does. */}
      <span className="block min-w-0 [@media(hover:hover)_and_(min-width:768px)]:hidden">
        <FitFigure value={touch} />
      </span>
      <span className="hidden min-w-0 [perspective:240px] [@media(hover:hover)_and_(min-width:768px)]:grid">
        <span
          className={cn(
            FACE,
            line,
            "origin-top group-hover:opacity-0 group-hover:[transform:translateY(-50%)_rotateX(90deg)] group-focus-within:opacity-0 group-focus-within:[transform:translateY(-50%)_rotateX(90deg)]",
          )}
        >
          {front}
        </span>
        <span
          className={cn(
            FACE,
            line,
            "origin-bottom opacity-0 [transform:translateY(50%)_rotateX(-90deg)] group-hover:opacity-100 group-hover:[transform:none] group-focus-within:opacity-100 group-focus-within:[transform:none]",
          )}
        >
          <FitFigure value={back} />
        </span>
      </span>
    </>
  )
}

/** Token line: the ticker, flipping to `detail` (a unit price, "$18.5M Supply") on hover; ticker alone without one, and on
 * touch (no hover to flip it). With `noTicker` (the name above is already the ticker) only `detail` shows. */
export function TickerPriceFlip({
  symbol,
  detail,
  noTicker = false,
}: {
  symbol: string
  detail: string | undefined
  noTicker?: boolean
}) {
  if (noTicker) return detail === undefined ? null : <span className="block truncate">{detail}</span>
  const ticker = formatTokenDisplaySymbol(symbol)
  if (detail === undefined) return <>{ticker}</>
  return <HoverFlip front={ticker} back={detail} touch={ticker} />
}

/** `TickerPriceFlip` with the live canonical (DefiLlama) unit price. */
export function TokenTickerPriceLabel({
  symbol,
  unitPriceUsd,
  noTicker = false,
}: {
  symbol: string
  unitPriceUsd?: number
  noTicker?: boolean
}) {
  const priceFor = useCanonicalPriceFor()
  const { price: formatPrice } = useCurrency()
  const price = priceFor(symbol) ?? unitPriceUsd
  return (
    <TickerPriceFlip symbol={symbol} detail={price === undefined ? undefined : formatPrice(price)} noTicker={noTicker} />
  )
}
