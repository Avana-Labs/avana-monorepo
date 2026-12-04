import type { BorrowSystemState } from "@sandbox/app/lib/credit-engine"
import { formatFixed, parseFixed, walletLpValueUsd6 } from "@sandbox/app/lib/credit-engine"

/** A row of the engine's `productBalances.borrow` (`wallet/productBalances:listForWallet`). */
type BorrowBalanceRow = { marketId?: string; amount: number; valueUsd: number; state: string }

/**
 * The wallet's unpledged LP from the engine's balance rows: the LP token count of each `poolAvailable` row, valued at
 * the session's live LP price for that pool (the engine's own pool price, which Portfolio's rows use too). A row whose
 * `amount` still holds dollars (implied price of ~$1 on a pool priced above $2), or a pool without a price, keeps the
 * row's dollars and does not reprice.
 */
export function walletLpFromBorrowRows(
  rows: readonly BorrowBalanceRow[],
  markets: BorrowSystemState["markets"],
): { walletLpBalancesUsd6: Record<string, bigint>; walletLpTokens: Record<string, bigint> } {
  const walletLpBalancesUsd6: Record<string, bigint> = {}
  const walletLpTokens: Record<string, bigint> = {}
  for (const row of rows) {
    if (row.state !== "poolAvailable" || !row.marketId || !(row.valueUsd > 0)) continue
    const market = markets[row.marketId]
    const priceUsd6 = market?.snapshot.lpTokenPriceUsd6 ?? 0n
    const dollarsInAmount = row.amount > 0 && Math.abs(row.valueUsd / row.amount - 1) < 1e-3 && priceUsd6 > 2_000_000n
    if (market && priceUsd6 > 0n && row.amount > 0 && !dollarsInAmount) {
      const tokens = parseFixed(row.amount.toFixed(12), 18)
      walletLpTokens[row.marketId] = tokens
      walletLpBalancesUsd6[row.marketId] = walletLpValueUsd6(tokens, market)
    } else {
      walletLpBalancesUsd6[row.marketId] = parseFixed(row.valueUsd.toFixed(6), 6)
    }
  }
  return { walletLpBalancesUsd6, walletLpTokens }
}

export function getWalletLpBalanceUsd(state: BorrowSystemState, walletId: string, marketId: string): number {
  const balanceUsd6 = state.accounts[walletId]?.walletLpBalancesUsd6[marketId] ?? 0n
  return Number.parseFloat(formatFixed(balanceUsd6, 6))
}
