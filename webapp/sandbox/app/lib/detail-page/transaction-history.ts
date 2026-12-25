import {
  isUsdMirroredTokenLabel,
  parseCompactUsdLabel,
  tokenAmountFromUsd,
} from "@sandbox/app/lib/detail-page/transaction-display"

/** Shared row shape for detail-page transaction tables. */
export type DetailTransactionRow = {
  id: string
  at: string
  timeLabel?: string
  kind: string
  amountLabel: string
  /** Historical USD at transaction time — used only to bootstrap frozen token qty. */
  amountUsd?: number
  tokenAmountLabel?: string
  token0AmountLabel?: string
  token1AmountLabel?: string
  tokenSymbol?: string
  tokenSymbolSecondary?: string
  counterpartyLabel?: string
  walletLabel?: string
  walletHref?: string
  txHashShort: string
}

export function formatWalletLabel(walletAddress?: string): string | undefined {
  const normalized = walletAddress?.trim()
  if (!normalized) return undefined
  if (normalized.length <= 12) return normalized
  return `${normalized.slice(0, 6)}…${normalized.slice(-4)}`
}

export function normalizeDetailMarketKey(value: string): string {
  return value.trim().toLowerCase().replaceAll("_", "-")
}

/** `gho` and `bal-stable:gho` are the same asset; `uni-v2:gho` is not. */
export function scopedAssetKeysMatch(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false
  const a = normalizeDetailMarketKey(left)
  const b = normalizeDetailMarketKey(right)
  if (a === b) return true
  if (a.includes(":") === b.includes(":")) return false
  return a.slice(a.lastIndexOf(":") + 1) === b.slice(b.lastIndexOf(":") + 1)
}

export function mapMultiplyHistoryKind(kind: string): string {
  if (kind === "multiply" || kind === "open") return "open"
  if (kind === "close" || kind === "liquidation") return "close"
  if (kind === "deleverage" || kind === "reduce" || kind === "repay" || kind === "withdraw") return "reduce"
  if (kind === "borrow" || kind === "supply" || kind === "deposit" || kind === "add") return "add"
  if (kind === "claim" || kind === "rewards" || kind === "interest") return "interest"
  return "rebalance"
}

export function enrichBorrowRowWithAsset(row: DetailTransactionRow, assetSymbol: string): DetailTransactionRow {
  const symbol = row.tokenSymbol ?? assetSymbol
  let tokenAmountLabel = row.tokenAmountLabel

  const usd = row.amountUsd ?? parseCompactUsdLabel(row.amountLabel)
  const hasValidToken =
    Boolean(tokenAmountLabel) && !isUsdMirroredTokenLabel({ ...row, tokenSymbol: symbol, tokenAmountLabel })

  if (!hasValidToken && usd != null) {
    tokenAmountLabel = tokenAmountFromUsd(usd, symbol)
  }

  return {
    ...row,
    tokenSymbol: symbol,
    tokenAmountLabel,
    amountUsd: usd ?? undefined,
  }
}

export function enrichPoolRowWithPair(
  row: DetailTransactionRow,
  token0Symbol: string,
  token1Symbol: string,
  token0AmountLabel?: string,
  token1AmountLabel?: string,
  token0Weight = 0.5,
  token1Weight = 0.5,
): DetailTransactionRow {
  const token0 = token0AmountLabel ?? row.token0AmountLabel
  const token1 = token1AmountLabel ?? row.token1AmountLabel
  let tokenAmountLabel = row.tokenAmountLabel

  if (token0 && token1 && token0 !== "—" && token1 !== "—") {
    tokenAmountLabel = `${token0} / ${token1}`
  } else if (!tokenAmountLabel || isUsdMirroredTokenLabel({ ...row, tokenSymbol: token0Symbol, tokenAmountLabel })) {
    const usd = row.amountUsd ?? parseCompactUsdLabel(row.amountLabel)
    if (usd != null) {
      const absUsd = Math.abs(usd)
      const t0 = tokenAmountFromUsd(absUsd * token0Weight, token0Symbol)
      const t1 = tokenAmountFromUsd(absUsd * token1Weight, token1Symbol)
      tokenAmountLabel = `${t0} / ${t1}`
    }
  }

  const usd = row.amountUsd ?? parseCompactUsdLabel(row.amountLabel)

  return {
    ...row,
    tokenSymbol: row.tokenSymbol ?? token0Symbol,
    tokenSymbolSecondary: row.tokenSymbolSecondary ?? token1Symbol,
    token0AmountLabel: token0 ?? tokenAmountLabel?.split("/")[0]?.trim(),
    token1AmountLabel: token1 ?? tokenAmountLabel?.split("/")[1]?.trim(),
    tokenAmountLabel,
    amountUsd: usd ?? undefined,
  }
}
