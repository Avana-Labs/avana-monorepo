/**
 * Which lines of an action's summary show, and whether "Show more" is earned (A14). One rule for every summary:
 *
 * - With no amount entered, only the first key lines show (two at most), flat, with no toggle.
 * - With an amount, the key lines show (the rows not marked `priority: "detail"`: the rate or result and the costs),
 *   topped up to two from the detail rows when there are fewer. The rest collapse under "Show more" only when there
 *   are three or more of them; one or two extra lines show flat instead, since a toggle that opens one line costs as
 *   much room as the line.
 *
 * A review (`ActionReviewStage`) uses `fitVisibility` instead: it folds by the room on screen, not by a count.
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

/**
 * Rows a review folds with its detail rows when it does not fit, though its product lists them with the key rows (Josue,
 * 23 Dec: "Execution cost and all of that below can be squeezed into Show more").
 */
export const FIT_FOLD_IDS: ReadonlySet<string> = new Set(["execution-cost"])
/** What leaves and reaches the wallet and what the action costs: a review never folds these. */
export const FIT_CORE_IDS: ReadonlySet<string> = new Set([
  "wallet-sends",
  "wallet-receives",
  "summary-fee",
  "summary-network-cost",
  "summary-claim-total",
])

type FitLine = { id?: string; priority?: string }
const isDetail = (line: FitLine) => line.priority === "detail" || FIT_FOLD_IDS.has(line.id ?? "")
const isCore = (line: FitLine) => FIT_CORE_IDS.has(line.id ?? "")

/** The rows a review folds, first to last: its detail rows together, then its other key rows from the bottom up. */
function foldSteps<T extends FitLine>(lines: readonly T[]): T[][] {
  const detail = lines.filter(isDetail)
  const key = lines.filter((line) => !isDetail(line) && !isCore(line)).reverse()
  const steps: T[][] = []
  let folded: T[] = [...detail]
  if (folded.length > 0) steps.push(folded)
  for (const line of key) {
    folded = [...folded, line]
    steps.push(folded)
  }
  return steps
}

/**
 * How many fold levels a review has past level 0 (everything flat): one per fold step with its health factor's card,
 * then, when it has one, every step again from flat with the card drawn as a plain row.
 */
export function fitMaxLevel(lines: readonly FitLine[], { healthCard = false }: { healthCard?: boolean } = {}): number {
  const steps = foldSteps(lines).length
  return healthCard ? steps * 2 + 1 : steps
}

/**
 * A review's rows against the room on screen (Josue, 23 Dec: "the title is here, everything stops here; if it doesn't
 * fit, Show more"). Level 0 (it fits) shows every row flat, in order. Each level up folds more under "Show more": first
 * its detail rows (`priority: "detail"`, and `FIT_FOLD_IDS`), then one more key row at a time from the bottom up. What
 * leaves and reaches the wallet and the costs (`FIT_CORE_IDS`) never fold. When even that does not fit (a short laptop
 * screen), the health factor's card becomes a plain row (`healthAsRow`), which takes far less room, and the rows come
 * back flat and fold again one step at a time, so as many show as fit. Shown and folded rows keep their order. The
 * caller measures and raises the level until the review fits (`useFitsScreen`); this only decides.
 */
export function fitVisibility<T extends FitLine>(
  lines: readonly T[],
  { level, healthCard = false }: { level: number; healthCard?: boolean },
): SummaryVisibility<T> & { healthAsRow: boolean } {
  const steps = foldSteps(lines)
  const healthAsRow = healthCard && level > steps.length
  const step = healthAsRow ? level - steps.length - 1 : level
  const folded = step <= 0 ? [] : (steps[Math.min(step, steps.length) - 1] ?? [])
  if (folded.length === 0) return { shown: [...lines], hidden: [], toggle: false, healthAsRow }
  const hiddenSet = new Set<T>(folded)
  return {
    shown: lines.filter((line) => !hiddenSet.has(line)),
    hidden: lines.filter((line) => hiddenSet.has(line)),
    toggle: true,
    healthAsRow,
  }
}
