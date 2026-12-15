import { describe, expect, it } from "vitest"
import { SUMMARY_MIN_COLLAPSED, summaryVisibility } from "@/app/lib/action-system/summary-visibility"

type Line = { id: string; priority?: "detail" }
const key = (id: string): Line => ({ id })
const detail = (id: string): Line => ({ id, priority: "detail" })
const ids = (lines: Line[]) => lines.map((line) => line.id)

// A14: "Show more" only appears when it is earned.
describe("summaryVisibility", () => {
  it("shows only the first key lines, with no toggle, before an amount is entered", () => {
    const result = summaryVisibility([key("apr"), detail("reserve"), detail("a"), detail("b"), detail("c")], {
      hasAmount: false,
    })
    expect(ids(result.shown)).toEqual(["apr", "reserve"])
    expect(result.hidden).toEqual([])
    expect(result.toggle).toBe(false)
  })

  const many = (n: number, prefix = "d") => Array.from({ length: n }, (_, index) => detail(`${prefix}${index}`))

  it("chooses the key lines first, whatever their order in the list", () => {
    const lines = [detail("market"), key("apr"), detail("x"), key("fee"), key("network")]
    expect(ids(summaryVisibility(lines, { hasAmount: false }).shown)).toEqual(["apr", "fee"])
    const withAmount = summaryVisibility([...lines, ...many(6)], { hasAmount: true })
    expect(ids(withAmount.shown)).toEqual(["apr", "fee", "network"])
    expect(ids(withAmount.hidden)).toEqual(["market", "x", ...ids(many(6))])
    expect(withAmount.toggle).toBe(true)
  })

  // #34 (Josue 12-15): no "Show more" unless the list is truly long.
  it.each([1, 3, SUMMARY_MIN_COLLAPSED - 1])("shows %i extra line(s) flat, with no toggle", (extra) => {
    const extras = many(extra)
    const result = summaryVisibility([key("apr"), key("fee"), ...extras], { hasAmount: true })
    expect(ids(result.shown)).toEqual(["apr", "fee", ...ids(extras)])
    expect(result.hidden).toEqual([])
    expect(result.toggle).toBe(false)
  })

  it("collapses a truly long list under a toggle", () => {
    const extras = many(SUMMARY_MIN_COLLAPSED)
    const result = summaryVisibility([key("apr"), key("fee"), ...extras], { hasAmount: true })
    expect(ids(result.shown)).toEqual(["apr", "fee"])
    expect(ids(result.hidden)).toEqual(ids(extras))
    expect(result.toggle).toBe(true)
  })

  it("tops the shown lines up to two from the detail lines when there is one key line", () => {
    const result = summaryVisibility([key("apr"), ...many(SUMMARY_MIN_COLLAPSED + 1)], { hasAmount: true })
    expect(ids(result.shown)).toEqual(["apr", "d0"])
    expect(result.hidden).toHaveLength(SUMMARY_MIN_COLLAPSED)
    expect(result.toggle).toBe(true)
  })

  it("counts content beside the rows toward the toggle", () => {
    const lines = [key("apr"), ...many(SUMMARY_MIN_COLLAPSED)]
    expect(summaryVisibility(lines, { hasAmount: true }).toggle).toBe(false)
    expect(summaryVisibility(lines, { hasAmount: true, extraHidden: 1 }).toggle).toBe(true)
  })
})
