import { fixedDigits, formatDate } from "@/app/lib/format"
import type { ChartValueFormat } from "./types"
import { compactUnit } from "@/app/lib/compact-unit"
import { getActiveCurrency, toActive } from "@/app/lib/currency/active-rate"
import { formatNumber } from "@/app/lib/currency/format"
import { bidiFigure } from "@/app/lib/currency/locale-digits"

/** Sign prefix that belongs BEFORE the currency symbol ("-$1.50K", not "$-1.50K"). */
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

const LOCAL_TIME = { hour: "numeric", minute: "2-digit" } as const
const LOCAL_SHORT_MONTH = { month: "short", year: "2-digit" } as const
const LOCAL_DAY = { month: "short", day: "numeric" } as const

const HALF_DAY_MS = 43_200_000

/** The moment a UTC day's point is labelled by, in the viewer's zone: the day's noon (UTC), which is the same calendar day from UTC−11 to UTC+11 (its midnight put every point a day early west of UTC, and a 1st-of-month point in the previous month), and never later than now: today's UTC day, open since 7 PM in New York, read as the next day's date there in the evening. */
export function dayLabelTime(dayStartMs: number, nowMs = Date.now()): number {
  return Math.min(dayStartMs + HALF_DAY_MS, nowMs)
}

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

export function formatChartValue(format: ChartValueFormat, value: number): string {
  switch (format) {
    case "percent":
      return `${unsignedZero(value, 2)}%`
    case "ratio":
      // A plain unitless ratio (e.g. a health factor 1.60).
      return bidiFigure(`${unsignedZero(value, 2)}×`)
    case "usdCompact":
      return formatCompactUsd(value)
    case "price":
    case "usd":
    default: {
      const active = toActive(value)
      const { symbol, zeroDecimal } = getActiveCurrency()
      // A currency without cents shows none ("Rp1,234,567.00"); a unit price keeps them.
      const small = format === "price" && active !== 0 && Math.abs(active) < 0.01 ? Math.min(12, 2 - Math.floor(Math.log10(Math.abs(active)))) : null
      const digits = small ?? (zeroDecimal && format !== "price" ? 0 : 2)
      const body = formatNumber(Math.abs(active), { minimumFractionDigits: digits, maximumFractionDigits: digits })
      return `${signOf(active, body)}${symbol}${body}`
    }
  }
}

/** Decimals for a percent or ratio tick: none from 10 up, one below. On an axis that crosses 10, every tick takes the same count ("38% … 5%", never "38% … 5.4%"), whole numbers unless two ticks would then read the same. */
function axisDigits(value: number, ticks?: readonly number[]): number {
  if (!ticks?.length) return value >= 10 ? 0 : 1
  if (ticks.every((tick) => tick >= 10)) return 0
  if (ticks.every((tick) => tick < 10)) return 1
  return new Set(ticks.map((tick) => unsignedZero(tick, 0))).size === ticks.length ? 0 : 1
}

export function formatChartAxis(format: ChartValueFormat, value: number, ticks?: readonly number[]): string {
  switch (format) {
    case "percent":
      return `${unsignedZero(value, axisDigits(value, ticks))}%`
    case "ratio":
      return unsignedZero(value, axisDigits(value, ticks))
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
