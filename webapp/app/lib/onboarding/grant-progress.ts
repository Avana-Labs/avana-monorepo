import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import { grantLineRow, type GrantLineRow } from "./grant-lines"

/** The onboarding card's three rows: what "Enter the testnet" puts in the wallet, in the order the faucet sends it (gas ETH, then the test tokens, then the LP positions). */
export const GRANT_ROW_IDS: readonly GrantLineRow[] = ["gas", "tokens", "positions"]

export type GrantRowId = GrantLineRow

export type GrantRowStatus = "pending" | "waiting" | "done" | "failed"

export type GrantRows = Record<GrantRowId, GrantRowStatus>

export type GrantHoldings = Record<GrantRowId, boolean>

const GAS_ASSET_ID = "eth"

/** The faucet mints all of its tokens in one batch, so any of them in the wallet means the batch landed; the wallet read lists only this deployment's test tokens, never look-alikes from elsewhere. */
const GRANT_TOKEN_IDS: ReadonlySet<string> = new Set(["usdc", "usdt", "gho"])

export function grantHoldings(balances: readonly UserAssetBalance[] | undefined): GrantHoldings | undefined {
  if (!balances) return undefined
  return {
    gas: balances.some((row) => row.sourceType === "wallet" && row.assetId === GAS_ASSET_ID && row.amount > 0),
    tokens: balances.some((row) => row.sourceType === "wallet" && GRANT_TOKEN_IDS.has(row.assetId) && row.amount > 0),
    positions: balances.some(
      (row) =>
        row.isLpToken === true &&
        row.sourceType === "borrow_collateral_unpledged" &&
        row.amount > 0 &&
        !row.unsupportedLp,
    ),
  }
}

export function holdsWholeGrant(holdings: GrantHoldings | undefined): boolean {
  return holdings !== undefined && GRANT_ROW_IDS.every((id) => holdings[id])
}

export function missingRows(lines: readonly string[] | undefined): ReadonlySet<GrantRowId> {
  return new Set((lines ?? []).map(grantLineRow))
}

export function grantRows(
  holdings: GrantHoldings | undefined,
  sending: boolean,
  missing: ReadonlySet<GrantRowId> = new Set(),
): GrantRows {
  let waitingShown = false
  const rows = {} as GrantRows
  for (const id of GRANT_ROW_IDS) {
    if (holdings?.[id] && !missing.has(id)) {
      rows[id] = "done"
    } else if (sending && !waitingShown) {
      rows[id] = "waiting"
      waitingShown = true
    } else {
      rows[id] = "pending"
    }
  }
  return rows
}

type LinePhase = { readonly line: string; readonly phase: string }

const isOpen = (entry: LinePhase) => entry.phase === "queued" || entry.phase === "sending" || entry.phase === "sent"

export function rowCount(lines: readonly LinePhase[], id: GrantRowId): { done: number; total: number } | null {
  const own = lines.filter((entry) => grantLineRow(entry.line) === id)
  return own.length > 0 ? { done: own.filter((entry) => entry.phase === "confirmed").length, total: own.length } : null
}

/** The rows by the faucet's own lines, once it has named them: they are ahead of the wallet read and know every line. A row that was received stays received while a retry sends the missing lines of another. */
export function withGrantLines(rows: GrantRows, lines: readonly LinePhase[]): GrantRows {
  const next = { ...rows }
  for (const id of GRANT_ROW_IDS) {
    const own = lines.filter((entry) => grantLineRow(entry.line) === id)
    if (own.length === 0) continue
    if (own.every((entry) => entry.phase === "confirmed")) next[id] = "done"
    else if (!own.some(isOpen)) next[id] = "failed"
    else next[id] = own.every((entry) => entry.phase === "queued") ? "pending" : "waiting"
  }
  return next
}

/** The gas and the tokens are in the wallet, by the faucet's lines: the user can enter while the LPs keep arriving. */
export function gasAndTokensLanded(lines: readonly LinePhase[]): boolean {
  const gas = lines.filter((entry) => grantLineRow(entry.line) === "gas")
  const tokens = lines.filter((entry) => grantLineRow(entry.line) === "tokens")
  return gas.every((entry) => entry.phase === "confirmed") && tokens.some((entry) => entry.phase === "confirmed") && !tokens.some(isOpen)
}
