import { fixedDigits, formatDate } from "@/app/lib/format"
import type { ChartValueFormat } from "./types"
import { compactUnit } from "@/app/lib/compact-unit"
import { getActiveCurrency, toActive } from "@/app/lib/currency/active-rate"
import { formatNumber } from "@/app/lib/currency/format"

/** Sign prefix that belongs BEFORE the currency symbol ("-$1.50K", not "$-1.50K"). */
function signOf(value: number): string {
  return value < 0 ? "-" : ""
}

function formatCompactUsd(value: number): string {
  const { symbol, zeroDecimal } = getActiveCurrency()
  value = toActive(value)
  const sign = signOf(value)
  const abs = Math.abs(value)
  const unit = compactUnit(abs, 2)
  if (unit) return `${sign}${symbol}${fixedDigits(abs / unit.divisor, 2)}${unit.suffix}`
  return `${sign}${symbol}${fixedDigits(abs, zeroDecimal ? 0 : 2)}`
}

function formatCompactAxis(value: number): string {
  const { symbol } = getActiveCurrency()
  value = toActive(value)
  const sign = signOf(value)
  const abs = Math.abs(value)
  const unit = compactUnit(abs, 1)
  if (unit) return `${sign}${symbol}${fixedDigits(abs / unit.divisor, 1)}${unit.suffix}`
  return `${sign}${symbol}${Math.round(abs)}`
}

// In the app's language (formatDate): "3:05 PM", "Dec 26", "Dec 16" in English; "15:05", "déc. 26", "16 déc." in French.
const LOCAL_TIME = { hour: "numeric", minute: "2-digit" } as const
const UTC_SHORT_MONTH = { month: "short", year: "2-digit", timeZone: "UTC" } as const
const UTC_DAY = { month: "short", day: "numeric", timeZone: "UTC" } as const

/**
 * Label for a chart point. Date-only keys ("2026-09-21") are UTC days, so they are formatted in
 * UTC: formatting them in the viewer's zone put every point a day early west of UTC (and a
 * 1st-of-month point in the previous month). Timestamps keep the viewer's local clock.
 */
export function formatChartPointLabel(value: string, range?: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  if (range === "1D" || value.includes("T")) {
    return formatDate(date, LOCAL_TIME)
  }
  if (range === "1Y" || range === "ALL") {
    return formatDate(date, UTC_SHORT_MONTH)
  }
  return formatDate(date, UTC_DAY)
}

/** Tooltip + headline value formatting. */
export function formatChartValue(format: ChartValueFormat, value: number): string {
  switch (format) {
    case "percent":
      return `${fixedDigits(value, 2)}%`
    case "ratio":
      // A plain unitless ratio (e.g. a health factor 1.60). Not a currency, not a
      // percent — rendered with an "x" suffix so it reads as a multiple.
      return `${fixedDigits(value, 2)}x`
    case "usdCompact":
      return formatCompactUsd(value)
    case "price":
    case "usd":
    default: {
      const active = toActive(value)
      const { symbol, zeroDecimal } = getActiveCurrency()
      // A currency without cents shows none (S7-98: "Rp1,234,567.00"); a unit price keeps them.
      const digits = zeroDecimal && format !== "price" ? 0 : 2
      return `${signOf(active)}${symbol}${formatNumber(Math.abs(active), { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
    }
  }
}

/** Y-axis tick formatting (shorter than the headline). */
export function formatChartAxis(format: ChartValueFormat, value: number): string {
  switch (format) {
    case "percent":
      return `${fixedDigits(value, value >= 10 ? 0 : 1)}%`
    case "ratio":
      return fixedDigits(value, value >= 10 ? 0 : 1)
    case "usdCompact":
      return formatCompactAxis(value)
    case "price":
    case "usd":
    default: {
      const active = toActive(value)
      return `${signOf(active)}${getActiveCurrency().symbol}${formatNumber(Math.round(Math.abs(active)), { maximumFractionDigits: 0 })}`
    }
  }
}
