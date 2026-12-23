import { formatNumber } from "@/app/lib/currency/format"
import { toPlainDigits } from "@/app/lib/currency/locale-digits"

const FIGURE = /^(\$)?(-?[\d,]+(?:\.\d+)?)([KMB])?(?:\s+([A-Za-z][\w.]*))?(?:\s*\(.*\))?$/
const SCALE: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 }

type Figure = { usd: boolean; amount: number; symbol: string | null }

function parseFigure(text: string): Figure | null {
  // The figures are written in the viewer's digits ("25.990,00 GHO" in German): read them back as plain digits first.
  const match = FIGURE.exec(toPlainDigits(text.trim()))
  if (!match) return null
  const amount = Number(match[2].replace(/,/g, "")) * (match[3] ? SCALE[match[3]] : 1)
  if (!Number.isFinite(amount)) return null
  return { usd: Boolean(match[1]), amount, symbol: match[4] ?? null }
}

/**
 * A figure in one short piece: 10,000 and up as 26.00K, 1.23M, 12.50M; below, 2 decimals ("912.50"). Rounded, as every
 * figure in the app (R1#10, 23 Dec 2026: a Max deposit of 24,975.02 read "0 → 24.97K" beside its 24,975.02).
 */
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

/**
 * A before → after pair on one line, even at 375 px with 8-figure values (Josue, 18 Dec): every figure compact, a token
 * row's symbol once at the end ("25.99K → 26.99K GHO") with no "($…)", a dollar row in dollars ("$35.69K → $30.71K").
 * Anything else (a health factor, a percent, a leverage) is left as it reads.
 */
export function compactBeforeAfter(before: string, after: string): { before: string; after: string } {
  const a = parseFigure(before)
  const b = parseFigure(after)
  if (!a || !b || a.usd !== b.usd || a.symbol !== b.symbol || (!a.usd && !a.symbol)) return { before, after }
  // Compact figures that misstate the change ("20.00K → 19.99K GHO" for a 1 GHO deposit) give way to whole ones
  // ("20,000 → 19,998.99 GHO"): the change is what the row is for.
  const compactChange = Math.abs(parseFigure(compactFigure(a.amount))!.amount - parseFigure(compactFigure(b.amount))!.amount)
  const change = Math.abs(a.amount - b.amount)
  const misstated = Math.abs(compactChange - change) > change * 0.5
  const whole = (amount: number) => formatNumber(Math.round(amount * 100) / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const show = (figure: Figure) => `${figure.usd ? "$" : ""}${misstated ? whole(figure.amount) : compactFigure(figure.amount)}`
  return { before: show(a), after: `${show(b)}${b.symbol ? ` ${b.symbol}` : ""}` }
}
