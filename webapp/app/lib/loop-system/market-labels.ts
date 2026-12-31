import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"

function displaySymbol(symbol: string) {
  return symbol
    .split("/")
    .map((part) => formatTokenDisplaySymbol(part))
    .join(" / ")
}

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
  return symbols ? formatLoopPairLabel(symbols.collateralSymbol, symbols.borrowSymbol) : "Leverage"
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

// Arabic, Hebrew, Persian and Urdu letters: a title in a right-to-left language.
const RTL_LETTERS = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/

export function translateLoopMarketTitle(t: (key: string) => string, pairLabel: string, debtSymbol: string) {
  const borrow = translateLoopBorrowLabel(t, debtSymbol)
  if (!RTL_LETTERS.test(borrow)) return `${displaySymbol(pairLabel)} · ${borrow}`
  // Right to left, the pair and the symbol are each held left to right on their own (U+2066…U+2069), so the title
  // reads pair, then "borrow USDT", and never runs "USDC / USDT · USDT" together as one left-to-right stretch.
  const held = (text: string) => `\u2066${text}\u2069`
  const symbol = displaySymbol(debtSymbol)
  return `${held(displaySymbol(pairLabel))} · ${borrow.replace(symbol, held(symbol))}`
}

export function translateLoopMarketLabel(t: (key: string) => string, collateralSymbol: string, borrowSymbol: string) {
  return `${translateLoopSupplyLabel(t, collateralSymbol)} · ${translateLoopBorrowLabel(t, borrowSymbol)}`
}
