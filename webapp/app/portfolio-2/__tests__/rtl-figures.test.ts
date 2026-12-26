// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { setActiveLocale } from "@/app/lib/currency/active-rate"
import { formatBpsAsPct } from "@/app/lib/borrow-detail/allocation"
import { formatChartValue } from "@/app/components/charts/format"
import { signedPct } from "../tabs/lp-table"

afterEach(() => setActiveLocale("EN"))

const held = (text: string) => text.startsWith("\u2066") && text.endsWith("\u2069")

describe("signed figures in Arabic", () => {
  it("hold their sign and multiple sign in place", () => {
    setActiveLocale("AR")
    expect(held(signedPct(1.32))).toBe(true)
    expect(held(signedPct(-0.84))).toBe(true)
    expect(held(formatBpsAsPct(80))).toBe(true)
    expect(held(formatChartValue("ratio", 1.6))).toBe(true)
  })

  it("stay plain in English", () => {
    expect(signedPct(1.32)).toBe("+1.32%")
    expect(formatChartValue("ratio", 1.6)).toBe("1.60×")
  })
})
