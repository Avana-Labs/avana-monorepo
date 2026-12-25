/** The units the compact formatters shorten to, largest first. */
const COMPACT_UNITS = [
  { divisor: 1_000_000_000_000, suffix: "T" },
  { divisor: 1_000_000_000, suffix: "B" },
  { divisor: 1_000_000, suffix: "M" },
  { divisor: 1_000, suffix: "K" },
] as const

export type CompactUnit = (typeof COMPACT_UNITS)[number]

/** The K/M/B/T unit a compact figure of magnitude `abs` reads in, or null below 1,000. */
export function compactUnit(abs: number, fractionDigits: number | ((unit: CompactUnit) => number)): CompactUnit | null {
  const digitsFor = typeof fractionDigits === "number" ? () => fractionDigits : fractionDigits
  for (const [index, unit] of COMPACT_UNITS.entries()) {
    if (!(abs >= unit.divisor)) continue
    const larger: CompactUnit | undefined = index > 0 ? COMPACT_UNITS[index - 1] : undefined
    return larger && Number((abs / unit.divisor).toFixed(digitsFor(unit))) >= 1_000 ? larger : unit
  }
  return null
}
