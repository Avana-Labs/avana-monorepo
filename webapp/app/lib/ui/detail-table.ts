import {
  PHONE_INDEX_BODY,
  TABLE_PIN_BODY,
  TABLE_PIN_HEADER,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_LEFT,
  TABLE_ROW_HOVER_RIGHT,
  TABLE_SLIDE_BOX,
} from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"

/** Every table on a Lend, Borrow, Loop or pool detail page draws in the Activity History table's look (DetailTransactionTable, the reference): 13px text in one-line rows about 40px tall (10px above and below a 20px line), figures in 14px tabular digits, a 20px token icon beside an amount or a name, no line between rows, and the shared header strip (TABLE_HEADER_ROW) and row hover. */

export const DETAIL_TABLE_CLASS = "w-full table-fixed border-separate border-spacing-0 text-[13px]"

export const DETAIL_ROW_CLASS = "group transition-colors"

/**
 * Below lg a detail table keeps the columns its lg row shows and slides inside its box (`DETAIL_SLIDE_BOX` on the
 * table's wrapper, a `max-lg:min-w-[...]` on the table), its name column locked at the starting edge with a thin line
 * after it (`DETAIL_PIN_HEADER` / `DETAIL_PIN_BODY`); the page never scrolls sideways.
 */
export const DETAIL_SLIDE_BOX = TABLE_SLIDE_BOX
export const DETAIL_PIN_HEADER = TABLE_PIN_HEADER
export const DETAIL_PIN_BODY = TABLE_PIN_BODY

export const DETAIL_CELL_CLASS = "py-2.5 align-middle"

/** The row's hover surface on a middle cell, on its first cell and on its last cell (rounded ends). */
export const DETAIL_HOVER_CLASS = TABLE_ROW_HOVER_BG
export const DETAIL_HOVER_FIRST_CLASS = `${TABLE_ROW_HOVER_LEFT} group-hover:rounded-s-radius-lg`
export const DETAIL_HOVER_LAST_CLASS = `${TABLE_ROW_HOVER_RIGHT} group-hover:rounded-e-radius-lg`

/** The # cell: the shared index cell at the table's 13px, with the row's rounded hover start, phones included ( `PHONE_INDEX_BODY`). */
export const DETAIL_INDEX_CELL_CLASS = cn(PHONE_INDEX_BODY, DETAIL_HOVER_FIRST_CLASS, "py-2.5 text-[13px]")

export const DETAIL_TEXT_CLASS = "whitespace-nowrap text-[14px] font-normal tracking-normal text-foreground"

export const DETAIL_FIGURE_CLASS = "whitespace-nowrap font-data text-[14px] font-normal tabular-nums tracking-normal text-foreground"

export const DETAIL_FIGURE_MUTED_CLASS =
  "whitespace-nowrap font-data text-[14px] font-normal tabular-nums tracking-normal text-muted-foreground"

export const DETAIL_ADDRESS_CLASS = "whitespace-nowrap font-data text-[13px] font-normal tabular-nums text-foreground"

export const DETAIL_MUTED_CLASS = "whitespace-nowrap font-data text-[13px] font-medium tabular-nums text-muted-foreground"

export const DETAIL_CAPTION_CLASS = "whitespace-nowrap text-[13px] font-normal tracking-normal text-muted-foreground"

export const DETAIL_ICON_CLASS = "size-5 shrink-0"

export const DETAIL_ICON_ROW_CLASS = "flex min-w-0 items-center gap-1.5"
