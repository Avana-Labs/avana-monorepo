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

/**
 * A plain number of four or more digits as an amount ("5000000" → "5,000,000", with " DAI" when `unit` is given);
 * any other value unchanged.
 */
export function formatPlainAmount(value: string, unit?: string | null): string {
  const trimmed = value.trim()
  if (!/^\d{4,}(\.\d+)?$/.test(trimmed)) return value
  const amount = Number(trimmed)
  if (!Number.isFinite(amount)) return value
  const grouped = amount.toLocaleString("en-US", { maximumFractionDigits: 2 })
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
