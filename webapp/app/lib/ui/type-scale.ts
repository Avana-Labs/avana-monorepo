import { BUTTON_CONTROL_SIZE_CLASS } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  TABLE_ACTION_BUTTON,
  TABLE_BODY_ROW,
  TABLE_CELL_INDEX,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_LEADING,
  TABLE_CELL_PADDING_TRAILING,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
} from "./table-row-hover"

export { STAT_VALUE_CLASS, statValueSizeClass } from "./stat-value-size"

/**
 * The app's one type scale (DS1), taken from the Rewards page, so nothing competes with a page's one large figure: a
 * 22/24px page title, 17/18px regular section titles and tabs (C22: a notch over the 15/16px body text) over a 13px muted
 * count, one hero figure under its
 * 14px muted label, 20px stat figures under 12px muted labels (`STAT_VALUE_CLASS` and `statValueSizeClass`, re-exported
 * here), every table in the Loop table's format (15px text over 13px muted captions in 66px rows, 32px icons, a 34px
 * header strip), lists and cards in 13px text over 12px captions, and h-7 13px row buttons.
 * Primary values are in the foreground colour, secondary and derived values (USD under an amount, captions) muted.
 */

/** A page's title (Rewards' "Rewards"): 22px, 24px from md, medium. */
export const PAGE_TITLE_CLASS = "text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]"

/**
 * Earn's, Borrow's and Loop's title: shown on a phone above the hero's three figures, as Umbrella's and Rewards' titles
 * are (Josue, 23 Dec 2026); from md the hero's own layout names the page, so the title is for screen readers only.
 */
export const PHONE_PAGE_TITLE_CLASS = `${PAGE_TITLE_CLASS} mb-4 md:sr-only`

/**
 * The grey card a figure sits in: Rewards' Redeemable AVA and Total earned cards, and the Earn, Borrow, Loop and
 * Umbrella heroes' three figures on a phone (Josue, 23 Dec 2026). No border, the card fill, 16px inside.
 */
export const STAT_CARD_CLASS = "rounded-radius-md border-0 bg-card px-4 py-4 dark:bg-white/[0.04]"

/** The page's one large figure (Portfolio 2's balance): 26px, 30px from md, regular weight (P29, from P25's 34/40px). */
export const HERO_FIGURE_CLASS = "text-[26px] font-normal tracking-[-0.02em] md:text-[30px]"

/** The small muted label right over the large figure: 14px. */
export const HERO_LABEL_CLASS = "text-[14px] font-normal leading-5 text-muted-foreground"

/**
 * A section's title (About, Protocol parameters, Transactions, Trending, For you, Tokens, Pools): 17px, 18px from md,
 * normal weight, in the foreground colour. C22 (Josue, 7 Dec 2026): one notch over the 15/16px paragraphs under it, so
 * a title reads as a title on every page (detail pages, Portfolio, Umbrella, Rewards), phones and desktop alike.
 */
export const SECTION_TITLE_CLASS = "text-[17px] font-normal text-foreground md:text-[18px]"

/**
 * A Portfolio rail section's title (Hot markets, Activity): the section title itself, For you's (UX22, Josue 5 Dec:
 * no title of their own; V27's gray is gone).
 */
export const RAIL_TITLE_CLASS = SECTION_TITLE_CLASS

/** The count or note under a section's title (Rewards' "3 rewards"): 13px muted, 4px under it. */
export const SECTION_COUNT_CLASS = "mt-1 text-[13px] font-normal text-muted-foreground"

/**
 * A section tab's label (Collateral / Borrowable, Wallet / Earn / Borrow / Loop, Season 1 / Referral): the section
 * title's type, 17px, 18px from md, normal weight (UX4, C22). The tab strip keeps it muted until it is chosen.
 */
export const TAB_CLASS = "text-[17px] font-normal md:text-[18px]"

/** The underline tab strip's list (Rewards' Season 1 / Referral / Leaderboard): 24px gaps, 28px from sm. */
export const TAB_LIST_CLASS = "w-max min-w-full gap-6 px-2 sm:gap-7 sm:px-0"

/**
 * C24 (Josue, 7 Dec 2026): on a phone a page's section tab strip (Portfolio's Wallet / Earn / Borrow / Loop, Rewards')
 * fills its row: equal columns with centred labels, the chosen tab's underline across its whole column. Added to the
 * strip's own classes; from sm up the tabs keep their own widths.
 */
export const TAB_FILL_LIST_CLASS = "max-sm:w-full max-sm:gap-0 max-sm:px-0"

