/**
 * Which lines of a form's details show, and whether "Show more" is earned (A14): the key lines (the rows not marked
 * `priority: "detail"`), topped up to two from the detail rows when there are fewer. The rest collapse under "Show
 * more" only when the list is truly long; a few extra lines show flat, since a toggle costs as much room as a line.
 *
 * A review and a receipt use `foldLongList` instead: the first rows the screen has room for, the health factor and the
 * costs always among them.
 */

/** The fewest lines shown. */
export const SUMMARY_MIN_SHOWN = 2
/** The fewest hidden lines worth a "Show more" toggle: only a truly long list folds (Josue 12-15, #34). */
export const SUMMARY_MIN_COLLAPSED = 8

export type SummaryVisibility<T> = { shown: T[]; hidden: T[]; toggle: boolean }

export function summaryVisibility<T extends { priority?: string }>(
  lines: readonly T[],
  { extraHidden = 0 }: { extraHidden?: number } = {},
): SummaryVisibility<T> {
  const key = lines.filter((line) => line.priority !== "detail")
  const detail = lines.filter((line) => line.priority === "detail")
  const ordered = [...key, ...detail]

  const shownCount = Math.max(key.length, Math.min(SUMMARY_MIN_SHOWN, ordered.length))
  const shown = ordered.slice(0, shownCount)
  const hidden = ordered.slice(shownCount)
  // `extraHidden` counts content beside the rows (a product's own detail block) that would go under the toggle too.
  if (hidden.length + extraHidden < SUMMARY_MIN_COLLAPSED) return { shown: ordered, hidden: [], toggle: false }
  return { shown, hidden, toggle: true }
}

/** The most rows a review or a receipt shows before "Show more", with room for them all. */
export const LONG_LIST_ROWS = 8

/** Rows shown at a fold step: 0 is the full list up to one over the cap; each step after it takes one more row away. */
function rowsAtStep(count: number, step: number): number {
  if (step === 0) return count <= LONG_LIST_ROWS + 1 ? count : LONG_LIST_ROWS
  // The toggle takes a row's place, so the first step drops two.
  return Math.min(count, LONG_LIST_ROWS + 1) - 1 - step
}

/** The fold steps a list has before only its kept rows (and one more) are left; over `pinned` buttons, before two are. */
export function longListSteps(rows: readonly { id: string }[], keep: readonly string[], pinned = false): number {
  const least = pinned ? 2 : rows.filter((row) => keep.includes(row.id)).length + 1
  return Math.max(0, Math.min(rows.length, LONG_LIST_ROWS + 1) - 1 - least)
}

/**
 * A review's or a receipt's list at a fold step: the kept rows (the health factor and the costs) and the first of the
 * others while there is room, in their own order. With less room than the kept rows need, the last named in `keep` go first.
 */
export function foldLongList<T extends { id: string }>(
  rows: readonly T[],
  keep: readonly string[],
  step = 0,
): { shown: T[]; folded: boolean } {
  const count = rowsAtStep(rows.length, step)
  if (count >= rows.length) return { shown: [...rows], folded: false }
  const kept = keep.filter((id) => rows.some((row) => row.id === id)).slice(0, count - 1)
  let room = count - kept.length
  return { shown: rows.filter((row) => kept.includes(row.id) || (!keep.includes(row.id) && room-- > 0)), folded: true }
}
