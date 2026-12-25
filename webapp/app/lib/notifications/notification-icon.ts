import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke } from "@/app/lib/markets/filters"
import { getTokenIconMeta } from "@/app/lib/token-icons"

export type NotificationIconBadge = "warning" | "danger"

export type NotificationIcon = {
  symbols: readonly [] | readonly [string] | readonly [string, string]
  badge: NotificationIconBadge | null
}

export type NotificationIconInput = { kind: string; category: string; body: string }

export const REWARDS_ICON_SYMBOL = "AVA"

const WARNING_KINDS = new Set(["health"])
const DANGER_KINDS = new Set(["liquidation-risk", "liquidation", "liquidated", "tx-failed"])

function iconSymbol(word: string): string | null {
  const symbol = word.trim()
  if (!/^[A-Za-z][A-Za-z0-9.+-]*$/.test(symbol)) return null
  return getTokenIconMeta(symbol).iconUrl ? symbol : null
}

function venueLogoSymbol(label: string): string | null {
  // Only a label that starts with a venue's DEX name ("Uniswap v3 Stable LPs"), so a sentence that merely contains "uni" never reads as Uniswap.
  const dex = label.split(/\s+/)[0]?.toLowerCase() ?? ""
  if (!BORROW_MARKET_OPTIONS.some((option) => option.label.split(/\s+/)[0]!.toLowerCase() === dex)) return null
  const venue = borrowMarketForSpoke(label)
  const src = venue ? BORROW_MARKET_OPTIONS.find((option) => option.id === venue)?.iconSrc : undefined
  const file = src?.match(/\/([^/]+)\.png$/)?.[1]
  return file ? iconSymbol(file.toUpperCase()) : null
}

function symbolsOf(segment: string): NotificationIcon["symbols"] | null {
  const swap = /^[\d.,]+\s+(\S+)\s+→\s+[\d.,]+\s+(\S+)$/.exec(segment)
  const pair = swap ?? /^([^\s/]+)\s*\/\s*([^\s/]+)$/.exec(segment)
  if (pair) {
    const first = iconSymbol(pair[1]!)
    const second = iconSymbol(pair[2]!)
    return first && second ? [first, second] : null
  }
  const single = iconSymbol(segment) ?? iconSymbol(/^[\d.,]+\s+(\S+)$/.exec(segment)?.[1] ?? "")
  if (single) return [single]
  const venue = venueLogoSymbol(segment)
  return venue ? [venue] : null
}

export function resolveNotificationIcon(row: NotificationIconInput): NotificationIcon {
  const badge = WARNING_KINDS.has(row.kind) ? "warning" : DANGER_KINDS.has(row.kind) ? "danger" : null
  if (row.category === "rewards") return { symbols: [REWARDS_ICON_SYMBOL], badge }
  for (const segment of row.body.split(" · ")) {
    const symbols = symbolsOf(segment.trim())
    if (symbols) return { symbols, badge }
  }
  return { symbols: [], badge }
}
