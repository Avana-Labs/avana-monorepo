/** Standard token icon for tables and list rows. */
export const TOKEN_ICON_TABLE_PX = 48

export type TokenIconTableSize = "table"

/** Paired-loop container width for a 48px collateral icon (table rows). */
export const TOKEN_ICON_TABLE_PAIR_WIDTH_PX = 58

/** Borrow icon is always 66% of the collateral icon in paired-loop layouts. */
const PAIRED_LOOP_BORROW_SIZE_RATIO = 0.66

export function pairedLoopBorrowPx(collateralPx: number) {
  return Math.round(collateralPx * PAIRED_LOOP_BORROW_SIZE_RATIO)
}
