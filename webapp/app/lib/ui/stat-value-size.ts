import { compactUnit } from "@/app/lib/compact-unit"
import { getActiveLocale } from "@/app/lib/currency/active-rate"

/**
 * A stat card's value: the size of the detail pages' quick stats (20px, normal weight), stepping down as the text grows
 * the way the action pages' amounts do, so "$1,234,567,890" still fits a card on one line.
 */
export const STAT_VALUE_CLASS = "font-data font-normal leading-none tracking-[-0.01em] tabular-nums"

/**
 * The size for a stat whose box is not measured. Always pass the text on screen: an empty string can never shrink.
 * Prefer `<FitFigure>` (fit-figure.tsx), which measures its box and never overflows it.
 */
export function statValueSizeClass(value: string): string {
  const length = value.length
  if (length >= 17) return "text-[15px]"
  if (length >= 14) return "text-[17px]"
  return "text-[20px]"
}

/** The size steps a figure takes before it loses any digit: its own size, then the stat cards' 17/20 and 15/20. */
export const FIT_STEPS = [1, 0.85, 0.75] as const

/** No step goes under this size, so a figure stays readable. */
export const FIT_MIN_PX = 11

export type FittedFigure = { text: string; scale: number }

const FIGURE = /^([^\d]*)(\d[\d.,'’\s\u00a0\u202f\u066b\u066c]*\d|\d)(.*)$/

/** The integer part's digits up by one, its separators kept; null when it gains a digit ("999,999"). */
function roundUp(integer: string): string | null {
  const chars = [...integer]
  for (let index = chars.length - 1; index >= 0; index -= 1) {
    if (!/\d/.test(chars[index])) continue
    if (chars[index] !== "9") {
      chars[index] = String(Number(chars[index]) + 1)
      return chars.join("")
    }
    chars[index] = "0"
  }
  return null
}

function decimalSeparator(): string {
  return new Intl.NumberFormat(getActiveLocale()).formatToParts(1.5).find((part) => part.type === "decimal")?.value ?? "."
}

/** Where the decimals start in a formatted number, or -1 when it has none. */
function decimalIndex(body: string): number {
  const last = Math.max(body.lastIndexOf("."), body.lastIndexOf(","), body.lastIndexOf("\u066b"))
  if (last < 0) return -1
  const separator = body[last]
  // A separator that repeats groups thousands.
  if (body.indexOf(separator) !== last) return -1
  if (body.length - last - 1 !== 3) return last
  // Three digits after a lone separator is a thousand, unless other separators group before it or it is the locale's.
  return /[.,'’\s\u00a0\u202f\u066c]/.test(body.slice(0, last)) || separator === decimalSeparator() ? last : -1
}

/**
 * The ways a formatted figure can be written, longest first: as given, without decimals, compact. "$1,234,567.89" reads
 * "$1,234,568", then "$1.23M". A figure under 10,000, a rate, or one that is already compact keeps its one form.
 */
export function figureForms(text: string): string[] {
  const match = FIGURE.exec(text)
  if (!match) return [text]
  const [, prefix, body, suffix] = match
  if (/^\s*[%×x]/i.test(suffix) || /^[KMBT]\b/.test(suffix)) return [text]
  // An amount and its change, "$9,164.45 (0.87%)", shortens as the amount does; any other second number stays whole.
  if (/\d/.test(suffix) && !/^\s*\([^()]*%\)$/.test(suffix)) return [text]
  const at = decimalIndex(body)
  const integer = at < 0 ? body : body.slice(0, at)
  const fraction = at < 0 ? "" : body.slice(at + 1)
  const value = Number(`${integer.replace(/\D/g, "")}.${fraction || 0}`)
  if (!Number.isFinite(value) || value < 10_000) return [text]
  const forms = [text]
  if (fraction) {
    const whole = Number(`0.${fraction}`) < 0.5 ? integer : (roundUp(integer) ?? Math.round(value).toLocaleString(getActiveLocale()))
    forms.push(`${prefix}${whole}${suffix}`)
  }
  const unit = compactUnit(value, 2)
  if (unit) forms.push(`${prefix}${(value / unit.divisor).toFixed(2)}${unit.suffix}${suffix}`)
  return forms
}

/**
 * The one rule for a figure and its box (S7-98): smaller first, then no decimals, then compact; never cut, never over
 * its neighbour. `widthAt` measures a form at full size.
 */
export function fitFigure(text: string, boxPx: number, basePx: number, widthAt: (form: string) => number): FittedFigure {
  const forms = figureForms(text)
  const steps = FIT_STEPS.filter((step) => step === 1 || basePx * step >= FIT_MIN_PX)
  for (const form of forms) {
    const width = widthAt(form)
    for (const scale of steps) {
      if (width * scale <= boxPx) return { text: form, scale }
    }
  }
  // Even the shortest form is wider than the box at the last step: scale it down the rest of the way.
  const last = forms[forms.length - 1]
  return { text: last, scale: Math.min(steps[steps.length - 1], boxPx / widthAt(last)) }
}
