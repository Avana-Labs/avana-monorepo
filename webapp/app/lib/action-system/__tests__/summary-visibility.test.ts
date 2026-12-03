import { describe, expect, it } from "vitest"
import { summaryVisibility } from "@/app/lib/action-system/summary-visibility"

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

  it("chooses the key lines first, whatever their order in the list", () => {
    const lines = [detail("market"), key("apr"), detail("x"), key("fee"), key("network")]
    expect(ids(summaryVisibility(lines, { hasAmount: false }).shown)).toEqual(["apr", "fee"])
    const withAmount = summaryVisibility([...lines, detail("y"), detail("z")], { hasAmount: true })
    expect(ids(withAmount.shown)).toEqual(["apr", "fee", "network"])
    expect(ids(withAmount.hidden)).toEqual(["market", "x", "y", "z"])
    expect(withAmount.toggle).toBe(true)
  })

  it.each([1, 2])("shows %i extra line(s) flat, with no toggle", (extra) => {
    const extras = Array.from({ length: extra }, (_, index) => detail(`d${index}`))
    const result = summaryVisibility([key("apr"), key("fee"), ...extras], { hasAmount: true })
    expect(ids(result.shown)).toEqual(["apr", "fee", ...extras.map((line) => line.id)])
    expect(result.hidden).toEqual([])
    expect(result.toggle).toBe(false)
  })

  it("collapses three or more extra lines under a toggle", () => {
    const result = summaryVisibility([key("apr"), key("fee"), detail("a"), detail("b"), detail("c")], {
      hasAmount: true,
    })
    expect(ids(result.shown)).toEqual(["apr", "fee"])
    expect(ids(result.hidden)).toEqual(["a", "b", "c"])
    expect(result.toggle).toBe(true)
  })

  it("tops the shown lines up to two from the detail lines when there is one key line", () => {
    const result = summaryVisibility([key("apr"), detail("a"), detail("b"), detail("c"), detail("d")], {
      hasAmount: true,
    })
    expect(ids(result.shown)).toEqual(["apr", "a"])
    expect(ids(result.hidden)).toEqual(["b", "c", "d"])
    expect(result.toggle).toBe(true)
  })

  it("counts content beside the rows toward the toggle", () => {
    const lines = [key("apr"), detail("a"), detail("b"), detail("c")]
    expect(summaryVisibility(lines, { hasAmount: true }).toggle).toBe(false)
    expect(summaryVisibility(lines, { hasAmount: true, extraHidden: 1 }).toggle).toBe(true)
  })
})
