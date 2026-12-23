import { formatUnits } from "viem"
import { describe, expect, it } from "vitest"
import * as amountInput from "@/app/lib/action-system/amount-input"
import {
  parseActionPercentBps,
  parsePositiveActionAmount,
  sanitizeDecimalInput,
} from "@/app/lib/action-system/amount-input"
import { parseFixed } from "@/app/lib/borrow-system/model"

describe("action amount parsing", () => {
  it.each(["1abc", "1.2.3", "1,000", "Infinity", "NaN", "-1", "0", ""])("rejects malformed amount %s", (value) => {
    expect(parsePositiveActionAmount(value)).toBeNull()
  })

  it("accepts complete positive decimal input", () => {
    expect(parsePositiveActionAmount("12.34")).toBe(12.34)
    expect(parsePositiveActionAmount(".5")).toBe(0.5)
    expect(parsePositiveActionAmount("1.")).toBe(1)
  })

  it("validates decimal input non-destructively while typing", () => {
    expect(sanitizeDecimalInput("qqqqqq")).toBe("")
    // Comma is the decimal separator in de/fr/es/…: "1,5" is 1.5, never 15.
    expect(sanitizeDecimalInput("1,5")).toBe("1.5")
    // An invalid character stops parsing instead of concatenating the digits around it.
    expect(sanitizeDecimalInput("12a3.4b5")).toBe("12")
    expect(sanitizeDecimalInput("1e9")).toBe("1")
    expect(sanitizeDecimalInput("-5")).toBe("")
    // A stray second separator is dropped rather than merging the fraction groups.
    expect(sanitizeDecimalInput("1.2.3")).toBe("1.2")
    expect(sanitizeDecimalInput("12.34.56")).toBe("12.34")
    // Stays incremental-typing friendly: a trailing/leading separator is preserved.
    expect(sanitizeDecimalInput("1.")).toBe("1.")
    expect(sanitizeDecimalInput(".5")).toBe(".5")
    expect(sanitizeDecimalInput("12.34")).toBe("12.34")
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

  it("keeps accepted amounts safe to feed parseFixed via toFixed(6)", () => {
    const value = parsePositiveActionAmount("12345.6789")
    expect(value).not.toBeNull()
    const fixed = value!.toFixed(6)
    expect(fixed).not.toMatch(/e/i)
    expect(() => parseFixed(fixed, 6)).not.toThrow()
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

  it("fills a cent balance as itself at 2 decimals, not a cent low", () => {
    const { maxFillAmount } = amountInput
    // 570.67 × 100 is 57066.99999999999 in floats; flooring that product filled "570.66".
    expect(maxFillAmount(570.67, 2)).toBe("570.67")
    expect(maxFillAmount(19.99, 2)).toBe("19.99")
    expect(maxFillAmount(20 - 0.01, 2)).toBe("19.99")
    // Every cent from 0.01 to 2,000.00 (the float floor got 9,174 of them a cent low).
    const wrong: string[] = []
    for (let cents = 1; cents <= 200_000; cents += 1) {
      const balance = cents / 100
      const filled = maxFillAmount(balance, 2)
      if (filled !== String(balance)) wrong.push(`${balance} → ${filled}`)
    }
    expect(wrong).toEqual([])
  })

  it("floors a float sum at the number it reaches, never above it", () => {
    const { maxFillAmount } = amountInput
    expect(maxFillAmount(0.1 + 0.2, 2)).toBe("0.3")
    expect(maxFillAmount(1.1 + 2.2, 2)).toBe("3.3")
    expect(maxFillAmount(0.1 + 0.2, 18)).toBe("0.30000000000000004")
    // 0.7 + 0.1 is 0.7999999999999999, under 0.8, so "0.8" would fill above it.
    expect(maxFillAmount(0.7 + 0.1, 2)).toBe("0.79")
  })

  it("fills 6- and 18-decimal balances", () => {
    const { maxFillAmount } = amountInput
    // A 6-decimal wallet balance as the app reads it: Number(formatUnits(units, 6)).
    expect(maxFillAmount(Number(formatUnits(570_670_000n, 6)), 6)).toBe("570.67")
    expect(maxFillAmount(Number(formatUnits(19_989_999n, 6)), 6)).toBe("19.989999")
    expect(maxFillAmount(Number(formatUnits(19_989_999n, 6)), 2)).toBe("19.98")
    // Every micro-unit from 0.000001 to 1.
    const wrong: string[] = []
    for (let units = 1; units <= 1_000_000; units += 1) {
      const balance = units / 1e6
      const filled = maxFillAmount(balance, 6)
      if (filled !== String(balance)) wrong.push(`${balance} → ${filled}`)
    }
    expect(wrong).toEqual([])
    // 18-decimal formatUnits text is cut digit by digit, exact to the last unit.
    expect(maxFillAmount(formatUnits(570_670_000_000_000_000_000n, 18), 2)).toBe("570.67")
    expect(maxFillAmount(formatUnits(570_669_999_999_999_999_999n, 18), 2)).toBe("570.66")
    expect(maxFillAmount(formatUnits(1_000_000_000_000_000_001n, 18), 18)).toBe("1.000000000000000001")
    expect(maxFillAmount(formatUnits(1_000_000_000_000_000_001n, 18), 6)).toBe("1")
    // A number holds about 16 digits: an 18-decimal balance read as a number fills as that number prints.
    expect(maxFillAmount(Number(formatUnits(1_234_567_890_123_456_789n, 18)), 18)).toBe("1.2345678901234567")
  })

  it("fills a whole-number balance as a whole number", () => {
    const { maxFillAmount } = amountInput
    expect(maxFillAmount(570, 2)).toBe("570")
    expect(maxFillAmount("570", 2)).toBe("570")
    expect(maxFillAmount(5, 0)).toBe("5")
    expect(maxFillAmount(570.67, 0)).toBe("570")
    // Past 1e21, String(number) switches to an exponent ("1e+21"); the fill still reads as plain digits.
    expect(maxFillAmount(1e21, 2)).toBe("1000000000000000000000")
  })

  it("fills 0 for a balance below one unit of the last decimal", () => {
    const { maxFillAmount } = amountInput
    expect(maxFillAmount(0.009, 2)).toBe("0")
    expect(maxFillAmount("0.009999", 2)).toBe("0")
    expect(maxFillAmount(0.0000009, 6)).toBe("0")
    expect(maxFillAmount(5e-7, 6)).toBe("0")
    // String(5e-7) is "5e-7": the exponent moves the point instead of being cut off.
    expect(maxFillAmount(5e-7, 8)).toBe("0.0000005")
    expect(maxFillAmount(1.5e-7, 8)).toBe("0.00000015")
  })

  it("still floors the digits past the field's decimals", () => {
    const { maxFillAmount } = amountInput
    expect(maxFillAmount(1.239, 2)).toBe("1.23")
    expect(maxFillAmount(19.999999, 2)).toBe("19.99")
    expect(maxFillAmount(1.2399999999999998, 2)).toBe("1.23")
    expect(maxFillAmount("19.989999999999999999", 2)).toBe("19.98")
    expect(maxFillAmount(1.23456789, 7)).toBe("1.2345678")
  })

  it("fills 0 for zero, a negative, or text that is not a decimal", () => {
    const { maxFillAmount } = amountInput
    for (const value of [0, -0, -1, Number.NaN, Number.POSITIVE_INFINITY, "", "-5", "abc"]) {
      expect(maxFillAmount(value, 2)).toBe("0")
    }
    expect(maxFillAmount(".5", 6)).toBe("0.5")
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

  it("converts 6-decimal stablecoin amounts exactly", () => {
    expect(amountToUnits(570.67, 6)).toBe(570_670_000n)
    expect(amountToUnits(19.99, 6)).toBe(19_990_000n)
    expect(amountToUnits(0.000001, 6)).toBe(1n)
    // Digits past the token's decimals are cut, never rounded up past the amount.
    expect(amountToUnits(1.2345678, 6)).toBe(1_234_567n)
    expect(amountToUnits(0.0000009, 6)).toBe(0n)
  })

  it("converts large and whole amounts", () => {
    expect(amountToUnits(123_456_789.123456, 6)).toBe(123_456_789_123_456n)
    expect(amountToUnits(1e15, 18)).toBe(10n ** 33n)
    expect(amountToUnits(1e21, 18)).toBe(10n ** 39n)
    expect(amountToUnits(20_000, 6)).toBe(20_000_000_000n)
    expect(amountToUnits(5, 0)).toBe(5n)
  })

  it("gives 0 for zero, a negative or a non-number", () => {
    for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "", "abc"]) {
      expect(amountToUnits(value, 18)).toBe(0n)
    }
  })
})

describe("grouped amount field", () => {
  it("groups the whole part and reads a typed comma as the decimal key", () => {
    const { groupDecimalInput, readGroupedDecimalInput } = amountInput
    expect(groupDecimalInput("22232.5")).toBe("22,232.5")
    expect(groupDecimalInput("1234567.")).toBe("1,234,567.")
    expect(readGroupedDecimalInput("22,2325", "22,232")).toBe("222325")
    expect(readGroupedDecimalInput("1,", "1")).toBe("1.")
    expect(readGroupedDecimalInput("1,234,", "1,234")).toBe("1234.")
  })
})

// 23 Dec review: the amount field grouped and read figures in English whatever the language, so "1.234,56" typed in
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

  it("leaves English input as before", () => {
    expect(readGroupedDecimalInput("1,234.56", "", "en-US")).toBe("1234.56")
    expect(groupDecimalInput("1234.56", "en-US")).toBe("1,234.56")
    expect(isAmountGroupChar(",", "en-US")).toBe(true)
  })
})

// 23 Dec re-check (L6): the field read what a person put in by its own grouping rule, so a pasted "0.125" became 125
// in Spanish, a select-all and "1.5" became 15 in Indonesian, and "1,000.50" became 1 in English. Every row here
// fails on that reader.
describe("amount field: typed key by key and pasted, in five languages", () => {
  const { groupDecimalInput, localizeDecimalInput, readGroupedDecimalInput, sanitizeDecimalInput, typedAmount } = amountInput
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

    it.each(CASES)(`${locale}: "%s" pasted into the empty field is %s`, (written, amount) => {
      expect(readGroupedDecimalInput(written, "", locale, { start: 0, end: 0 })).toBe(amount)
      expect(readGroupedDecimalInput(written, "", locale)).toBe(amount)
    })

    it.each(CASES)(`${locale}: "%s" put over a selected older amount is %s`, (written, amount) => {
      // The field shows 1,234 (in the language's digits); the person selects all of it and types or pastes.
      const shown = groupDecimalInput("1234", locale)
      expect(readGroupedDecimalInput(written, shown, locale, { start: 0, end: shown.length })).toBe(amount)
      // With no selection known (a value set by a script) the result is the same.
      expect(readGroupedDecimalInput(written, shown, locale)).toBe(amount)
      // Over "1.5" too: "1.5" over German "1,5" shares its digits with the old text.
      const small = groupDecimalInput("1.5", locale)
      expect(readGroupedDecimalInput(written, small, locale, { start: 0, end: small.length })).toBe(amount)
    })

    it.each(CASES)(`${locale}: "%s" in a plain field (Swap) is %s, whole and key by key`, (written, amount) => {
      expect(typedAmount(written, 18, locale)).toBe(amount)
      // The Swap field shows the amount ungrouped with the language's decimal separator ("0,001" in German).
      let field = ""
      for (const key of written) field = typedAmount(`${localizeDecimalInput(field, locale)}${key}`, 18, locale)
      expect(field).toBe(amount)
      // What the field shows is read back as the same amount (a digit typed after it, then deleted).
      expect(typedAmount(localizeDecimalInput(amount, locale), 18, locale)).toBe(amount)
    })
  }

  it("writes the plain field's decimal separator in the viewer's digits and nothing else", () => {
    expect(localizeDecimalInput("0.00001", "de-DE")).toBe("0,00001")
    expect(localizeDecimalInput("1234.5", "de-DE")).toBe("1234,5")
    expect(localizeDecimalInput("1234.5", "en-US")).toBe("1234.5")
    expect(localizeDecimalInput("1.", "ru-RU")).toBe("1,")
    // A figure a formatter already wrote is left alone.
    expect(localizeDecimalInput("1.234,56", "de-DE")).toBe("1.234,56")
    expect(typedAmount("1,234", 18, "de-DE")).toBe("1.234")
  })

  it("never reads a pasted wallet figure a thousand times too big", () => {
    for (const locale of ["de-DE", "es-ES", "id-ID", "pt-BR", "nl-NL", "tr-TR", "it-IT"]) {
      // One to three digits, a dot, three digits: a decimal, never a thousands group (R1 H7: "0.125 WBTC" pasted as 125).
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

  it("keeps the field's own grouping apart from what is typed", () => {
    // German field shows 1.234 (one thousand): a digit typed at the end, a digit deleted, the dot deleted.
    expect(readGroupedDecimalInput("1.2345", "1.234", "de-DE", { start: 5, end: 5 })).toBe("12345")
    expect(readGroupedDecimalInput("1.23", "1.234", "de-DE", { start: 5, end: 5 })).toBe("123")
    expect(readGroupedDecimalInput("1234", "1.234", "de-DE", { start: 2, end: 2 })).toBe("1234")
    // "234" selected and replaced by "5": the dot left of it is the field's own, so the amount is 15.
    expect(readGroupedDecimalInput("1.5", "1.234", "de-DE", { start: 2, end: 5 })).toBe("15")
    // The whole field selected and "1.5" typed: nothing of the field is left, so it is 1.5.
    expect(readGroupedDecimalInput("1.5", "1.234", "de-DE", { start: 0, end: 5 })).toBe("1.5")
    // A second separator in the middle of an amount that has its decimal is ignored.
    expect(readGroupedDecimalInput("1.2,5", "1.25", "en-US", { start: 3, end: 3 })).toBe("1.25")
    // A paste into the middle of the field's text keeps the field's grouping and reads the pasted part by itself.
    expect(readGroupedDecimalInput("1.2343,5", "1.234", "de-DE", { start: 5, end: 5 })).toBe("12343.5")
    // A stale selection that does not fit the new text is ignored.
    expect(readGroupedDecimalInput("22,2325", "22,232", "en-US", { start: 0, end: 0 })).toBe("222325")
  })

  it("reads whole text by the same rules where there is no grouped field", () => {
    expect(sanitizeDecimalInput("1,000.50", "en-US")).toBe("1000.50")
    expect(sanitizeDecimalInput("1.000,50", "en-US")).toBe("1000.50")
    expect(sanitizeDecimalInput("1,234,567", "de-DE")).toBe("1234567")
    expect(sanitizeDecimalInput("1,23,456.78", "hi-IN")).toBe("123456.78")
    expect(sanitizeDecimalInput("1'234.5", "de-DE")).toBe("1234.5")
    expect(sanitizeDecimalInput("1.5,2", "de-DE")).toBe("1.5")
    expect(sanitizeDecimalInput("1,", "de-DE")).toBe("1.")
    expect(sanitizeDecimalInput(",5", "de-DE")).toBe(".5")
    expect(sanitizeDecimalInput("12 USDC", "en-US")).toBe("12")
  })
})
