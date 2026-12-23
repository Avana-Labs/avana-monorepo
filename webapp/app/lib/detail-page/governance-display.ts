import { formatNumber } from "@/app/lib/currency/format"
import { plainFigure } from "@/app/lib/currency/locale-digits"

/**
 * How Governance Activity shows the values services/convex records: reserve flags as words ("borrowable" reads
 * "Borrowable"), plain token amounts grouped like the other amounts ("5000000" reads "5,000,000 DAI"), and dates that
 * never run ahead of today.
 */

/** The reserve flags a "Reserve status" change lists ("active", or "paused, frozen, borrowable"), as copy keys. */
const RESERVE_FLAGS: Readonly<Record<string, string>> = {
  active: "Active",
  paused: "Paused",
  frozen: "Frozen",
  borrowable: "Borrowable",
}

/** The copy keys of a reserve status value ("paused, borrowable" → ["Paused", "Borrowable"]); null for any other value. */
export function reserveStatusKeys(value: string): string[] | null {
  const flags = value.split(",").map((flag) => flag.trim().toLowerCase())
  if (flags.length === 0 || flags.some((flag) => !RESERVE_FLAGS[flag])) return null
  return flags.map((flag) => RESERVE_FLAGS[flag]!)
}

/** A cap parameter: its value is a token amount. */
export function isCapParameter(parameter: string): boolean {
  return /\b(cap|capacity)\b/i.test(parameter)
}

/** Aave V4's "no cap" value (type(uint40).max whole tokens), which Convex records as a plain number. */
const MAX_SPOKE_CAP = "1099511627775"

/** A cap at Aave V4's maximum: shown as "Unlimited", as the Deposit capacity row reads, never the raw 2^40 − 1. */
export function isUnlimitedCap(parameter: string | undefined, value: string): boolean {
  return !!parameter && isCapParameter(parameter) && plainFigure(value.trim()).split(/\s/)[0] === MAX_SPOKE_CAP
}

/**
 * A plain number of four or more digits as an amount ("5000000" → "5,000,000", with " DAI" when `unit` is given);
 * any other value unchanged.
 */
export function formatPlainAmount(value: string, unit?: string | null): string {
  const trimmed = value.trim()
  if (!/^\d{4,}(\.\d+)?$/.test(trimmed)) return value
  const amount = Number(trimmed)
  if (!Number.isFinite(amount)) return value
  const grouped = formatNumber(amount, { maximumFractionDigits: 2 })
  return unit ? `${grouped} ${unit}` : grouped
}

/**
 * A changelog date (YYYY-MM-DD) shown no later than today. A local chain's clock can run ahead of real time, so a
 * block stamped next week reads as today rather than a date that has not happened.
 */
export function changelogDate(date: string, nowMs: number = Date.now()): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(nowMs)) return date
  const today = new Date(nowMs).toISOString().slice(0, 10)
  return date > today ? today : date
}

/**
 * A changelog date for the Governance Activity table (D7): short and on one line, in the page's language, "Apr 1, 2026",
 * or "Jan 4" in the current year. Clamped to today as `changelogDate`; any other text ("Updated") comes back as is.
 */
export function formatChangelogDate(date: string, locale: string, nowMs: number = Date.now()): string {
  const day = changelogDate(date, nowMs)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day
  const at = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(at.getTime())) return day
  const sameYear = Number.isFinite(nowMs) && new Date(nowMs).getUTCFullYear() === at.getUTCFullYear()
  try {
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
      timeZone: "UTC",
    }).format(at)
  } catch {
    return day
  }
}

const COLLATERAL_ONLY_PARAMETER = /^(max ltv|collateral risk|collateral factor|liquidation (bonus|penalty|threshold)|pledge capacity)$/i

/** An asset page's changes: its own, without a collateral's Max LTV, collateral risk or liquidation terms (23 Dec review). */
export function ownChanges<T extends { parameter: string }>(changelog: readonly T[]): T[] {
  return changelog.filter((entry) => !COLLATERAL_ONLY_PARAMETER.test(entry.parameter.trim()))
}

/** One row per change: two bands' reserves of one token state the same change twice ("Max LTV — → 85%, 3 Dec"). */
export function uniqueChanges<T extends { parameter: string; previous: string; current: string; date: string }>(changelog: readonly T[]): T[] {
  const seen = new Set<string>()
  return changelog.filter((entry) => {
    const key = [entry.parameter, entry.previous, entry.current, entry.date].join("|")
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Governance Activity's "Collateral risk" changes on the page's premium scale: the captured changes read "5.00%" while
 * the Risk Module's premium is 25.00% of the rate (22 Dec QA). The latest change ends on `premiumPct` and every
 * earlier figure moves by the same ratio; without a premium, or a figure to scale, the changes are kept as they are.
 * The latest is by time (`at`), then date, then list order (newest first): two changes on 22 Dec picked either one by
 * the date alone. Only the Sandbox's captured figures need this: a test network's changes are the chain's own, on the
 * premium's scale already, and the page passes no premium for them (23 Dec).
 */
export function rescaleCollateralRiskChanges<T extends { parameter: string; previous: string; current: string; date: string; at?: number }>(
  changelog: readonly T[],
  premiumPct: number | null | undefined,
): T[] {
  const isRisk = (entry: T) => /^collateral risk$/i.test(entry.parameter.trim())
  const pct = (value: string) => {
    const match = /^(-?\d+(?:\.\d+)?)%$/.exec(value.trim())
    return match ? Number(match[1]) : null
  }
  if (premiumPct == null || !Number.isFinite(premiumPct) || premiumPct <= 0) return [...changelog]
  const latest = changelog
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => isRisk(entry) && pct(entry.current) != null)
    .sort((a, b) => (b.entry.at ?? 0) - (a.entry.at ?? 0) || b.entry.date.localeCompare(a.entry.date) || a.index - b.index)[0]?.entry
  const latestPct = latest ? pct(latest.current) : null
  if (!latestPct || latestPct <= 0) return [...changelog]
  const ratio = premiumPct / latestPct
  const scaled = (value: string) => {
    const figure = pct(value)
    return figure == null ? value : `${(figure * ratio).toFixed(2)}%`
  }
  return changelog.map((entry) =>
    isRisk(entry) ? { ...entry, previous: scaled(entry.previous), current: scaled(entry.current) } : entry,
  )
}

/** The Risk Module's one premium (percent) for Governance Activity's scale; null for a range or no assessment. */
export function collateralRiskPctOf(risk: { premiumBps: number; premiumMaxBps?: number } | null | undefined): number | null {
  if (!risk || risk.premiumMaxBps != null || !Number.isFinite(risk.premiumBps)) return null
  return risk.premiumBps / 100
}
