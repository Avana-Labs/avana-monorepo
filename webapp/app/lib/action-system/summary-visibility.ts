/** A review and a receipt use `foldLongList` instead: the first rows the screen has room for, the health factor and the costs always among them. */

export const SUMMARY_MIN_SHOWN = 2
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
  if (hidden.length + extraHidden < SUMMARY_MIN_COLLAPSED) return { shown: ordered, hidden: [], toggle: false }
  return { shown, hidden, toggle: true }
}

export const LONG_LIST_ROWS = 8

function rowsAtStep(count: number, step: number): number {
  if (step === 0) return count <= LONG_LIST_ROWS + 1 ? count : LONG_LIST_ROWS
  return Math.min(count, LONG_LIST_ROWS + 1) - 1 - step
}

export function longListSteps(rows: readonly { id: string }[], keep: readonly string[], pinned = false): number {
  const least = pinned ? 2 : rows.filter((row) => keep.includes(row.id)).length + 1
  return Math.max(0, Math.min(rows.length, LONG_LIST_ROWS + 1) - 1 - least)
}

/** A review's or a receipt's list at a fold step: the kept rows (the health factor and the costs) and the first of the others while there is room, in their own order. */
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
