import { BUTTON_CONTROL_SIZE_CLASS } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  TABLE_ACTION_BUTTON,
  TABLE_BODY_ROW,
  TABLE_CELL_INDEX,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_TRAILING,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
} from "./table-row-hover"

export { STAT_VALUE_CLASS } from "./stat-value-size"

/**
 * The app's one type scale, taken from the Rewards page, so nothing competes with a page's one large figure: a
 * 22/24px page title, 17/18px regular section titles and tabs (a notch over the 15/16px body text) over a 13px muted
 * count, one hero figure under its
 * 14px muted label, 20px stat figures under 12px muted labels (`STAT_VALUE_CLASS`, re-exported
 * here), every table in the Loop table's format (15px text over 13px muted captions in 66px rows, 32px icons, a 34px
 * header strip), lists and cards in 13px text over 12px captions, and h-7 13px row buttons.
 * Primary values are in the foreground colour, secondary and derived values (USD under an amount, captions) muted.
 */

export const PAGE_TITLE_CLASS = "text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]"

export const PHONE_PAGE_TITLE_CLASS = `${PAGE_TITLE_CLASS} mb-4 md:sr-only`

export const STAT_CARD_CLASS = "rounded-radius-md border-0 bg-card px-4 py-4 dark:bg-white/[0.04]"

export const HERO_FIGURE_CLASS = "text-[26px] font-normal tracking-[-0.02em] md:text-[30px]"

export const HERO_LABEL_CLASS = "text-[14px] font-normal leading-5 text-muted-foreground"

/** A section's title (About, Protocol parameters, Transactions, Trending, For you, Tokens, Pools): 17px, 18px from md, normal weight, in the foreground colour. */
export const SECTION_TITLE_CLASS = "text-[17px] font-normal text-foreground md:text-[18px]"

/** Portfolio's section titles (Tokens, Pools, its venues, For you, Recent activity): 17px at every size, one step under other pages'. */
export const PORTFOLIO_SECTION_TITLE_CLASS = "text-[17px] font-normal text-foreground"

export const RAIL_TITLE_CLASS = PORTFOLIO_SECTION_TITLE_CLASS

export const SECTION_COUNT_CLASS = "mt-1 text-[13px] font-normal text-muted-foreground"

export const TAB_CLASS = "text-[17px] font-normal md:text-[18px]"

/** Portfolio's tabs, and the globe panel's that match them: 17px at every size, as its section titles. */
export const PORTFOLIO_TAB_CLASS = "text-[17px] font-normal"

export const TAB_LIST_CLASS = "w-max min-w-full gap-6 px-2 sm:gap-7 sm:px-0"

export const TAB_FILL_LIST_CLASS = "max-sm:w-full max-sm:gap-0 max-sm:px-0"

export const TAB_FILL_CLASS = "max-sm:flex-1 max-sm:text-center"

export const STAT_LABEL_CLASS = "text-[12px] text-muted-foreground"

/** A primary value (an amount, a rate, a name): the foreground colour. */
export const VALUE_PRIMARY_CLASS = "text-foreground"

export const VALUE_SECONDARY_CLASS = "text-muted-foreground"

export const TABLE_HEADER_ROW_CLASS = TABLE_HEADER_ROW

export const TABLE_HEADER_CELL_CLASS = TABLE_HEADER_CELL

export const TABLE_ROW_CLASS = TABLE_BODY_ROW

export const TABLE_CELL_PADDING_CLASS = TABLE_CELL_PADDING

export const TABLE_CELL_PADDING_TRAILING_CLASS = TABLE_CELL_PADDING_TRAILING

export const TABLE_CELL_INDEX_CLASS = TABLE_CELL_INDEX

/** A row's text: 15px, in the foreground colour. */
export const TABLE_CELL_CLASS = "text-[15px] font-normal tracking-normal text-foreground dark:text-white"

export const TABLE_CELL_NUMERIC_CLASS = `${TABLE_CELL_CLASS} tabular-nums whitespace-nowrap`

export const TABLE_CAPTION_CLASS = "mt-0.5 text-[13px] tracking-normal text-muted-foreground dark:text-white/50"

/* Lists and cards that are not tables (quest cards, Umbrella's cooldown and supplied cards, a detail page's compact feed list): 13px text over 12px muted captions. */

export const LIST_TEXT_CLASS = "text-[13px] font-normal leading-[18px] tracking-normal text-foreground dark:text-white"

export const LIST_TEXT_NUMERIC_CLASS = `${LIST_TEXT_CLASS} tabular-nums whitespace-nowrap`

export const LIST_CAPTION_CLASS = "mt-0.5 text-[12px] leading-4 tracking-normal text-muted-foreground dark:text-white/50"

/** A row's button: the shared button's 28px control size (h-7, 13px), with one minimum width so the buttons of a list line up. */
// 28px tall, so a touch screen gets a 44px touch area around it (globals.css `tap-area-y`).
export const ROW_BUTTON_CLASS = cn(TABLE_ACTION_BUTTON, BUTTON_CONTROL_SIZE_CLASS, "tap-area-y relative min-w-[88px] max-w-full")

/** A table's asset icon: 32px (the Loop table's), single or in an overlapped pair. */
export const ASSET_ICON_PX = 32

export const ASSET_ICON_CLASS = "size-8"

export const ASSET_CELL_GAP_CLASS = "gap-3"

export const ASSET_PAIR_OVERLAP_CLASS = "-ms-2"

/** The asset cell's primary line: the name or pair, in the row's 15px foreground text, on one line. */
export const ASSET_CELL_NAME_CLASS = cn("block truncate", TABLE_CELL_CLASS)

export const ASSET_CELL_CAPTION_CLASS = cn("block truncate", TABLE_CAPTION_CLASS)
