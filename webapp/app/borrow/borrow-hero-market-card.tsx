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
  eagerFirstRow?: boolean
  rows: Array<{
    id: string
    href: string
    pool: BorrowPoolRow
    title: string
    /** The venue, for a pair listed at more than one. */
    venue?: string
    value: string
    delta: string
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
        // Wide enough for a pair and its venue ("cbBTC / WETH · Uniswap v3") beside the icons, on a phone and in three columns at 1024.
        "w-[max(18.5rem,min(21rem,calc(100vw-2rem)))] shrink-0 rounded-radius-md border-0 bg-card p-3.5 shadow-none md:w-auto md:p-4 lg:max-xl:p-3.5",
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

function HeroMarketRowLink({ row, eager }: { row: HeroMarketRow; eager: boolean }) {
  return (
    <MarketDetailLink
      href={row.href}
      className="flex h-14 items-center gap-2.5 rounded-xs px-1 py-1 transition-colors hover:bg-hover"
    >
      <div className="flex shrink-0 items-center">
        <TokenBubble visual={row.pool.visuals[0]} size="table" eager={eager} />
        <TokenBubble visual={row.pool.visuals[1]} size="table" className="-ms-2.5" eager={eager} />
      </div>

      {/* Two lines: the pair, then one muted line "90% LTV · 4.40% APY" with the APR in its own color. The row is a
       * fixed 56px (the 48px icons), so every card is the same height and the route skeleton can match it. */}
      <div className="min-w-0 flex-1">
        {/* dir=auto: a Latin pair in an Arabic page cuts at its end ("WETH / US…"), not its start; rtl:text-right keeps the card's alignment. */}
        <div dir="auto" className="truncate text-[15px] font-normal leading-tight tracking-normal text-foreground rtl:text-right dark:text-white">
          {row.title}
          {row.venue ? <span className="text-muted-foreground"> · {row.venue}</span> : null}
        </div>
        {/* rtl:11px: at 1024 (three cards) "79.5% أقصى LTV · 28.53% عائد الرسوم" ran ~10px past the card at 12px. */}
        <div className="mt-1 flex min-w-0 items-center gap-1 font-data text-[12px] leading-tight text-muted-foreground rtl:text-[11px]">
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
