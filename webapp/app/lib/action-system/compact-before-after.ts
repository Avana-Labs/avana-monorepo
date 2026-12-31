import { formatNumber } from "@/app/lib/currency/format"
import { toPlainDigits } from "@/app/lib/currency/locale-digits"

const FIGURE = /^(\$)?(-?[\d,]+(?:\.(\d+))?)([KMB])?(?:\s+([A-Za-z][\w.]*))?(?:\s*\(.*\))?$/
const SCALE: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 }
/** A token figure keeps the decimals it was written with, 2 to 6: "0.0123 WBTC" must not read "0.01". */
const MAX_TOKEN_DECIMALS = 6
const NONE_HELD = "—"

type Figure = { usd: boolean; amount: number; symbol: string | null; decimals: number }

function parseFigure(text: string): Figure | null {
  const match = FIGURE.exec(toPlainDigits(text.trim()))
  if (!match) return null
  const amount = Number(match[2].replace(/,/g, "")) * (match[4] ? SCALE[match[4]] : 1)
  if (!Number.isFinite(amount)) return null
  // A compact figure ("24.98K") says nothing of the token's decimals.
  const decimals = match[4] ? 2 : (match[3]?.length ?? 0)
  return { usd: Boolean(match[1]), amount, symbol: match[5] ?? null, decimals }
}

/** A figure in one short piece: 10,000 and up as 26.00K, 1.23M, 12.50M; below, 2 decimals ("912.50"). */
export function compactFigure(amount: number): string {
  const abs = Math.abs(amount)
  const sign = amount < 0 ? "-" : ""
  for (const [suffix, scale] of [["B", 1e9], ["M", 1e6], ["K", 1e3]] as const) {
    // 999,995 rounds up into the next unit: it reads 1.00M, never 1,000.00K.
    if (abs >= Math.max(scale, 10_000) || (scale >= 1e6 && Math.round(abs / (scale / 100)) >= 100)) {
      const rounded = Math.round((abs / scale) * 100) / 100
      return `${sign}${formatNumber(rounded, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${suffix}`
    }
  }
  return `${sign}${formatNumber(Math.round(abs * 100) / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Dollars to the cent, a token in its decimals (2 to 6, the more precise side's), grouped in the viewer's locale; a token row's symbol once at the end ("25,997.04 → 26,997.04 GHO") with no "($…)". */
export function compactBeforeAfter(before: string, after: string): { before: string; after: string } {
  const b = parseFigure(after)
  // Nothing held before: "—", then the figure alone ("— → 0.05 cbBTC").
  if (before.trim() === NONE_HELD && b && (b.usd || b.symbol)) {
    const decimals = b.usd ? 2 : Math.min(MAX_TOKEN_DECIMALS, Math.max(2, b.decimals))
    const figure = formatNumber(b.amount, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    return { before: NONE_HELD, after: `${b.usd ? "$" : ""}${figure}${b.symbol ? ` ${b.symbol}` : ""}` }
  }
  const a = parseFigure(before)
  if (!a || !b || a.usd !== b.usd || a.symbol !== b.symbol || (!a.usd && !a.symbol)) return { before, after }
  const decimals = a.usd ? 2 : Math.min(MAX_TOKEN_DECIMALS, Math.max(2, a.decimals, b.decimals))
  const full = (figure: Figure) =>
    `${figure.usd ? "$" : ""}${formatNumber(figure.amount, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`
  return { before: full(a), after: `${full(b)}${b.symbol ? ` ${b.symbol}` : ""}` }
}
