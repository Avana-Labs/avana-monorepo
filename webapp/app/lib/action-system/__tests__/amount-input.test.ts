import { describe, expect, it } from "vitest"
import * as amountInput from "@/app/lib/action-system/amount-input"
import { parseActionPercentBps, parsePositiveActionAmount } from "@/app/lib/action-system/amount-input"

describe("action amount parsing", () => {
  it.each(["1abc", "1.2.3", "1,000", "Infinity", "NaN", "-1", "0", ""])("rejects malformed amount %s", (value) => {
    expect(parsePositiveActionAmount(value)).toBeNull()
  })

  it("accepts complete positive decimal input", () => {
    expect(parsePositiveActionAmount("12.34")).toBe(12.34)
    expect(parsePositiveActionAmount(".5")).toBe(0.5)
    expect(parsePositiveActionAmount("1.")).toBe(1)
  })

  it("converts percentages to integer basis points within 0-100%", () => {
    expect(parseActionPercentBps("25")).toBe(2500)
    expect(parseActionPercentBps("12.345")).toBe(1235)
    expect(parseActionPercentBps("100.1")).toBeNull()
    expect(parseActionPercentBps("50abc")).toBeNull()
  })

  it("rejects amounts at or beyond the exponential-notation threshold (>=1e21)", () => {
    // Regression: 1e30 was accepted, then Number#toFixed(6) returned "1e+30"
    // which parseFixed rejected by throwing, crashing the borrow preview.
    expect(parsePositiveActionAmount("1000000000000000000000000000000")).toBeNull()
    expect(parsePositiveActionAmount("1e30")).toBeNull()
    expect(parsePositiveActionAmount(String(1e21))).toBeNull()
  })
})

describe("maxFillAmount", () => {
  it("rounds a Max fill down to 6 decimals and drops trailing zeros", () => {
    const { maxFillAmount } = amountInput
    expect(maxFillAmount(19980.01998001998)).toBe("19980.01998")
    expect(maxFillAmount(1.23456789)).toBe("1.234567")
    expect(maxFillAmount("19980.019980019980019980")).toBe("19980.01998")
    expect(maxFillAmount(20000)).toBe("20000")
    expect(maxFillAmount(0.1 + 0.2)).toBe("0.3")
    expect(maxFillAmount(-1)).toBe("0")
    expect(maxFillAmount("19980.019980019980019980", amountInput.tokenInputDecimals(1, 18))).toBe("19980.01")
    expect(maxFillAmount(299_447.987654, amountInput.tokenInputDecimals(0.9998, 6))).toBe("299447.98")
    expect(amountInput.tokenInputDecimals(3_000)).toBe(6)
    expect(amountInput.tokenInputDecimals(90_000, 8)).toBe(7)
    expect(amountInput.tokenInputDecimals(undefined)).toBe(6)
  })

  it("never fills above the balance, and one more unit always would", () => {
    const { maxFillAmount } = amountInput
    // The fill plus one unit of its last decimal: "1.23" at 2 → "1.24", "0" at 6 → "0.000001".
    const oneUnitMore = (text: string, decimals: number) => {
      const [whole = "0", fraction = ""] = text.split(".")
      const units = (BigInt(`${whole}${fraction.padEnd(decimals, "0")}`) + 1n).toString().padStart(decimals + 1, "0")
      return decimals > 0 ? `${units.slice(0, -decimals)}.${units.slice(-decimals)}` : units
    }
    const failures: string[] = []
    for (let step = 1; step <= 5_000; step += 1) {
      const cents = step / 100
      for (const balance of [
        cents + 0.1,
        cents * 3,
        cents / 3,
        cents * 0.9998,
        cents - 0.004,
        step / 7,
        step * 1.000001,
      ]) {
        for (const decimals of [0, 2, 6, 8]) {
          const filled = maxFillAmount(balance, decimals)
          if (!(Number(filled) <= balance) || !(Number(oneUnitMore(filled, decimals)) > balance)) {
            failures.push(`${balance} at ${decimals}: ${filled}`)
          }
        }
      }
    }
    expect(failures).toEqual([])
  })
})

describe("amountToUnits", () => {
  const { amountToUnits } = amountInput

  it("turns 0.1 of an 18-decimal token into exactly 10^17 base units", () => {
    // toFixed reads the float's binary digits: 6 wei over 0.1, which a wallet holding exactly 0.1 cannot send.
    expect((0.1).toFixed(18)).toBe("0.100000000000000006")
    expect(amountToUnits(0.1, 18)).toBe(100_000_000_000_000_000n)
    expect(amountToUnits(0.1 + 0.2, 18)).toBe(300_000_000_000_000_040n)
    expect(amountToUnits(0.8, 18)).toBe(800_000_000_000_000_000n)
    expect(amountToUnits("0.100000000000000001", 18)).toBe(100_000_000_000_000_001n)
  })
})

