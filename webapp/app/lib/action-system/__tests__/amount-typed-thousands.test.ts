import { describe, expect, it } from "vitest"
import { groupDecimalInput, readGroupedDecimalInput } from "../amount-input"

const type = (keys: string, locale: string) =>
  [...keys].reduce((plain, key) => {
    const shown = groupDecimalInput(plain, locale)
    return readGroupedDecimalInput(shown + key, shown, locale, { start: shown.length, end: shown.length })
  }, "")

describe("a comma typed in an English amount field", () => {
  it("is a thousands mark after a short whole number, and a decimal after zero", () => {
    expect(type("1,000", "en-US")).toBe("1000")
    expect(type("25,000.5", "en-US")).toBe("25000.5")
    expect(type("0,5", "en-US")).toBe("0.5")
    expect(type("1,5", "de-DE")).toBe("1.5")
  })
})
