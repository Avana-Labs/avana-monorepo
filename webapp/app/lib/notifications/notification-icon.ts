import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke } from "@/app/lib/markets/filters"
import { getTokenIconMeta } from "@/app/lib/token-icons"

/**
 * The one mapping from a notification to its icon, shared by the header bell's panel and Portfolio 2's For you, so a
 * notification looks the same everywhere and like its Activity row: the token it is about, the two tokens of a pool,
 * a Loop or a swap, the venue's logo for a venue-wide health alert, or the AVA mark for Rewards. Every symbol renders
 * with `TokenIcon`, as Activity and the market lists draw tokens.
 *
 * A notification names its tokens in its body ("USDT · $1,000.00", "AAVE / GHO · 1.5×", "2,500 USDC → 2,497.10 USDT",
 * "Uniswap v3 Stable LPs · 1.20"), which is where they are read from. A body that names none (a sentence) gets no
 * symbols, and the caller shows the category's glyph instead.
 */

export type NotificationIconBadge = "warning" | "danger"

export type NotificationIcon = {
  /** No symbol, one token, or a pair (pool, Loop, swap) drawn overlapping. */
  symbols: readonly [] | readonly [string] | readonly [string, string]
  /** Health alerts and failures keep a status badge on the icon: amber for low health, red for risk and failures. */
  badge: NotificationIconBadge | null
}

export type NotificationIconInput = { kind: string; category: string; body: string }

/** Rewards pay AVA, the symbol Activity draws for a Rewards row. */
export const REWARDS_ICON_SYMBOL = "AVA"

const WARNING_KINDS = new Set(["health"])
const DANGER_KINDS = new Set(["liquidation-risk", "liquidation", "liquidated", "tx-failed"])

/** A symbol the app has a real icon for; anything else is a word, not a token. */
function iconSymbol(word: string): string | null {
  const symbol = word.trim()
  if (!/^[A-Za-z][A-Za-z0-9.+-]*$/.test(symbol)) return null
  return getTokenIconMeta(symbol).iconUrl ? symbol : null
}

/**
 * A venue's logo as a token symbol: the venue list's logo file names the token whose mark it is (uni.png is UNI's),
 * so TokenIcon draws the same file the venue list shows.
 */
function venueLogoSymbol(label: string): string | null {
  // Only a label that starts with a venue's DEX name ("Uniswap v3 Stable LPs"), so a sentence that merely contains
  // "uni" never reads as Uniswap.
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
