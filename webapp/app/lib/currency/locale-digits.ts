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