// The amount field grouped and read figures in English whatever the language, so "1.234,56" typed in
// German or Portuguese became 1.23456. It now groups and reads in the viewer's own separators.
describe("amount field in the viewer's digits", () => {
  const { groupDecimalInput, readGroupedDecimalInput, isAmountGroupChar } = amountInput

  it.each(["de-DE", "pt-BR"])("reads %s input like 1.234,56 as 1234.56", (locale) => {
    expect(readGroupedDecimalInput("1.234,56", "", locale)).toBe("1234.56")
    expect(groupDecimalInput("1234.56", locale)).toBe("1.234,56")
    expect(parsePositiveActionAmount(readGroupedDecimalInput("1.234,56", "", locale))).toBe(1234.56)
    // Typing: the comma just typed is the decimal; the dots are the field's own grouping.
    expect(readGroupedDecimalInput("1.234,", "1.234", locale)).toBe("1234.")
    expect(readGroupedDecimalInput("22.2325", "22.232", locale)).toBe("222325")
    // A figure pasted in English digits keeps its decimal point.
    expect(readGroupedDecimalInput("1234.56", "", locale)).toBe("1234.56")
    expect(isAmountGroupChar(".", locale)).toBe(true)
    expect(isAmountGroupChar(",", locale)).toBe(false)
  })
})

// The field read what a person put in by its own grouping rule, so a pasted "0.125" became 125
// in Spanish, a select-all and "1.5" became 15 in Indonesian, and "1,000.50" became 1 in English. Every row here
// fails on that reader.
describe("amount field: typed key by key and pasted, in five languages", () => {
  const { groupDecimalInput, readGroupedDecimalInput } = amountInput
  const LOCALES = ["en-US", "de-DE", "es-ES", "id-ID", "ru-RU"]
  const CASES: Array<[written: string, amount: string]> = [
    ["1.5", "1.5"],
    ["0.001", "0.001"],
    ["0.125", "0.125"],
    ["1,000.50", "1000.50"],
    ["1.234,56", "1234.56"],
    ["1234,56", "1234.56"],
  ]

  /** Types `written` one key at a time at the end of the field, as the amount card does (grouped display, caret known). */
  function typeKeys(written: string, locale: string, withSelection: boolean): string {
    let amount = ""
    for (const key of written) {
      const shown = groupDecimalInput(amount, locale)
      const selection = withSelection ? { start: shown.length, end: shown.length } : null
      amount = readGroupedDecimalInput(`${shown}${key}`, shown, locale, selection)
    }
    return amount
  }

  for (const locale of LOCALES) {
    it.each(CASES)(`${locale}: "%s" typed key by key is %s`, (written, amount) => {
      expect(typeKeys(written, locale, true)).toBe(amount)
      expect(typeKeys(written, locale, false)).toBe(amount)
    })
  }

  it("never reads a pasted wallet figure a thousand times too big", () => {
    for (const locale of ["de-DE", "es-ES", "id-ID", "pt-BR", "nl-NL", "tr-TR", "it-IT"]) {
      // One to three digits, a dot, three digits: a decimal, never a thousands group ("0.125 WBTC" must not paste as 125).
      expect(readGroupedDecimalInput("1.234", "", locale)).toBe("1.234")
      expect(readGroupedDecimalInput("0.125", "", locale)).toBe("0.125")
      expect(readGroupedDecimalInput("12.345", "", locale)).toBe("12.345")
      // More than one group is unmistakable.
      expect(readGroupedDecimalInput("1.234.567", "", locale)).toBe("1234567")
      expect(readGroupedDecimalInput("1.234.567,89", "", locale)).toBe("1234567.89")
    }
    // English: a comma never writes a decimal, so "1,234" is one thousand two hundred and thirty-four.
    expect(readGroupedDecimalInput("1,234", "", "en-US")).toBe("1234")
    expect(readGroupedDecimalInput("1.234", "", "en-US")).toBe("1.234")
    // French and Russian group with a space: either separator is the decimal.
    expect(readGroupedDecimalInput("1,234", "", "fr-FR")).toBe("1.234")
    expect(readGroupedDecimalInput("1\u202f234,56", "", "fr-FR")).toBe("1234.56")
    expect(readGroupedDecimalInput("1\u00a0234,56", "", "ru-RU")).toBe("1234.56")
  })
})
