/**
 * The names and the order pro.aave.com gives a position's figures (Josue, 24 Dec: "use their exact wordings and
 * ordering"), on every form, review and receipt: its rows first, then Avana's own rows in their product's order, then
 * what the action costs, the network's fee last.
 */
const POSITION_ROWS: ReadonlyArray<readonly [label: string, ids: readonly string[]]> = [
  ["Remaining Loan", ["remaining-debt"]],
  ["Position APY", ["position-apy", "net-apy"]],
  ["Net Equity", ["net-equity", "review-equity"]],
  ["Annual projected earnings", ["annual-earnings"]],
  ["Borrowing power", ["borrowing-power", "available-to-borrow"]],
  ["Net balance", ["net-balance", "supplied-value", "supplied-remaining"]],
  ["Health factor", ["hf", "health-factor"]],
  ["Liquidation price", ["liq-price"]],
  ["Leverage", ["review-leverage", "position-leverage", "leverage"]],
]
const COST_ROWS: ReadonlyArray<readonly [label: string | null, ids: readonly string[]]> = [
  [null, ["execution-cost"]],
  [null, ["summary-fee"]],
  ["Network Fee", ["summary-network-cost"]],
]
const OWN_ROW_RANK = 100
const COST_RANK = 1_000

const byId = new Map<string, { label: string | null; rank: number }>()
POSITION_ROWS.forEach(([label, ids], rank) => ids.forEach((id) => byId.set(id, { label, rank })))
COST_ROWS.forEach(([label, ids], index) => ids.forEach((id) => byId.set(id, { label, rank: COST_RANK + index })))
const byLabel = new Map(POSITION_ROWS.map(([label], rank) => [label, { label, rank }]))

/** The rows named and ordered as above; of two rows that end with one name, the first stays (Loop's own and its quote's). */
export function orderPreviewRows<T extends { id?: string; label: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>()
  return rows
    .map((row, index) => {
      const known = (row.id ? byId.get(row.id) : undefined) ?? byLabel.get(row.label)
      return { row: known?.label ? { ...row, label: known.label } : row, rank: known?.rank ?? OWN_ROW_RANK, index }
    })
    .filter(({ row, rank }) => {
      if (rank >= OWN_ROW_RANK) return true
      if (seen.has(row.label)) return false
      seen.add(row.label)
      return true
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ row }) => row)
}
