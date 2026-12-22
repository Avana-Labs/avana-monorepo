"use client"

import { cn } from "@/lib/utils"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"

const FACE =
  "block min-w-0 [grid-area:1/1] transition-[transform,opacity] duration-300 ease-out [backface-visibility:hidden] motion-reduce:transition-none"
/** A face's line: cut with an ellipsis, or with `wrap` kept whole on its one line (DS1, and never a third line). */
const LINE = { cut: "truncate", wrap: "truncate" } as const

/**
 * Secondary line in a table row. Touch / phone: `touch` (defaults to `back`). Desktop
 * (hover-capable, md+): `front` flips over to `back` while the row is hovered or focused — the row
 * must carry Tailwind's `group` class. Both faces share one grid cell, so the line is as wide as
 * the longer face.
 */
export function HoverFlip({
  front,
  back,
  touch = back,
  wrap = false,
}: {
  front: string
  back: string
  touch?: string
  /** Keep a long line whole instead of cutting it (DS1: a pool's venue and fee tier are never cut), on one line. */
  wrap?: boolean
}) {
  const line = LINE[wrap ? "wrap" : "cut"]
  return (
    <>
      <span className={cn("block [@media(hover:hover)_and_(min-width:768px)]:hidden", line)}>{touch}</span>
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
          {back}
        </span>
      </span>
    </>
  )
}

/** Token line: the ticker, flipping to `detail` (a unit price, "$18.5M Supply"); ticker alone without one. */
export function TickerPriceFlip({ symbol, detail }: { symbol: string; detail: string | undefined }) {
  const ticker = formatTokenDisplaySymbol(symbol)
  if (detail === undefined) return <>{ticker}</>
  return <HoverFlip front={ticker} back={detail} />
}

/** `TickerPriceFlip` with the live canonical (DefiLlama) unit price. */
export function TokenTickerPriceLabel({ symbol, unitPriceUsd }: { symbol: string; unitPriceUsd?: number }) {
  const priceFor = useCanonicalPriceFor()
  const { price: formatPrice } = useCurrency()
  const price = priceFor(symbol) ?? unitPriceUsd
  return <TickerPriceFlip symbol={symbol} detail={price === undefined ? undefined : formatPrice(price)} />
}
