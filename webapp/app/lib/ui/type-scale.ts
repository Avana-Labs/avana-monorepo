import { BUTTON_CONTROL_SIZE_CLASS } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { TABLE_ACTION_BUTTON, TABLE_CELL_INDEX, TABLE_HEADER_CELL, TABLE_HEADER_ROW } from "./table-row-hover"

/**
 * The type scale Portfolio 2 set (P25, P28), for every page that takes it, so nothing competes with the page's one
 * large figure: that figure under its small muted label, 16px medium section titles, 14px medium tabs, 12px muted stat
 * labels (their figures are `STAT_VALUE_CLASS` and `statValueSizeClass` from stat-value-size), and tables and lists in
 * 13px text over 12px captions, in 48px rows with 32px icons and h-7 13px row buttons.
 */

/** The page's one large figure (Portfolio 2's balance): 26px, 30px from md, regular weight (P29, from P25's 34/40px). */
export const HERO_FIGURE_CLASS = "text-[26px] font-normal tracking-[-0.02em] md:text-[30px]"

/** The small muted label right over the large figure: 14px. */
export const HERO_LABEL_CLASS = "text-[14px] font-normal leading-5 text-muted-foreground"

/** A section's title: 16px medium, under the large figure and over the tabs. */
export const SECTION_TITLE_CLASS = "text-[16px] font-medium text-foreground"

/** A tab's label: 14px medium. The tab strip keeps it muted until it is chosen. */
export const TAB_CLASS = "text-[14px] font-medium md:text-[14px]"

/** A stat's label over its figure: 12px muted. */
export const STAT_LABEL_CLASS = "text-[12px] text-muted-foreground"

/** A table's header strip: the shared strip (table-row-hover) at 40px with 13px labels. */
export const TABLE_HEADER_ROW_CLASS = cn(TABLE_HEADER_ROW, "h-10 text-[13px] [&>th]:h-10 [&>th]:text-[13px]")

/** A header cell of that strip. */
export const TABLE_HEADER_CELL_CLASS = cn(TABLE_HEADER_CELL, "text-[13px]")

/** A table's body row: 48px. */
export const TABLE_ROW_CLASS = "h-12"

/** A cell's padding in a 48px row (table-row-hover's TABLE_CELL_PADDING is the 72px rows' py-3). */
export const TABLE_CELL_PADDING_CLASS = "px-4 py-1.5"

/** The first cell's padding when it holds the row's identity. */
export const TABLE_CELL_PADDING_LEADING_CLASS = "py-1.5 pl-6 pr-3"

/** The last cell's padding. */
export const TABLE_CELL_PADDING_TRAILING_CLASS = "px-4 py-1.5 pr-5"

/** A numbered table's # cell: 13px muted. */
export const TABLE_CELL_INDEX_CLASS = cn(TABLE_CELL_INDEX, "text-[13px]")

/** A row's text: 13px. */
export const TABLE_CELL_CLASS = "text-[13px] font-normal leading-[18px] tracking-normal text-foreground dark:text-white"

/** A row's figure: the row's text, with tabular digits on one line. */
export const TABLE_CELL_NUMERIC_CLASS = `${TABLE_CELL_CLASS} tabular-nums whitespace-nowrap`

/** The caption under a row's text or figure: 12px muted. */
export const TABLE_CAPTION_CLASS =
  "mt-0.5 text-[12px] leading-4 tracking-normal text-muted-foreground dark:text-white/40"

/**
 * A row's button: the shared button's 28px control size (h-7, 13px; B1), with one minimum width so the buttons of a
 * list line up.
 */
export const ROW_BUTTON_CLASS = cn(TABLE_ACTION_BUTTON, BUTTON_CONTROL_SIZE_CLASS, "min-w-[88px]")
