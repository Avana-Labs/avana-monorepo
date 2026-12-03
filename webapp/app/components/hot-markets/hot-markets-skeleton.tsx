import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/**
 * Hot markets' fixed sizes, shared by the card and its loading skeletons so neither moves the page: a 48px header and
 * 64px rows. On a list page the rows sit in 1, 2 or 3 columns (phone, sm, lg) with 1px lines between them.
 */
export const HOT_MARKETS_HEADER_CLASS = "flex h-12 items-center border-b border-border px-5"
export const HOT_MARKETS_ROW_CLASS = "flex h-16 items-center gap-3 px-5"
export const hotMarketsListClass = (layout: "rail" | "grid") =>
  layout === "grid" ? "grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-3" : "divide-y divide-border"
export const hotMarketsCellClass = (layout: "rail" | "grid") => (layout === "grid" ? "bg-background" : undefined)

/** One row's placeholder: name over subtitle, the trend, the APY. */
export function HotMarketsRowSkeleton() {
  return (
    <div className={HOT_MARKETS_ROW_CLASS}>
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-3.5 w-28 rounded-xs" />
        <Skeleton className="h-3 w-20 rounded-xs" />
      </div>
      <Skeleton className="h-[22px] w-16 rounded-xs" />
      <Skeleton className="h-3.5 w-12 rounded-xs" />
    </div>
  )
}

/**
 * The whole card as a placeholder, at the card's exact height, for a page's loading skeleton
 * (`<HotMarketsSkeleton layout="grid" className="mt-7" />` where the list page renders the card).
 */
export function HotMarketsSkeleton({
  layout = "grid",
  rows = 6,
  className,
}: {
  layout?: "rail" | "grid"
  rows?: number
  className?: string
}) {
  return (
    <div className={cn("border border-border bg-background", className)} aria-hidden data-testid="hot-markets-skeleton">
      <div className={HOT_MARKETS_HEADER_CLASS}>
        <Skeleton className="h-4 w-36 rounded-xs" />
      </div>
      <div className={hotMarketsListClass(layout)}>
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className={hotMarketsCellClass(layout)}>
            <HotMarketsRowSkeleton />
          </div>
        ))}
      </div>
    </div>
  )
}
