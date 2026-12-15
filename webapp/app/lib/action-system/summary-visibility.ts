/**
 * Which lines of an action's summary show, and whether "Show more" is earned (A14). One rule for every summary:
 *
 * - With no amount entered, only the first key lines show (two at most), flat, with no toggle.
 * - With an amount, the key lines show (the rows not marked `priority: "detail"`: the rate or result and the costs),
 *   topped up to two from the detail rows when there are fewer. The rest collapse under "Show more" only when there
 *   are three or more of them; one or two extra lines show flat instead, since a toggle that opens one line costs as
 *   much room as the line.
 */

/** Lines shown before an amount is entered. */
export const SUMMARY_IDLE_LINES = 2
/** The fewest lines shown once there is an amount. */
export const SUMMARY_MIN_SHOWN = 2
/** The fewest hidden lines worth a "Show more" toggle: only a truly long list folds (Josue 12-15, #34). */
export const SUMMARY_MIN_COLLAPSED = 8

export type SummaryVisibility<T> = { shown: T[]; hidden: T[]; toggle: boolean }

export function summaryVisibility<T extends { priority?: string }>(
  lines: readonly T[],
  { hasAmount, extraHidden = 0 }: { hasAmount: boolean; extraHidden?: number },
): SummaryVisibility<T> {
  const key = lines.filter((line) => line.priority !== "detail")
  const detail = lines.filter((line) => line.priority === "detail")
  const ordered = [...key, ...detail]
  if (!hasAmount) return { shown: ordered.slice(0, SUMMARY_IDLE_LINES), hidden: [], toggle: false }

  const shownCount = Math.max(key.length, Math.min(SUMMARY_MIN_SHOWN, ordered.length))
  const shown = ordered.slice(0, shownCount)
  const hidden = ordered.slice(shownCount)
  // `extraHidden` counts content beside the rows (a product's own detail block) that would go under the toggle too.
  if (hidden.length + extraHidden < SUMMARY_MIN_COLLAPSED) return { shown: ordered, hidden: [], toggle: false }
  return { shown, hidden, toggle: true }
}
