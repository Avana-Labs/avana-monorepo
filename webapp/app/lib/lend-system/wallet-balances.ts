import type { LendMarket, LendSystemState } from "@/app/lib/lend-system/model"
import { resolveLendMarketId } from "./market-ids"

export function getWalletBalanceForLendMarket(
  state: Pick<Partial<LendSystemState>, "walletBalances">,
  walletId: string,
  market: Pick<LendMarket, "marketId">,
): number {
  const balances = state.walletBalances?.[walletId]
  return balances?.[market.marketId] ?? balances?.[resolveLendMarketId(market.marketId)] ?? 0
}
