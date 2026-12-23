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

describe("plainFigure", () => {
  it("reads a figure written in English or in the viewer's language", async () => {
    const { plainFigure } = await import("@/app/lib/currency/locale-digits")
    expect(plainFigure("3,15")).toBe("3.15")
    expect(plainFigure("315,00 SAFE")).toBe("315.00 SAFE")
    expect(plainFigure("1.234,56 USDC")).toBe("1234.56 USDC")
    expect(plainFigure("$1,234.56")).toBe("$1234.56")
    expect(plainFigure("18,6202 ETH $281,9M")).toBe("18.6202 ETH $281.9M")
    expect(plainFigure("9.249,00 TSLA")).toBe("9249.00 TSLA")
    expect(plainFigure("1\u202f234,5 €")).toBe("1234.5 €")
    expect(plainFigure("$1,485")).toBe("$1485")
    expect(plainFigure("18.339")).toBe("18.339")
    expect(plainFigure("0,125")).toBe("0.125")
    expect(plainFigure("90,00%")).toBe("90.00%")
    expect(plainFigure("1,23,456.78")).toBe("123456.78")
  })
})
