import type { ReactNode } from "react"
import { withMutedCents } from "@/app/components/charts/hero-balance-display"

/**
 * The Earn and Borrow market lists' rows (their own look; detail pages and Portfolio keep the shared table format):
 * 62px rows, a 14px name over a 12px muted line, every figure at its column's end, 14px over a 12px muted figure.
 */
export const LIST_ROW = "h-[62px]"

/** The name and its line under it, laid over the shared asset cell's 15/13px. */
export const LIST_NAME = "text-[14px]"
export const LIST_CAPTION = "text-[12px]"

/** A figure column's `<th>` and `<td>`: label and figures at the end. */
export const LIST_FIGURE_CELL = "text-end"

/** A figure: 14px in the foreground colour, on one line. */
export const LIST_FIGURE = "text-[14px] font-normal tracking-normal text-foreground dark:text-white tabular-nums whitespace-nowrap"

/** The figure under it, geometry only, for a line with its own tone (the green premium). */
export const LIST_FIGURE_SUB_UNCOLORED = "mt-0.5 text-[12px] font-normal tracking-normal tabular-nums whitespace-nowrap"

/** The figure under it: 12px muted. */
export const LIST_FIGURE_SUB = `${LIST_FIGURE_SUB_UNCOLORED} text-muted-foreground dark:text-white/50`

/** Nothing held: a muted dash at the figure's size. */
export const LIST_DASH = "text-[14px] tabular-nums text-muted-foreground dark:text-white/50"

/** The utilization ring (`CapacityFilled`) as these rows draw it: a 16px ring, then the 14px figure. */
export const LIST_RING = "align-middle [&>svg]:size-4 [&>span]:text-[14px]"

/** The row's quick action: a small gray button, its label only. */
export const LIST_ACTION_BUTTON =
  "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-radius-control-secondary bg-muted px-2.5 py-1.5 text-[12px] font-normal leading-4 text-foreground transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-white"

/** The ⋯ menu right after the button. */
export const LIST_MORE = "ms-1"

/** The button and its ⋯ menu, at the row's end. */
export const LIST_ACTIONS = "flex items-center justify-end"

/** A full currency figure with its cents muted ("$910.34"); a compact one ("$860.68K") stays as it is. */
export function listCents(text: string): ReactNode {
  return /\d\s*[KMBT]\b/.test(text) ? text : withMutedCents(text)
}