/** Each tab of such a strip: an equal column on a phone. */
export const TAB_FILL_CLASS = "max-sm:flex-1 max-sm:text-center"

/** A stat's label over its figure: 12px muted. */
export const STAT_LABEL_CLASS = "text-[12px] text-muted-foreground"

/** A primary value (an amount, a rate, a name): the foreground colour. */
export const VALUE_PRIMARY_CLASS = "text-foreground"

/** A secondary or derived value (USD under an amount, a caption): muted. */
export const VALUE_SECONDARY_CLASS = "text-muted-foreground"

/*
 * Tables (DS1): every table takes the Loop markets table's rows and the shared strip and cells of table-row-hover: a
 * 34px header strip of 13px muted labels, 66px rows, 15px text over 13px muted captions, 32px icons.
 */

/** A table's header strip: the shared 34px strip with 13px muted labels. */
export const TABLE_HEADER_ROW_CLASS = TABLE_HEADER_ROW

/** A header cell of that strip. */
export const TABLE_HEADER_CELL_CLASS = TABLE_HEADER_CELL

/** A table's body row: 66px. */
export const TABLE_ROW_CLASS = TABLE_BODY_ROW

/** A cell's padding in a 66px row. */
export const TABLE_CELL_PADDING_CLASS = TABLE_CELL_PADDING

/** The first cell's padding when it holds the row's identity. */
export const TABLE_CELL_PADDING_LEADING_CLASS = TABLE_CELL_PADDING_LEADING

/** The last cell's padding. */
export const TABLE_CELL_PADDING_TRAILING_CLASS = TABLE_CELL_PADDING_TRAILING

/** A numbered table's # cell: 15px muted. */
export const TABLE_CELL_INDEX_CLASS = TABLE_CELL_INDEX

/** A row's text: 15px, in the foreground colour. */
export const TABLE_CELL_CLASS = "text-[15px] font-normal tracking-normal text-foreground dark:text-white"

/** A row's figure: the row's text, with tabular digits on one line. */
export const TABLE_CELL_NUMERIC_CLASS = `${TABLE_CELL_CLASS} tabular-nums whitespace-nowrap`

/** The caption under a row's text or figure: 13px muted. */
export const TABLE_CAPTION_CLASS = "mt-0.5 text-[13px] tracking-normal text-muted-foreground dark:text-white/40"

/*
 * Lists and cards that are not tables (quest cards, Umbrella's cooldown and supplied cards, a detail page's compact
 * feed list): 13px text over 12px muted captions.
 */

/** A list's or card's text: 13px. */
export const LIST_TEXT_CLASS = "text-[13px] font-normal leading-[18px] tracking-normal text-foreground dark:text-white"

/** A list's figure: its text, with tabular digits on one line. */
export const LIST_TEXT_NUMERIC_CLASS = `${LIST_TEXT_CLASS} tabular-nums whitespace-nowrap`

/** The caption under a list's text: 12px muted. */
export const LIST_CAPTION_CLASS = "mt-0.5 text-[12px] leading-4 tracking-normal text-muted-foreground dark:text-white/40"

/**
 * A row's button: the shared button's 28px control size (h-7, 13px; B1), with one minimum width so the buttons of a
 * list line up.
 */
// 28px tall, so a touch screen gets a 44px touch area around it (globals.css `tap-area-y`).
export const ROW_BUTTON_CLASS = cn(TABLE_ACTION_BUTTON, BUTTON_CONTROL_SIZE_CLASS, "tap-area-y relative min-w-[88px]")

/** A table's asset icon: 32px (the Loop table's), single or in an overlapped pair. */
export const ASSET_ICON_PX = 32

/** The asset icon's box, for icons that take a class (TokenBubble, a plain image). */
export const ASSET_ICON_CLASS = "size-8"

/** The space between the asset icon and its two lines: 12px. */
export const ASSET_CELL_GAP_CLASS = "gap-3"

/** How far a pair's second icon overlaps the first: 8px. */
export const ASSET_PAIR_OVERLAP_CLASS = "-ml-2"

/** The asset cell's primary line: the name or pair, in the row's 15px foreground text, on one line. */
export const ASSET_CELL_NAME_CLASS = cn("block truncate", TABLE_CELL_CLASS)

/** The asset cell's secondary line: the 13px muted caption, on one line. */
export const ASSET_CELL_CAPTION_CLASS = cn("block truncate", TABLE_CAPTION_CLASS)
