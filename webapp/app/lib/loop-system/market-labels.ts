import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"

function displaySymbol(symbol: string) {
  // A pool pair ("USDC / USDT") keeps its separator; each leg gets its display ticker.
  return symbol
    .split("/")
    .map((part) => formatTokenDisplaySymbol(part))
    .join(" / ")
}

/** Short pair label (e.g. "USDC / GHO"). */
export function formatLoopPairLabel(collateralSymbol: string, borrowSymbol: string) {
  return `${displaySymbol(collateralSymbol)} / ${displaySymbol(borrowSymbol)}`
}

const LOOP_SUPPLY_VERB = "Supply" as const
const LOOP_BORROW_VERB = "Borrow" as const
const LOOP_SUPPLY_LABEL = "Supply {collateral}" as const
const LOOP_BORROW_LABEL = "Borrow {borrow}" as const

export function formatLoopSupplyLabel(collateralSymbol: string) {
  return `${LOOP_SUPPLY_VERB} ${displaySymbol(collateralSymbol)}`
}

export function formatLoopBorrowLabel(borrowSymbol: string) {
  return `${LOOP_BORROW_VERB} ${displaySymbol(borrowSymbol)}`
}

/**
 * The pool and debt roles behind a Loop market id. Market ids are slugs services/convex assigns
 * (`<pool>-<token0>-<token1>-<debt>` style); a resolver from the loaded markets wins when given.
 */
export function getLoopActivityMarketSymbols(
  marketId?: string,
  resolve?: (id: string) => { pairLabel: string; debtSymbol: string } | null,
) {
  if (!marketId) return null
  const normalizedId = marketId.trim().toLowerCase()
  const market = resolve?.(normalizedId)
  if (market) return { collateralSymbol: market.pairLabel, borrowSymbol: market.debtSymbol }
  const parts = normalizedId.split(/[-_:]/).filter(Boolean)
  if (parts.length < 2) return null
  return { collateralSymbol: parts[0]!, borrowSymbol: parts[parts.length - 1]! }
}

export function formatLoopActivityMarketLabel(
  marketId?: string,
  resolve?: (id: string) => { pairLabel: string; debtSymbol: string } | null,
) {
  const symbols = getLoopActivityMarketSymbols(marketId, resolve)
  return symbols ? formatLoopPairLabel(symbols.collateralSymbol, symbols.borrowSymbol) : "Loop"
}

function translateLoopRoleLabel(
  t: (key: string) => string,
  phraseKey: string,
  verbKey: string,
  placeholder: string,
  symbol: string,
) {
  const phrase = t(phraseKey)
  if (phrase !== phraseKey && phrase.includes(placeholder)) {
    return phrase.replace(placeholder, symbol)
  }
  return `${t(verbKey)} ${symbol}`
}

export function translateLoopSupplyLabel(t: (key: string) => string, collateralSymbol: string) {
  return translateLoopRoleLabel(t, LOOP_SUPPLY_LABEL, LOOP_SUPPLY_VERB, "{collateral}", displaySymbol(collateralSymbol))
}

export function translateLoopBorrowLabel(t: (key: string) => string, borrowSymbol: string) {
  return translateLoopRoleLabel(t, LOOP_BORROW_LABEL, LOOP_BORROW_VERB, "{borrow}", displaySymbol(borrowSymbol))
}

/** "Full range", "Custom ±1.0%" or, for an uneven band, "Custom −65.5% / +190.0%". */
export function translateLoopRangeLabel(
  t: (key: string) => string,
  range: { kind: "full" | "custom"; lowerPct: number; upperPct: number },
) {
  if (range.kind === "full") return t("Full range")
  const low = range.lowerPct.toFixed(1)
  const high = range.upperPct.toFixed(1)
  return low === high
    ? t("Custom ±{pct}%").replace("{pct}", low)
    : t("Custom −{low}% / +{high}%").replace("{low}", low).replace("{high}", high)
}

/** The market's title: the pool and the debt it borrows ("USDC / USDT · Borrow USDC"). */
export function translateLoopMarketTitle(t: (key: string) => string, pairLabel: string, debtSymbol: string) {
  return `${displaySymbol(pairLabel)} · ${translateLoopBorrowLabel(t, debtSymbol)}`
}

export function translateLoopMarketLabel(t: (key: string) => string, collateralSymbol: string, borrowSymbol: string) {
  return `${translateLoopSupplyLabel(t, collateralSymbol)} · ${translateLoopBorrowLabel(t, borrowSymbol)}`
}
