import { rowsOnFirstScreen } from "@/app/lib/navigation/first-screen"

// Where the Portfolio's lists sit on the page, for its first frame: a click draws the rows the window shows, and the
// rest right after that frame (`@/app/lib/navigation/first-screen`). Every figure here is the least a list can start
// at: a row too many costs little, a row too few would leave a gap for a frame.

/** A list row at every width: the tables' 66px row, a phone list's 66px line. */
export const LIST_ROW_PX = 66

/** From the end of one list's rows to the next list's first row: the 32px gap, the heading and the header strip. */
const NEXT_LIST_HEAD_PX = 110

/** The Learn section's height: a phone's one swipe row, two columns from sm, three from lg. */
export function learnReservePx(): number {
  if (typeof window === "undefined") return 0
  const width = window.innerWidth
  return width < 640 ? 170 : width < 1024 ? 520 : 330
}

/** The rail's height where it stacks under the main column (below lg). */
export const STACKED_RAIL_RESERVE_PX = 700

/** Below lg the rail stacks under the tabs, far below the first screen; from lg it sits beside the hero. */
export function railIsBelowFirstScreen(): boolean {
  return typeof window !== "undefined" && window.innerWidth < 1024
}

/**
 * The Wallet tab's first token row, down the page: under a phone's stacked hero (965px), a tablet's (708px) and the
 * desktop's (659px), each with room to spare.
 */
function walletTokensTopPx(): number {
  const width = window.innerWidth
  return width < 640 ? 900 : width < 1024 ? 650 : 600
}

/**
 * How many of the Wallet tab's token rows and pool rows the window shows. `scrolledPx` is how far the page is scrolled
 * when the tab is drawn on a page already open (a tab switch); a page being opened starts at its top.
 */
export function walletRowsOnFirstScreen(tokenCount: number, scrolledPx: number): { tokens: number; pools: number } {
  if (typeof window === "undefined") return { tokens: Number.POSITIVE_INFINITY, pools: Number.POSITIVE_INFINITY }
  const tokensTop = walletTokensTopPx() - scrolledPx
  const poolsTop = tokensTop + tokenCount * LIST_ROW_PX + NEXT_LIST_HEAD_PX
  return {
    tokens: rowsOnFirstScreen(LIST_ROW_PX, tokensTop),
    pools: poolsTop >= window.innerHeight ? 0 : rowsOnFirstScreen(LIST_ROW_PX, poolsTop),
  }
}
