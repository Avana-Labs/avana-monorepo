import { compactUnit } from "@/app/lib/compact-unit"
import { getActiveLocale } from "@/app/lib/currency/active-rate"

export const STAT_VALUE_CLASS = "font-data font-normal leading-none tracking-[-0.01em] tabular-nums"

export const FIT_STEPS = [1, 0.85, 0.75] as const

/** No step goes under this size, so a figure stays readable. */
export const FIT_MIN_PX = 11

export type FittedFigure = { text: string; scale: number }

const FIGURE = /^([^\d]*)(\d[\d.,'’\s\u00a0\u202f\u066b\u066c]*\d|\d)(.*)$/

function decimalSeparator(): string {
  return new Intl.NumberFormat(getActiveLocale()).formatToParts(1.5).find((part) => part.type === "decimal")?.value ?? "."
}

/** Where the decimals start in a formatted number, or -1 when it has none. */
function decimalIndex(body: string): number {
  const last = Math.max(body.lastIndexOf("."), body.lastIndexOf(","), body.lastIndexOf("\u066b"))
  if (last < 0) return -1
  const separator = body[last]
  if (body.indexOf(separator) !== last) return -1
  if (body.length - last - 1 !== 3) return last
  return /[.,'’\s\u00a0\u202f\u066c]/.test(body.slice(0, last)) || separator === decimalSeparator() ? last : -1
}

/** The ways a formatted figure can be written, longest first: as given, then compact ("$1.23M", "$1.2M", "$1M"). */
export function figureForms(text: string): string[] {
  const match = FIGURE.exec(text)
  if (!match) return [text]
  const [, prefix, body, suffix] = match
  if (/^\s*[%×x]/i.test(suffix) || /^[KMBT]\b/.test(suffix)) return [text]
  // A trailing change in percent ("(1.2%)", " · 2.04%") stays as it is beside the amount.
  if (/\d/.test(suffix) && !/^\s*\([^()]*%\)$/.test(suffix) && !/^\s*·\s*[\d.,\u066b]+\s*%$/.test(suffix)) return [text]
  const at = decimalIndex(body)
  const integer = at < 0 ? body : body.slice(0, at)
  const fraction = at < 0 ? "" : body.slice(at + 1)
  const value = Number(`${integer.replace(/\D/g, "")}.${fraction || 0}`)
  if (!Number.isFinite(value) || value < 10_000) return [text]
  const forms = [text]
  const unit = compactUnit(value, 2)
  // Compact, then with fewer decimals ("54.59M", "54.6M", "55M"), so a figure keeps its size before it is drawn smaller.
  // The decimal mark is the page language's, as the whole figure's ("$10,03K" in German, never "$10.03K").
  const mark = decimalSeparator()
  if (unit) {
    for (const digits of [2, 1, 0]) {
      forms.push(`${prefix}${(value / unit.divisor).toFixed(digits).replace(".", mark)}${unit.suffix}${suffix}`)
    }
  }
  return forms
}

/**
 * The one rule for a figure and its box, on every page: a figure keeps its size. Whole if it fits, else compact
 * ("$25.00M", never "$25,000,000" drawn smaller beside a full-size "$5.55M"); only a compact form still too wide
 * for its box is drawn smaller. Never cut, never over its neighbour.
 */
export function fitFigure(text: string, boxPx: number, basePx: number, widthAt: (form: string) => number): FittedFigure {
  const forms = figureForms(text)
  const steps = FIT_STEPS.filter((step) => step === 1 || basePx * step >= FIT_MIN_PX)
  for (const form of forms) if (widthAt(form) <= boxPx) return { text: form, scale: 1 }
  const shortest = forms[forms.length - 1]
  const width = widthAt(shortest)
  for (const scale of steps) if (width * scale <= boxPx) return { text: shortest, scale }
  return { text: shortest, scale: Math.min(steps[steps.length - 1], boxPx / width) }
}
