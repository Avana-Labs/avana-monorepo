import { formatNumber } from "@/app/lib/currency/format"
import { compactUnit } from "@/app/lib/compact-unit"
import type { DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"
import { canonicalPriceUsd } from "@/app/lib/prices/canonical"
import { formatTokenAmount } from "@/app/lib/format"
import { plainFigure } from "@/app/lib/currency/locale-digits"

/**
 * Format a token quantity for transaction and holder tables. With the token's USD price, every amount of that token
 * shows the same decimals, enough for about a cent of value: two for a dollar token ("163.10", "54.13", "28.98 DAI"),
 * up to four for a dear one ("1.0086 WETH"). Without a price, the shared token formatter's precision.
 */
/**
 * A token amount short enough for a narrow column (Portfolio's Activity rail): two decimals under 1 ("0.96"), else at
 * most three significant digits ("12.4", "1.5K", "25.4K"). A positive amount under a cent reads "<0.01".
 */
export function formatCompactTokenAmount(value: number): string {
  if (!Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  if (abs === 0) return "0"
  if (abs < 0.01) return "<0.01"
  if (abs < 1) return formatNumber(abs, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const unit = compactUnit(abs, 1)
  if (unit) return `${formatNumber(abs / unit.divisor, { maximumSignificantDigits: 3 })}${unit.suffix}`
  return formatNumber(abs, { maximumSignificantDigits: 3 })
}

export function formatDetailTokenAmount(value: number, _priceUsd?: number): string {
  // An amount with no price to derive it from is unknown, not 0.
  if (!Number.isFinite(value)) return "—"
  // Two decimals, as every token amount on the app ("11,714.10", "21.54 ETH"); under a hundredth it reads as under it
  // ("<0.01"), never at six places ("0.009999 USDC" in Top Depositors, 23 Dec).
  const abs = Math.abs(value)
  if (abs > 0 && abs < 0.01) return `<${formatNumber(0.01, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return formatTokenAmount(abs)
}

/** A plain amount a feed sends ("28.98213", "+1200.0000") at the tables' precision; any other label unchanged. */
export function normalizeDetailTokenAmount(label: string, priceUsd?: number): string {
  const match = plainFigure(label.trim()).match(/^[+-]?([\d,]+(?:\.\d+)?)$/)
  if (!match) return label
  const amount = Number(match[1]!.replace(/,/g, ""))
  return Number.isFinite(amount) ? formatDetailTokenAmount(amount, priceUsd) : label
}

const COMPACT_USD_RE = /^(<?)([+-]?)\$([\d,]+(?:\.\d+)?)([BMK]?)$/

/** Parse a compact USD label (e.g. "$37.50K", "-$1.2K") back to a USD number. */
export function parseCompactUsdLabel(label: string): number | null {
  const trimmed = plainFigure(label.trim()).replace(/^\+/, "")
  const match = COMPACT_USD_RE.exec(trimmed)
  if (!match) return null
  const [, lessThan, sign, digits, suffix] = match
  if (lessThan) return null
  const multiplier = suffix === "B" ? 1_000_000_000 : suffix === "M" ? 1_000_000 : suffix === "K" ? 1_000 : 1
  const usd = Number(digits.replace(/,/g, "")) * multiplier
  if (!Number.isFinite(usd)) return null
  return sign === "-" ? -usd : usd
}

function compactUsdDigits(label: string): string {
  return plainFigure(label).replace(/^\$/, "").replace(/,/g, "").trim()
}

/** True when tokenAmountLabel is just the USD compact string without "$". */
export function isUsdMirroredTokenLabel(row: DetailTransactionRow): boolean {
  if (!row.tokenAmountLabel || !row.amountLabel.startsWith("$")) return false
  return compactUsdDigits(row.amountLabel) === plainFigure(row.tokenAmountLabel).replace(/,/g, "").trim()
}

export type TransactionPriceContext = {
  /** Frozen seed price for bootstrapping token qty from historical USD. */
  seedPriceUsd?: number
  /** Live oracle price for USD valuation at render time. */
  getLivePriceUsd?: (symbol: string) => number | undefined
  /** Pool constituent weight split when bootstrapping paired amounts (defaults 0.5/0.5). */
  token0Weight?: number
  token1Weight?: number
}

/**
 * Price used to turn a recorded USD amount into a token quantity: the override, else the live price, else NaN (no
 * price: the quantity is unknown and shows "—").
 */
export function seedPriceUsdForSymbol(symbol: string, seedOverride?: number): number {
  if (seedOverride != null && seedOverride > 0) return seedOverride
  return canonicalPriceUsd(symbol) ?? Number.NaN
}

function livePriceUsdForSymbol(symbol: string, ctx?: TransactionPriceContext): number {
  const live = ctx?.getLivePriceUsd?.(symbol)
  if (live != null && live > 0) return live
  return canonicalPriceUsd(symbol) ?? seedPriceUsdForSymbol(symbol)
}

function parseTokenQuantity(label: string): number | null {
  const trimmed = plainFigure(label).replace(/,/g, "").trim()
  if (!trimmed || trimmed === "—") return null
  const match = /^(-?)(\d+(?:\.\d+)?)([KMB])?$/i.exec(trimmed)
  if (!match) {
    const qty = Number(trimmed)
    return Number.isFinite(qty) ? qty : null
  }
  const suffix = match[3]?.toUpperCase()
  const multiplier = suffix === "B" ? 1_000_000_000 : suffix === "M" ? 1_000_000 : suffix === "K" ? 1_000 : 1
  const qty = Number(match[2]) * multiplier
  if (!Number.isFinite(qty)) return null
  return match[1] === "-" ? -qty : qty
}

function isPairedPoolRow(row: DetailTransactionRow): boolean {
  const t0 = row.token0AmountLabel
  const t1 = row.token1AmountLabel
  if (t0 && t1 && t0 !== "—" && t1 !== "—") return true
  return Boolean(row.tokenSymbolSecondary && row.tokenAmountLabel?.includes("/"))
}

function signedUsdValue(usd: number, row: DetailTransactionRow): number {
  const negative = row.amountLabel.trim().startsWith("-")
  return negative ? -Math.abs(usd) : Math.abs(usd)
}

export function tokenAmountFromUsd(usd: number, symbol: string, seedPriceOverride?: number): string {
  const price = seedPriceUsdForSymbol(symbol, seedPriceOverride)
  return formatDetailTokenAmount(Math.abs(usd) / price, price)
}

function usdValueFromTokenAmount(
  tokenAmountLabel: string,
  symbol: string,
  ctx?: TransactionPriceContext,
): number | null {
  const qty = parseTokenQuantity(tokenAmountLabel)
  if (qty == null) return null
  const usd = qty * livePriceUsdForSymbol(symbol, ctx)
  return Number.isFinite(usd) ? usd : null
}

export function resolveTransactionTokenDisplay(
  row: DetailTransactionRow,
  opts?: TransactionPriceContext,
  reconcileToLiveUsd = false,
): { amount: string; symbol: string; secondaryAmount?: string; secondarySymbol?: string } | null {
  const symbol = row.tokenSymbol
  if (!symbol) return null

  // Debt/asset feed: the transaction record stores only USD, so any baked token amount is a
  // reconstruction at a FROZEN seed price that will not reconcile with the live-priced USD column
  // (a $2,471 WETH borrow bootstrapped at the $1,934 fixture reads "1.2776 WETH", which then
  // re-values to ~$3.1K). Re-derive the quantity from the recorded USD at the SAME live price the
  // USD cell uses, so token qty × price === recorded USD — matching the dashboard debt row.
  if (reconcileToLiveUsd && !row.txHash && !isPairedPoolRow(row)) {
    const usd = row.amountUsd ?? parseCompactUsdLabel(row.amountLabel)
    if (usd != null) {
      const price = livePriceUsdForSymbol(symbol, opts)
      return { amount: formatDetailTokenAmount(Math.abs(usd) / price, price), symbol }
    }
  }

  if (row.tokenAmountLabel && !isUsdMirroredTokenLabel(row)) {
    if (row.tokenSymbolSecondary && row.tokenAmountLabel.includes("/")) {
      const [primary, secondary] = row.tokenAmountLabel.split("/").map((part) => part.trim())
      if (primary && secondary && primary !== "—" && secondary !== "—") {
        return {
          amount: primary,
          symbol,
          secondaryAmount: secondary,
          secondarySymbol: row.tokenSymbolSecondary,
        }
      }
    }
    return { amount: normalizeDetailTokenAmount(row.tokenAmountLabel, livePriceUsdForSymbol(symbol, opts)), symbol }
  }

  const embedded = row.amountLabel.match(/^([+-]?[\d,]+(?:\.\d+)?)\s+([A-Za-z0-9.+-]+)$/)
  if (embedded && embedded[2] === symbol) {
    return { amount: normalizeDetailTokenAmount(embedded[1]!, livePriceUsdForSymbol(symbol, opts)), symbol }
  }

  const usd = row.amountUsd ?? parseCompactUsdLabel(row.amountLabel)
  if (usd != null) {
    return { amount: tokenAmountFromUsd(usd, symbol, opts?.seedPriceUsd), symbol }
  }

  return null
}

export function resolvePoolTokenAmounts(
  row: DetailTransactionRow,
  token0Symbol: string,
  token1Symbol: string,
  opts?: TransactionPriceContext,
): { token0Amount: string | null; token1Amount: string | null } {
  const t0 = row.token0AmountLabel
  const t1 = row.token1AmountLabel
  if (t0 && t1 && t0 !== "—" && t1 !== "—") {
    return { token0Amount: t0, token1Amount: t1 }
  }

  const paired = resolveTransactionTokenDisplay(row, opts)
  if (paired?.secondaryAmount && paired.secondarySymbol) {
    return { token0Amount: paired.amount, token1Amount: paired.secondaryAmount }
  }

  const usd = row.amountUsd ?? parseCompactUsdLabel(row.amountLabel)
  if (usd != null) {
    const w0 = opts?.token0Weight ?? 0.5
    const w1 = opts?.token1Weight ?? 0.5
    const absUsd = Math.abs(usd)
    return {
      token0Amount: tokenAmountFromUsd(absUsd * w0, token0Symbol, opts?.seedPriceUsd),
      token1Amount: tokenAmountFromUsd(absUsd * w1, token1Symbol, opts?.seedPriceUsd),
    }
  }

  return { token0Amount: null, token1Amount: null }
}

export function resolvePoolUsdValue(
  row: DetailTransactionRow,
  token0Symbol: string,
  token1Symbol: string,
  opts?: TransactionPriceContext,
): number | null {
  const { token0Amount, token1Amount } = resolvePoolTokenAmounts(row, token0Symbol, token1Symbol, opts)
  if (!token0Amount || !token1Amount) return null

  const usd0 = usdValueFromTokenAmount(token0Amount, token0Symbol, opts)
  const usd1 = usdValueFromTokenAmount(token1Amount, token1Symbol, opts)
  if (usd0 == null || usd1 == null) return null
  return signedUsdValue(usd0 + usd1, row)
}

export function resolveTransactionUsdValue(
  row: DetailTransactionRow,
  opts?: TransactionPriceContext,
  reconcileToLiveUsd = false,
): number | null {
  const trimmed = row.amountLabel.trim()
  if (trimmed.includes("→") || trimmed.endsWith("x") || trimmed.endsWith("×")) return null
  if (row.txHash && row.amountUsd !== undefined) return signedUsdValue(row.amountUsd, row)

  // Debt/asset feed: show the recorded USD of the action (frozen at execution) instead of a
  // re-valuation of a seed-bootstrapped token quantity, which overshoots the record. Paired with
  // the token cell's live-price reconstruction, the row reconciles: qty × price === this USD.
  if (reconcileToLiveUsd && !isPairedPoolRow(row)) {
    const usd = row.amountUsd ?? parseCompactUsdLabel(row.amountLabel)
    if (usd != null) return signedUsdValue(usd, row)
  }

  if (isPairedPoolRow(row) && row.tokenSymbol && row.tokenSymbolSecondary) {
    const poolUsd = resolvePoolUsdValue(row, row.tokenSymbol, row.tokenSymbolSecondary, opts)
    if (poolUsd != null) return poolUsd
  }

  const embedded = trimmed.match(/^([+-]?[\d,]+(?:\.\d+)?)\s+([A-Za-z0-9.+-]+)$/)
  if (embedded) {
    const symbol = row.tokenSymbol ?? embedded[2]
    if (symbol) {
      const usd = usdValueFromTokenAmount(embedded[1]!.replace(/^[+-]/, ""), symbol, opts)
      if (usd != null) return signedUsdValue(usd, row)
    }
  }

  const token = resolveTransactionTokenDisplay(row, opts)
  if (token?.amount && row.tokenSymbol && !token.amount.endsWith("x") && !token.amount.endsWith("×")) {
    // The row's own amount when the cell shows it rounded ("25.8521" shown "25.85"): its value is not rounded with it.
    const raw = row.tokenAmountLabel?.trim().replace(/^[+-]/, "")
    const exact = raw && normalizeDetailTokenAmount(raw) === token.amount ? raw : token.amount
    const usd = usdValueFromTokenAmount(exact, row.tokenSymbol, opts)
    if (usd != null) return signedUsdValue(usd, row)
  }

  return null
}
