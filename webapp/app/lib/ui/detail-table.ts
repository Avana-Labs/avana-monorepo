import { PHONE_INDEX_BODY, TABLE_ROW_HOVER_BG, TABLE_ROW_HOVER_LEFT, TABLE_ROW_HOVER_RIGHT } from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"

/**
 * Every table on a Lend, Borrow, Loop or pool detail page draws in the Activity History table's look
 * (DetailTransactionTable, the reference): 13px text in one-line rows about 40px tall (10px above and below a 20px
 * line), figures in 14px tabular digits, a 20px token icon beside an amount or a name, no line between rows, and the
 * shared header strip (TABLE_HEADER_ROW) and row hover. The list pages keep the larger list-table size (DS1); these
 * tables sit in a detail page's narrower column, beside the Activity History, and match it instead.
 */

/** The table: 13px text, fixed columns. */
export const DETAIL_TABLE_CLASS = "w-full table-fixed border-separate border-spacing-0 text-[13px]"

/** The row: the hover group. No border: the rows are set apart by their padding, as in the Activity History. */
export const DETAIL_ROW_CLASS = "group transition-colors"

/** A body cell: 10px above and below, centred on the row. */
export const DETAIL_CELL_CLASS = "py-2.5 align-middle"

/** The row's hover surface on a middle cell, on its first cell and on its last cell (rounded ends). */
export const DETAIL_HOVER_CLASS = TABLE_ROW_HOVER_BG
export const DETAIL_HOVER_FIRST_CLASS = `${TABLE_ROW_HOVER_LEFT} group-hover:rounded-l-radius-lg`
export const DETAIL_HOVER_LAST_CLASS = `${TABLE_ROW_HOVER_RIGHT} group-hover:rounded-r-radius-lg`

/**
 * The # cell: the shared index cell at the table's 13px, with the row's rounded hover start, phones included (C49:
 * `PHONE_INDEX_BODY`). Merged, so the 13px replaces the shared cell's 15px rather than both reaching the CSS (where
 * the later rule, 15px, won).
 */
export const DETAIL_INDEX_CELL_CLASS = cn(PHONE_INDEX_BODY, DETAIL_HOVER_FIRST_CLASS, "py-2.5 text-[13px]")

/** A row's text (a name, a label): 14px, as the Activity History's amounts and types. */
export const DETAIL_TEXT_CLASS = "whitespace-nowrap text-[14px] font-normal tracking-normal text-foreground"

/** A figure (an amount, a rate, a share): 14px tabular digits on one line. */
export const DETAIL_FIGURE_CLASS = "whitespace-nowrap font-data text-[14px] font-normal tabular-nums tracking-normal text-foreground"

/** A secondary figure (the USD value of an amount): the figure, muted. */
export const DETAIL_FIGURE_MUTED_CLASS =
  "whitespace-nowrap font-data text-[14px] font-normal tabular-nums tracking-normal text-muted-foreground"

/** An address or a ticker beside a name: 13px. */
export const DETAIL_ADDRESS_CLASS = "whitespace-nowrap font-data text-[13px] font-normal tabular-nums text-foreground"

/** A time or a muted note: the Activity History's 13px time. */
export const DETAIL_MUTED_CLASS = "whitespace-nowrap font-data text-[13px] font-medium tabular-nums text-muted-foreground"

/** A ticker or caption beside a name on the same line: 13px muted. */
export const DETAIL_CAPTION_CLASS = "whitespace-nowrap text-[13px] font-normal tracking-normal text-muted-foreground"

/** A token icon beside its amount or name. */
export const DETAIL_ICON_CLASS = "size-5 shrink-0"

/** An icon and its amount or name on one line. */
export const DETAIL_ICON_ROW_CLASS = "flex min-w-0 items-center gap-1.5"
