import { getActiveLocale } from "@/app/lib/currency/active-rate"

/** The units the compact formatters shorten to, largest first. */
const COMPACT_UNITS = [
  { divisor: 1_000_000_000_000, suffix: "T" },
  { divisor: 1_000_000_000, suffix: "B" },
  { divisor: 1_000_000, suffix: "M" },
  { divisor: 1_000, suffix: "K" },
] as const

/** Hindi and Bengali count in lakhs and crores, as their grouping does ("$10,59,196", "$10.59L", "$1.20Cr"). */
const INDIAN_UNITS = [
  { divisor: 10_000_000, suffix: "Cr" },
  { divisor: 100_000, suffix: "L" },
  { divisor: 1_000, suffix: "K" },
] as const

export type CompactUnit = (typeof COMPACT_UNITS)[number] | (typeof INDIAN_UNITS)[number]

const INDIAN_LOCALE = /^(hi|bn)(-|$)/

/** Whether the viewer's language groups and shortens figures in lakhs and crores. */
export function usesIndianUnits(locale = getActiveLocale()): boolean {
  return INDIAN_LOCALE.test(locale)
}

const SUFFIX_VALUE: Readonly<Record<string, number>> = { T: 1e12, B: 1e9, M: 1e6, K: 1e3, Cr: 1e7, L: 1e5 }

/** What a compact figure's suffix multiplies by ("M" a million, "L" a lakh, "Cr" a crore), 1 for none. */
export function compactSuffixValue(suffix: string | undefined): number {
  return (suffix && SUFFIX_VALUE[suffix]) || 1
}

/** The unit a compact figure of magnitude `abs` reads in (K/M/B/T, or K/L/Cr in Hindi and Bengali), or null below 1,000. */
export function compactUnit(abs: number, fractionDigits: number | ((unit: CompactUnit) => number)): CompactUnit | null {
  const digitsFor = typeof fractionDigits === "number" ? () => fractionDigits : fractionDigits
  const units: readonly CompactUnit[] = usesIndianUnits() ? INDIAN_UNITS : COMPACT_UNITS
  for (const [index, unit] of units.entries()) {
    if (!(abs >= unit.divisor)) continue
    const larger: CompactUnit | undefined = index > 0 ? units[index - 1] : undefined
    return larger && Number((abs / unit.divisor).toFixed(digitsFor(unit))) >= larger.divisor / unit.divisor ? larger : unit
  }
  return null
}
