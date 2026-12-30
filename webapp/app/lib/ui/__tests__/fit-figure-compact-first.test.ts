import { describe, expect, it } from "vitest"
import { setActiveLocale } from "@/app/lib/currency/active-rate"
import { fitFigure } from "@/app/lib/ui/stat-value-size"

// One pixel a character: easy to reason about box widths.
const width = (form: string) => form.length

describe("a figure keeps its size on every page", () => {
  it("stays whole where it fits", () => {
    expect(fitFigure("16,330.25", 12, 14, width)).toEqual({ text: "16,330.25", scale: 1 })
  })

  it("goes compact at full size, never to a whole number beside compact ones", () => {
    expect(fitFigure("5,242,186.27", 10, 14, width)).toEqual({ text: "5.24M", scale: 1 })
    expect(fitFigure("25,000,000", 8, 14, width)).toEqual({ text: "25.00M", scale: 1 })
  })

  it("is drawn smaller only when even its compact form is too wide", () => {
    const fitted = fitFigure("$25,000,000.00", 3, 14, width)
    expect(fitted.text).toBe("$25M")
    expect(fitted.scale).toBeLessThan(1)
  })

  it("never draws a whole figure smaller when its compact form fits", () => {
    expect(fitFigure("5,242,186.27", 11, 14, width)).toEqual({ text: "5.24M", scale: 1 })
  })

  it("drops a compact figure's decimals before it is drawn smaller", () => {
    expect(fitFigure("54,590,000.00 USDT", 10, 14, width)).toEqual({ text: "54.6M USDT", scale: 1 })
    expect(fitFigure("54,590,000.00 USDT", 8, 14, width)).toEqual({ text: "55M USDT", scale: 1 })
  })

  it("keeps a change line's percent and goes compact on its amount", () => {
    expect(fitFigure("▲ +$155,122.72 · 2.04%", 19, 14, width)).toEqual({ text: "▲ +$155.12K · 2.04%", scale: 1 })
  })

  it("never shows a token's whole amount without decimals in place of compact", () => {
    expect(fitFigure("54,590,000.00 USDT", 16, 14, width).text).toBe("54.59M USDT")
  })

  it("writes a compact figure with the page language's decimal mark", () => {
    setActiveLocale("DE")
    try {
      expect(fitFigure("$10.025,80", 8, 14, width)).toEqual({ text: "$10,03K", scale: 1 })
    } finally {
      setActiveLocale("EN")
    }
  })
})
