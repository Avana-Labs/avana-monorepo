import { describe, expect, it } from "vitest"
import { bidiFigure, parseLocaleNumber, toPlainDigits } from "@/app/lib/currency/locale-digits"

describe("locale digits", () => {
  it("reads a figure back in the language it was written in", () => {
    expect(parseLocaleNumber("1.234,56 GHO", "de-DE")).toBe(1234.56)
    expect(parseLocaleNumber("1.234,56", "pt-BR")).toBe(1234.56)
    expect(parseLocaleNumber("1\u202f234,56 USDC", "fr-FR")).toBe(1234.56)
    expect(parseLocaleNumber("1,234.56 USDC", "en-US")).toBe(1234.56)
    expect(parseLocaleNumber("—", "en-US")).toBeNaN()
    expect(toPlainDigits("12.998,00", "de-DE")).toBe("12998.00")
  })

  it("keeps a sign or a leverage mark beside its digits in Arabic only", () => {
    expect(bidiFigure("+0.39%", "ar")).toBe("\u2066+0.39%\u2069")
    expect(bidiFigure("3.56×", "ar")).toBe("\u20663.56×\u2069")
    expect(bidiFigure("4.74%", "ar")).toBe("4.74%")
    expect(bidiFigure("+0.39%", "en-US")).toBe("+0.39%")
  })
})
