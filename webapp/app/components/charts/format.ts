import { fixedDigits, formatDate } from "@/app/lib/format"
import type { ChartValueFormat } from "./types"
import { compactUnit } from "@/app/lib/compact-unit"
import { getActiveCurrency, toActive } from "@/app/lib/currency/active-rate"
import { formatNumber } from "@/app/lib/currency/format"

/**
 * Sign prefix that belongs BEFORE the currency symbol ("-$1.50K", not "$-1.50K"). None when the figure shown rounds to
 * zero: an axis tick a hair under 0 read "-$0".
 */
function signOf(value: number, shown: string): string {
  return value < 0 && /[1-9]/.test(shown) ? "-" : ""
}

/** `value` with `dp` decimals, never "-0.0": a value that rounds to zero is shown as zero. */
function unsignedZero(value: number, dp: number): string {
  return fixedDigits(Math.abs(value) < 0.5 * 10 ** -dp ? 0 : value, dp)
}

function formatCompactUsd(value: number): string {
  const { symbol, zeroDecimal } = getActiveCurrency()
  value = toActive(value)
  const abs = Math.abs(value)
  const unit = compactUnit(abs, 2)
  const body = unit ? `${fixedDigits(abs / unit.divisor, 2)}${unit.suffix}` : fixedDigits(abs, zeroDecimal ? 0 : 2)
  return `${signOf(value, body)}${symbol}${body}`
}

function formatCompactAxis(value: number): string {
  const { symbol } = getActiveCurrency()
  value = toActive(value)
  const abs = Math.abs(value)
  const unit = compactUnit(abs, 1)
  const body = unit ? `${fixedDigits(abs / unit.divisor, 1)}${unit.suffix}` : `${Math.round(abs)}`
  return `${signOf(value, body)}${symbol}${body}`
}

// In the app's language (formatDate): "3:05 PM", "Dec 26", "Dec 16" in English; "15:05", "déc. 26", "16 déc." in French.
const LOCAL_TIME = { hour: "numeric", minute: "2-digit" } as const
const LOCAL_SHORT_MONTH = { month: "short", year: "2-digit" } as const
const LOCAL_DAY = { month: "short", day: "numeric" } as const

const HALF_DAY_MS = 43_200_000

/**
 * The moment a UTC day's point is labelled by, in the viewer's zone: the day's noon (UTC), which is the same calendar day
 * from UTC−11 to UTC+11 (its midnight put every point a day early west of UTC, and a 1st-of-month point in the previous
 * month), and never later than now: today's UTC day, open since 7 PM in New York, read "Dec 23" at 9:58 PM on Dec 22
 * there (23 Dec QA).
 */
export function dayLabelTime(dayStartMs: number, nowMs = Date.now()): number {
  return Math.min(dayStartMs + HALF_DAY_MS, nowMs)
}

/**
 * Label for a chart point, in the viewer's time zone. Date-only keys ("2026-09-21") are UTC days, labelled by
 * `dayLabelTime`; timestamps keep the viewer's local clock.
 */
export function formatChartPointLabel(value: string, range?: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  if (range === "1D" || value.includes("T")) {
    return formatDate(date, LOCAL_TIME)
  }
  const at = dayLabelTime(date.getTime())
  if (range === "1Y" || range === "ALL") {
    return formatDate(at, LOCAL_SHORT_MONTH)
  }
  return formatDate(at, LOCAL_DAY)
}

/** Tooltip + headline value formatting. */
export function formatChartValue(format: ChartValueFormat, value: number): string {
  switch (format) {
    case "percent":
      return `${unsignedZero(value, 2)}%`
    case "ratio":
      // A plain unitless ratio (e.g. a health factor 1.60). Not a currency, not a
      // percent — rendered with an "x" suffix so it reads as a multiple.
      return `${unsignedZero(value, 2)}×`
    case "usdCompact":
      return formatCompactUsd(value)
    case "price":
    case "usd":
    default: {
      const active = toActive(value)
      const { symbol, zeroDecimal } = getActiveCurrency()
      // A currency without cents shows none (S7-98: "Rp1,234,567.00"); a unit price keeps them.
      // A price under a cent keeps its first three figures ("$0.00000812"): with two decimals every point read "$0.00".
      const small = format === "price" && active !== 0 && Math.abs(active) < 0.01 ? Math.min(12, 2 - Math.floor(Math.log10(Math.abs(active)))) : null
      const digits = small ?? (zeroDecimal && format !== "price" ? 0 : 2)
      const body = formatNumber(Math.abs(active), { minimumFractionDigits: digits, maximumFractionDigits: digits })
      return `${signOf(active, body)}${symbol}${body}`
    }
  }
}

/** Y-axis tick formatting (shorter than the headline). */
export function formatChartAxis(format: ChartValueFormat, value: number): string {
  switch (format) {
    case "percent":
      return `${unsignedZero(value, value >= 10 ? 0 : 1)}%`
    case "ratio":
      return unsignedZero(value, value >= 10 ? 0 : 1)
    case "usdCompact":
      return formatCompactAxis(value)
    case "price":
    case "usd":
    default: {
      const active = toActive(value)
      const body = formatNumber(Math.round(Math.abs(active)), { maximumFractionDigits: 0 })
      return `${signOf(active, body)}${getActiveCurrency().symbol}${body}`
    }
  }
}
