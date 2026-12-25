import { rowsOnFirstScreen } from "@/app/lib/navigation/first-screen"

/** A list row at every width: the tables' 66px row, a phone list's 66px line. */
export const LIST_ROW_PX = 66

/** From the end of one list's rows to the next list's first row: the 32px gap, the heading and the header strip. */
const NEXT_LIST_HEAD_PX = 110

export function learnReservePx(): number {
  if (typeof window === "undefined") return 0
  const width = window.innerWidth
  return width < 640 ? 170 : width < 1024 ? 520 : 330
}

/** The rail's height where it stacks under the main column (below lg). */
export const STACKED_RAIL_RESERVE_PX = 700

export function railIsBelowFirstScreen(): boolean {
  return typeof window !== "undefined" && window.innerWidth < 1024
}

function walletTokensTopPx(): number {
  const width = window.innerWidth
  return width < 640 ? 900 : width < 1024 ? 650 : 600
}

export function walletRowsOnFirstScreen(tokenCount: number, scrolledPx: number): { tokens: number; pools: number } {
  if (typeof window === "undefined") return { tokens: Number.POSITIVE_INFINITY, pools: Number.POSITIVE_INFINITY }
  const tokensTop = walletTokensTopPx() - scrolledPx
  const poolsTop = tokensTop + tokenCount * LIST_ROW_PX + NEXT_LIST_HEAD_PX
  return {
    tokens: rowsOnFirstScreen(LIST_ROW_PX, tokensTop),
    pools: poolsTop >= window.innerHeight ? 0 : rowsOnFirstScreen(LIST_ROW_PX, poolsTop),
  }
}
