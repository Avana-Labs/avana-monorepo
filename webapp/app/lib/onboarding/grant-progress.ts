import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"

/**
 * The onboarding card's three rows: what "Enter the testnet" puts in the wallet, in the order the faucet sends it
 * (gas ETH, then the test tokens, then the LP positions). Each row is checked from the wallet's own balances, never
 * from a timer, so the card shows what has really arrived.
 */
export const GRANT_ROW_IDS = ["gas", "tokens", "positions"] as const

export type GrantRowId = (typeof GRANT_ROW_IDS)[number]

/** `waiting`: the row whose funds come next (a spinner); `pending`: a later row, or one that is not coming. */
export type GrantRowStatus = "pending" | "waiting" | "done"

export type GrantRows = Record<GrantRowId, GrantRowStatus>

/** Which of the rows the wallet holds now. */
export type GrantHoldings = Record<GrantRowId, boolean>

/** Native ETH, as the wallet read names it (the swap catalog's native asset). */
const GAS_ASSET_ID = "eth"

/**
 * The stablecoins the tokens row names. The faucet mints all of its tokens in one batch, so any of them in the wallet
 * means the batch landed; the wallet read lists only this deployment's test tokens, never look-alikes from elsewhere.
 */
const GRANT_TOKEN_IDS: ReadonlySet<string> = new Set(["usdc", "usdt", "gho"])

/** What the wallet holds of the grant, from its balance rows; undefined while they load. */
export function grantHoldings(balances: readonly UserAssetBalance[] | undefined): GrantHoldings | undefined {
  if (!balances) return undefined
  return {
    gas: balances.some((row) => row.sourceType === "wallet" && row.assetId === GAS_ASSET_ID && row.amount > 0),
    tokens: balances.some((row) => row.sourceType === "wallet" && GRANT_TOKEN_IDS.has(row.assetId) && row.amount > 0),
    // An LP NFT that no market accepts cannot be borrowed against, so it does not count.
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

/** The row a failed faucet line belongs to: "Loop LP" and the other LP lines are positions, "token X" lines tokens. */
export function missingRows(lines: readonly string[] | undefined): ReadonlySet<GrantRowId> {
  const rows = new Set<GrantRowId>()
  for (const line of lines ?? []) {
    if (line.endsWith(" LP")) rows.add("positions")
    else if (line.startsWith("token ")) rows.add("tokens")
  }
  return rows
}

/**
 * Each row's state after the click. Rows the wallet holds are done, unless the faucet answered that a line of that row
 * failed (`missing`): a wallet holding one LP position while the "Loop LP" line failed has not received its positions. While the grant is still being sent, the first row
 * not held yet waits (the faucet fills the rows in order) and the ones after it are pending; once the faucet has
 * answered, a row still missing is pending, since nothing more is on its way.
 */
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

/** The row a faucet line fills: "… LP" lines are positions, "token …" lines tokens, any other line gas. */
function lineRow(line: string): GrantRowId {
  if (line.endsWith(" LP")) return "positions"
  if (line.startsWith("token ")) return "tokens"
  return "gas"
}

/**
 * The rows with the faucet's own confirmations folded in (Sepolia #7): a row whose every line confirmed, once the
 * faucet has moved on to a later row, is done even while the wallet read still lags; the next row then waits.
 */
export function withConfirmedLines(
  rows: GrantRows,
  lines: readonly { line: string; phase: string }[],
): GrantRows {
  if (lines.length === 0) return rows
  const next = { ...rows }
  GRANT_ROW_IDS.forEach((id, index) => {
    const own = lines.filter((entry) => lineRow(entry.line) === id)
    const later = lines.some((entry) => GRANT_ROW_IDS.indexOf(lineRow(entry.line)) > index)
    if (own.length > 0 && later && own.every((entry) => entry.phase === "confirmed")) next[id] = "done"
  })
  if (GRANT_ROW_IDS.some((id) => rows[id] === "waiting")) {
    const firstOpen = GRANT_ROW_IDS.find((id) => next[id] !== "done")
    for (const id of GRANT_ROW_IDS) if (next[id] !== "done") next[id] = id === firstOpen ? "waiting" : "pending"
  }
  return next
}
