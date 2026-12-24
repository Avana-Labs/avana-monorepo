"use client"

import { MarketDetailLink } from "@/app/components/market-detail-link"
import type { BorrowPoolRow } from "@/app/lib/data/borrow-domain"
import { cn } from "@/lib/utils"
import { TokenBubble } from "./components/atoms"

type HeroMarketCardProps = {
  title?: string
  subtitle?: string
  hideTitleOnMobile?: boolean
  className?: string
  /** Load the first row's icons eagerly at high priority: the first card's first row is the
   *  mobile LCP element on /borrow. */
  eagerFirstRow?: boolean
  rows: Array<{
    id: string
    href: string
    pool: BorrowPoolRow
    title: string
    value: string
    delta: string
    /** The delta's full name, shown as its tooltip ("Fee APR (24h)"). */
    deltaTitle?: string
    deltaClassName: string
  }>
}

export function HeroMarketCard({
  title,
  subtitle,
  hideTitleOnMobile = false,
  className,
  eagerFirstRow = false,
  rows,
}: HeroMarketCardProps) {
  return (
    <section
      data-carousel-card
      className={cn(
        // 316px on a phone rail: at 296px "34.45% Fee APY" lost its last 18px to "Fee A…" (24 Dec); the next card still peeks.
        "min-w-[19.75rem] max-w-[19.75rem] shrink-0 rounded-radius-md border-0 bg-card p-3.5 shadow-none md:p-4",
        className,
      )}
    >
      {title ? (
        <div className="mb-3">
          <h3
            className={cn(
              "text-[14px] tracking-tight text-foreground md:text-[15px]",
              hideTitleOnMobile ? "hidden md:block" : "",
            )}
          >
            {title}
          </h3>
          {subtitle ? <p className="mt-0.5 text-[11.5px] leading-4 text-muted-foreground">{subtitle}</p> : null}
        </div>
      ) : null}

      <div className="space-y-3.5">
        {rows.map((row, index) => (
          <HeroMarketRowLink key={row.id} row={row} eager={eagerFirstRow && index === 0} />
        ))}
      </div>
    </section>
  )
}

type HeroMarketRow = HeroMarketCardProps["rows"][number]

/** One featured market, linking to its market page. */
function HeroMarketRowLink({ row, eager }: { row: HeroMarketRow; eager: boolean }) {
  // Trending cards do not morph: only the tables below fly into the detail hero.
  return (
    <MarketDetailLink
      href={row.href}
      className="flex h-14 items-center gap-3 rounded-xs px-1 py-1 transition-colors hover:bg-hover"
    >
      <div className="flex shrink-0 items-center">
        <TokenBubble visual={row.pool.visuals[0]} size="table" eager={eager} />
        <TokenBubble visual={row.pool.visuals[1]} size="table" className="-ml-2.5" eager={eager} />
      </div>

      {/* Two lines (C9): the pair, then one muted line "90% Max LTV · 4.40% Fee APR" with the APR in its own color. The row is a
       * fixed 56px (the 48px icons), so every card is the same height and the route skeleton can match it. */}
      <div className="min-w-0 flex-1">
        {/* dir=auto: a Latin pair in an Arabic page cuts at its end ("WETH / US…"), not its start; rtl:text-right keeps the card's alignment. */}
        <div dir="auto" className="truncate text-[15px] font-normal leading-tight tracking-normal text-foreground rtl:text-right dark:text-white">
          {row.title}
        </div>
        {/* rtl:11px: at 1024 (three cards) "79.5% أقصى LTV · 28.53% عائد الرسوم" ran ~10px past the card at 12px (T1, 23 Dec). */}
        <div className="mt-1 flex min-w-0 items-center gap-1 font-data text-[12px] font-medium leading-tight text-muted-foreground rtl:text-[11px]">
          <span className="shrink-0 tabular-nums">{row.value}</span>
          <span aria-hidden="true">·</span>
          <span className={cn("truncate tabular-nums", row.deltaClassName)} title={row.deltaTitle}>
            {row.delta}
          </span>
        </div>
      </div>
    </MarketDetailLink>
  )
}
