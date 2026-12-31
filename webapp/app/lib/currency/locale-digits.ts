import { getActiveLocale } from "@/app/lib/currency/active-rate"
import { isRtlLocale } from "@/app/lib/i18n/language-html-lang"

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

export function toPlainDigits(text: string, locale: string = getActiveLocale()): string {
  const { group, decimal } = localeSeparators(locale)
  const groupPattern = SPACE.test(group) ? "[\\s\\u00a0\\u202f]" : escape(group)
  let plain = text.replace(new RegExp(`(?<=\\d)${groupPattern}(?=\\d)`, "g"), "")
  if (decimal !== ".") plain = plain.replace(new RegExp(`(?<=\\d)${escape(decimal)}(?=\\d)`, "g"), ".")
  return plain
}

export function parseLocaleNumber(text: string | null | undefined, locale: string = getActiveLocale()): number {
  if (!text) return Number.NaN
  const match = toPlainDigits(text, locale).match(/-?\d+(?:\.\d+)?/)
  return match ? Number(match[0]) : Number.NaN
}

/** A figure that starts with a sign or ends with "×", held left to right in a right-to-left page: Arabic read "+0.39%" as "0.39%+", "-$5" as "$5-" and "3.56×" as "×3.56", since the bidi algorithm moves a sign beside digits to the paragraph's side. */
export function bidiFigure(text: string, locale: string = getActiveLocale()): string {
  if (!isRtlLocale(locale) || !/^[+\-−<>~≈]|[×x]$/.test(text)) return text
  return `\u2066${text}\u2069`
}

/** Signs, units and letters stay. */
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
