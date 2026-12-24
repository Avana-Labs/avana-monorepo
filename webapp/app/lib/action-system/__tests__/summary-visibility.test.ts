import { describe, expect, it } from "vitest"
import { LONG_LIST_ROWS, SUMMARY_MIN_COLLAPSED, foldLongList, longListSteps, summaryVisibility } from "@/app/lib/action-system/summary-visibility"

type Line = { id: string; priority?: "detail" }
const key = (id: string): Line => ({ id })
const detail = (id: string): Line => ({ id, priority: "detail" })
const ids = (lines: Line[]) => lines.map((line) => line.id)

// A14: "Show more" only appears when it is earned.
describe("summaryVisibility", () => {
  const many = (n: number, prefix = "d") => Array.from({ length: n }, (_, index) => detail(`${prefix}${index}`))

  it("chooses the key lines first, whatever their order in the list", () => {
    const lines = [detail("market"), key("apr"), detail("x"), key("fee"), key("network")]
    const withAmount = summaryVisibility([...lines, ...many(6)])
    expect(ids(withAmount.shown)).toEqual(["apr", "fee", "network"])
    expect(ids(withAmount.hidden)).toEqual(["market", "x", ...ids(many(6))])
    expect(withAmount.toggle).toBe(true)
  })

  // #34 (Josue 12-15): no "Show more" unless the list is truly long.
  it.each([1, 3, SUMMARY_MIN_COLLAPSED - 1])("shows %i extra line(s) flat, with no toggle", (extra) => {
    const extras = many(extra)
    const result = summaryVisibility([key("apr"), key("fee"), ...extras])
    expect(ids(result.shown)).toEqual(["apr", "fee", ...ids(extras)])
    expect(result.hidden).toEqual([])
    expect(result.toggle).toBe(false)
  })

  it("collapses a truly long list under a toggle", () => {
    const extras = many(SUMMARY_MIN_COLLAPSED)
    const result = summaryVisibility([key("apr"), key("fee"), ...extras])
    expect(ids(result.shown)).toEqual(["apr", "fee"])
    expect(ids(result.hidden)).toEqual(ids(extras))
    expect(result.toggle).toBe(true)
  })

  it("tops the shown lines up to two from the detail lines when there is one key line", () => {
    const result = summaryVisibility([key("apr"), ...many(SUMMARY_MIN_COLLAPSED + 1)])
    expect(ids(result.shown)).toEqual(["apr", "d0"])
    expect(result.hidden).toHaveLength(SUMMARY_MIN_COLLAPSED)
    expect(result.toggle).toBe(true)
  })

  it("counts content beside the rows toward the toggle", () => {
    const lines = [key("apr"), ...many(SUMMARY_MIN_COLLAPSED)]
    expect(summaryVisibility(lines).toggle).toBe(false)
    expect(summaryVisibility(lines, { extraHidden: 1 }).toggle).toBe(true)
  })
})

describe("foldLongList: a review's or a receipt's list", () => {
  const rows = ["debt", "apy", "equity", "hf", "leverage", "ltv", "market", "sold", "bought", "rate", "fee", "network"].map((id) => ({ id }))
  const keep = ["hf", "fee", "network"]
  const shown = (step?: number) => foldLongList(rows, keep, step).shown.map((row) => row.id)

  it("shows a short list whole, one row over the cap included, since the toggle takes a row's place", () => {
    expect(foldLongList(rows.slice(0, LONG_LIST_ROWS + 1), keep)).toEqual({ shown: rows.slice(0, LONG_LIST_ROWS + 1), folded: false })
  })

  it("shows the first rows of a long list with the health factor and the costs, in their own order", () => {
    expect(shown()).toEqual(["debt", "apy", "equity", "hf", "leverage", "ltv", "fee", "network"])
    expect(foldLongList(rows, keep).folded).toBe(true)
  })

  it("takes one row away at each step, never a kept one", () => {
    expect(shown(1)).toEqual(["debt", "apy", "equity", "hf", "leverage", "fee", "network"].slice(0, 7))
    const last = longListSteps(rows, keep)
    expect(shown(last)).toEqual(["debt", "hf", "fee", "network"])
  })

  it("over buttons pinned to the screen folds on to two rows, the costs going before the health factor", () => {
    const last = longListSteps(rows, keep, true)
    expect(shown(last - 1)).toEqual(["debt", "hf", "fee"])
    expect(shown(last)).toEqual(["debt", "hf"])
  })
})
