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
        "min-w-[18.5rem] max-w-[18.5rem] shrink-0 rounded-radius-md border-0 bg-card p-3.5 shadow-none md:p-4",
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
      showPendingUnderline
      href={row.href}
      className="flex items-center gap-3 rounded-xs px-1 py-1 transition-colors hover:bg-hover"
    >
      <div className="flex shrink-0 items-center">
        <TokenBubble visual={row.pool.visuals[0]} size="table" eager={eager} />
        <TokenBubble visual={row.pool.visuals[1]} size="table" className="-ml-2.5" eager={eager} />
      </div>

      {/* Metrics sit BELOW the pair name (not in a right-hand column) so long
       * market names like "Fix USDC / GOOGLc" get the full row width and no
       * longer wrap to three lines. */}
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-normal leading-tight tracking-normal text-foreground dark:text-white">
          {row.title}
        </div>
        {/* LTV and the fee APR on their own lines: side by side, "17.33% Fee APR (24h)" ran past the card. */}
        <div className="mt-1 flex flex-col gap-0.5 font-data text-[12px] font-medium leading-tight">
          <span className="inline-block tabular-nums text-foreground">{row.value}</span>
          <span className={cn("truncate tabular-nums", row.deltaClassName)}>{row.delta}</span>
        </div>
      </div>
    </MarketDetailLink>
  )
}
