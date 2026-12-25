/** A top-holders row as `holders.top` returns it. */
export type HolderRowLike = {
  address: string
  sharePct: number
  amount: string
  amountUsd: number
  lastActivityAt: number
  leverage: number | null
  debtUsd: number | null
}

function debtOf(row: HolderRowLike): number {
  if (row.debtUsd != null) return row.debtUsd
  return row.leverage != null && row.leverage > 0 ? row.amountUsd - row.amountUsd / row.leverage : 0
}

/**
 * One row per wallet: rows whose addresses differ only in letter case are the same wallet, so their amounts add up,
 * the latest activity wins and the leverage is the merged position's (value over value less debt).
 */
export function mergeSameWalletRows<Row extends HolderRowLike>(rows: readonly Row[]): Row[] {
  const merged = new Map<string, Row>()
  for (const row of rows) {
    const key = row.address.trim().toLowerCase()
    const seen = merged.get(key)
    if (!seen) {
      merged.set(key, row)
      continue
    }
    const amountUsd = seen.amountUsd + row.amountUsd
    const levered = seen.leverage != null || seen.debtUsd != null || row.leverage != null || row.debtUsd != null
    const debtUsd = debtOf(seen) + debtOf(row)
    const equity = amountUsd - debtUsd
    merged.set(key, {
      ...seen,
      sharePct: seen.sharePct + row.sharePct,
      amount: String(Number(seen.amount) + Number(row.amount)),
      amountUsd,
      lastActivityAt: Math.max(seen.lastActivityAt, row.lastActivityAt),
      leverage: levered && equity > 0 ? amountUsd / equity : null,
      debtUsd: levered ? debtUsd : null,
    })
  }
  return [...merged.values()]
}
