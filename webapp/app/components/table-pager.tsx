"use client"

import * as React from "react"
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

const TABLE_PAGE_SIZE = 10

/**
 * Client-side pagination for a fixed list. The page clamps itself when the list
 * shrinks (e.g. a live feed drops rows) so it never points past the end.
 */
export function useTablePagination<T>(items: T[], pageSize: number = TABLE_PAGE_SIZE) {
  const [page, setPage] = React.useState(0)
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize))
  const safePage = Math.min(page, pageCount - 1)
  React.useEffect(() => {
    if (page > pageCount - 1) setPage(pageCount - 1)
  }, [page, pageCount])
  const start = safePage * pageSize
  const pageItems = React.useMemo(() => items.slice(start, start + pageSize), [items, start, pageSize])
  // pageStart: the 0-based list position of the page's first item (for a `#` column).
  return { page: safePage, pageCount, pageItems, pageStart: start, setPage }
}

const BUTTON_CLASS =
  "inline-flex size-9 items-center justify-center rounded-radius-md border border-border bg-muted text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-40"

/** The numbered form's small square buttons (pages and arrows); the current page is filled. */
const NUMBERED_BUTTON_CLASS =
  "inline-flex h-[26px] min-w-[26px] items-center justify-center rounded-md px-1 font-data text-[12px] tabular-nums text-muted-foreground transition-colors hover:bg-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-40"

/** How many page numbers the numbered form shows before it folds the middle into "…". */
const NUMBERED_MAX_BUTTONS = 7

/**
 * The page numbers the numbered form shows (0-based): every page up to seven, else the first, the last and the
 * current page's neighbours, with "gap" where pages are folded away ("1 … 4 5 6 … 20").
 */
export function numberedPagerItems(page: number, pageCount: number): Array<number | "gap"> {
  if (pageCount <= NUMBERED_MAX_BUTTONS) return Array.from({ length: pageCount }, (_, index) => index)
  const near = new Set([0, pageCount - 1, page - 1, page, page + 1].filter((index) => index >= 0 && index < pageCount))
  // Keep five numbers at either end, so the row does not change width as the reader steps through it.
  if (page <= 2) for (let index = 0; index < 5; index++) near.add(index)
  if (page >= pageCount - 3) for (let index = pageCount - 5; index < pageCount; index++) near.add(index)
  const sorted = [...near].sort((a, b) => a - b)
  return sorted.flatMap((index, position) =>
    position > 0 && index - sorted[position - 1]! > 1 ? (["gap", index] as const) : [index],
  )
}

/**
 * Prev / current-page / next control. Renders nothing for a single page.
 * `label` is the already-translated accessible name for the <nav>, kept distinct
 * per table so screen-reader users can tell two pagers on one page apart.
 *
 * `variant="numbered"` is the approved mockup's (v4) footer: the shown range on the left (`rangeLabel`, already
 * translated: "1–6 of 24") and numbered pages between ‹ and › on the right. It shows the range even for one page.
 */
export function TablePager({
  page,
  pageCount,
  onPageChange,
  label,
  className,
  variant = "default",
  rangeLabel,
}: {
  page: number
  pageCount: number
  onPageChange: (page: number) => void
  label: string
  className?: string
  variant?: "default" | "numbered"
  rangeLabel?: string
}) {
  const { t } = useTranslation()
  if (variant === "numbered") {
    return (
      <nav className={cn("flex items-center justify-between gap-3", className)} aria-label={label}>
        <span className="font-data text-[12px] tabular-nums text-muted-foreground" data-testid="table-pager-range">
          {rangeLabel}
        </span>
        {pageCount > 1 ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={t("Previous page")}
              disabled={page === 0}
              onClick={() => onPageChange(Math.max(0, page - 1))}
              className={NUMBERED_BUTTON_CLASS}
            >
              <ChevronLeft aria-hidden className="size-3.5" />
            </button>
            {numberedPagerItems(page, pageCount).map((item, index) =>
              item === "gap" ? (
                <span key={`gap-${index}`} aria-hidden className="px-0.5 text-[12px] text-muted-foreground">
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  aria-current={item === page ? "page" : undefined}
                  onClick={() => onPageChange(item)}
                  className={cn(NUMBERED_BUTTON_CLASS, item === page && "bg-muted text-foreground")}
                >
                  {item + 1}
                </button>
              ),
            )}
            <button
              type="button"
              aria-label={t("Next page")}
              disabled={page >= pageCount - 1}
              onClick={() => onPageChange(Math.min(pageCount - 1, page + 1))}
              className={NUMBERED_BUTTON_CLASS}
            >
              <ChevronRight aria-hidden className="size-3.5" />
            </button>
          </div>
        ) : null}
      </nav>
    )
  }
  if (pageCount <= 1) return null
  return (
    <nav className={cn("mt-4 flex items-center justify-center gap-2", className)} aria-label={label}>
      <button
        type="button"
        aria-label={t("Previous page")}
        disabled={page === 0}
        onClick={() => onPageChange(Math.max(0, page - 1))}
        className={BUTTON_CLASS}
      >
        <ArrowLeft className="h-4 w-4" />
      </button>
      <span
        aria-current="page"
        className="inline-flex h-9 min-w-9 items-center justify-center rounded-radius-md bg-table-header px-3 font-data text-[13px] font-medium tabular-nums text-foreground"
      >
        {page + 1}
      </span>
      <button
        type="button"
        aria-label={t("Next page")}
        disabled={page >= pageCount - 1}
        onClick={() => onPageChange(Math.min(pageCount - 1, page + 1))}
        className={BUTTON_CLASS}
      >
        <ArrowRight className="h-4 w-4" />
      </button>
    </nav>
  )
}
