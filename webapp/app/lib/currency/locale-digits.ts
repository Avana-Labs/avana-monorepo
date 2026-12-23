import { getActiveLocale } from "@/app/lib/currency/active-rate"

/** A locale's thousands and decimal separators: "," and "." in English, "." and "," in German, a narrow space and "," in French. */
export type LocaleSeparators = { group: string; decimal: string }

const separators = new Map<string, LocaleSeparators>()

export function localeSeparators(locale: string = getActiveLocale()): LocaleSeparators {
  let found = separators.get(locale)
  if (!found) {
    const parts = new Intl.NumberFormat(locale, { useGrouping: true }).formatToParts(1234567.5)
    found = {
      group: parts.find((part) => part.type === "group")?.value ?? ",",
      decimal: parts.find((part) => part.type === "decimal")?.value ?? ".",
    }
    separators.set(locale, found)
  }
  return found
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const SPACE = /\s|\u00a0|\u202f/

/**
 * A figure written in the viewer's digits, back in plain digits: "1.234,56 USDC" in German and "1 234,56 USDC" in French
 * read "1234.56 USDC", "1,234.56 USDC" in English the same. Only separators between two digits change, so words,
 * symbols and K/M/B stay as written. For text the app formatted itself (formatNumber and the formatters on it).
 */
export function toPlainDigits(text: string, locale: string = getActiveLocale()): string {
  const { group, decimal } = localeSeparators(locale)
  const groupPattern = SPACE.test(group) ? "[\\s\\u00a0\\u202f]" : escape(group)
  let plain = text.replace(new RegExp(`(?<=\\d)${groupPattern}(?=\\d)`, "g"), "")
  if (decimal !== ".") plain = plain.replace(new RegExp(`(?<=\\d)${escape(decimal)}(?=\\d)`, "g"), ".")
  return plain
}

/** The first number in a figure written in the viewer's digits ("1.234,56 USDC" in German → 1234.56); NaN when there is none. */
export function parseLocaleNumber(text: string | null | undefined, locale: string = getActiveLocale()): number {
  if (!text) return Number.NaN
  const match = toPlainDigits(text, locale).match(/-?\d+(?:\.\d+)?/)
  return match ? Number(match[0]) : Number.NaN
}

/**
 * A figure that starts with a sign or ends with "×", held left to right in a right-to-left page: Arabic read "+0.39%"
 * as "0.39%+", "-$5" as "$5-" and "3.56×" as "×3.56" (23 Dec review), since the bidi algorithm moves a sign beside
 * digits to the paragraph's side. A left-to-right isolate (U+2066 … U+2069) keeps it whole wherever it is written,
 * block or inline. Left-to-right languages get the text unchanged.
 */
export function bidiFigure(text: string, locale: string = getActiveLocale()): string {
  if (!locale.startsWith("ar") || !/^[+\-−<>~≈]|[×x]$/.test(text)) return text
  return `\u2066${text}\u2069`
}

/**
 * A figure's numbers in plain digits ("1,234.56", "1.234,56", "1\u202f234,56" → "1234.56"; "315,00" → "315.00"), however
 * it was written: in English (a server's label) or in the viewer's language. Signs, units and letters stay. With both marks
 * the last one is the decimal point; a lone dot is one too, and a lone comma groups only before exactly three digits
 * ("1,234"; "0,125" and "3,15" are decimals): the app writes amounts and rates to 2 decimals, so a label read back is
 * never 100× off again (23 Dec: German health factor "3,15" read as 315).
 */
export function plainFigure(text: string): string {
  return text.replace(/\d[\d.,\u00a0\u202f]*\d|\d/g, (body) => {
    const compact = body.replace(/[\u00a0\u202f]/g, "")
    const commas = compact.split(",").length - 1
    const dots = compact.split(".").length - 1
    let decimal: "," | "." | null = null
    if (commas > 0 && dots > 0) decimal = compact.lastIndexOf(",") > compact.lastIndexOf(".") ? "," : "."
    else if (commas + dots === 1) {
      const mark = commas ? "," : "."
      const [whole, fraction] = compact.split(mark) as [string, string]
      // A lone dot is a decimal point (English, and a feed's raw "18.339"); a lone comma before three digits groups.
      decimal = mark === "," && fraction.length === 3 && whole !== "0" && whole.length <= 3 ? null : mark
    }
    const grouped = decimal === "," ? /\./g : decimal === "." ? /,/g : /[.,]/g
    const plain = compact.replace(grouped, "")
    return decimal === "," ? plain.replace(",", ".") : plain
  })
}
