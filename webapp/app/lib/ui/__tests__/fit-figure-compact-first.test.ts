import { describe, expect, it } from "vitest"
import { fitFigure } from "@/app/lib/ui/stat-value-size"

// One pixel a character: easy to reason about box widths.
const width = (form: string) => form.length

describe("a figure that keeps its column's size", () => {
  it("stays whole where it fits", () => {
    expect(fitFigure("16,330.25", 12, 14, width, true)).toEqual({ text: "16,330.25", scale: 1 })
  })

  it("goes compact at full size, never to a whole number beside compact ones", () => {
    expect(fitFigure("5,242,186.27", 10, 14, width, true)).toEqual({ text: "5.24M", scale: 1 })
    expect(fitFigure("25,000,000", 8, 14, width, true)).toEqual({ text: "25.00M", scale: 1 })
  })

  it("is drawn smaller only when even its compact form is too wide", () => {
    const fitted = fitFigure("$25,000,000.00", 6, 14, width, true)
    expect(fitted.text).toBe("$25.00M")
    expect(fitted.scale).toBeLessThan(1)
  })

  it("leaves the other pages' rule alone: smaller first", () => {
    expect(fitFigure("5,242,186.27", 11, 14, width).scale).toBeLessThan(1)
  })
})
