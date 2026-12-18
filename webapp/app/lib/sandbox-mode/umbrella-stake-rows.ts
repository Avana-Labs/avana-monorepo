import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"

type StakeMarket = { symbol: string; priceUsd: number }
type StakePosition = { amount: number }

/**
 * The Sandbox wallet's Umbrella stake tokens (stkGHO, stkUSDC, …) as Dashboard wallet rows: one per staked market,
 * valued at the market's price. Stake tokens cannot be swapped, so each row is marked protocol-locked.
 */
export function sandboxUmbrellaStakeRows(
  umbrella: { markets?: Record<string, StakeMarket>; positions?: Record<string, StakePosition> } | null | undefined,
  priceFor?: (symbol: string) => number | undefined,
): DashboardWalletBalanceRow[] {
  if (!umbrella?.markets || !umbrella.positions) return []
  return Object.entries(umbrella.positions).flatMap(([marketId, position]) => {
    const market = umbrella.markets?.[marketId]
    const amount = position?.amount ?? 0
    if (!market || !(amount > 0)) return []
    const price = priceFor?.(market.symbol) ?? (market.priceUsd > 0 ? market.priceUsd : 1)
    return [umbrellaStakeWalletRow({ id: `umbrella-stake:${marketId}`, symbol: market.symbol, amount, valueUsd: amount * price })]
  })
}

/**
 * One Umbrella stake as a wallet row, in Sandbox and on a chain alike (check 105: the Sepolia Portfolio had no row for
 * a 100 GHO stake). The row's icon is the staked asset's; its action is Unstake, since a stake token cannot be swapped.
 */
export function umbrellaStakeWalletRow(stake: {
  id: string
  symbol: string
  amount: number
  valueUsd: number
}): DashboardWalletBalanceRow {
  return {
    id: stake.id,
    assetId: `stk${stake.symbol.toLowerCase()}`,
    symbol: stake.symbol,
    name: `Umbrella stk${stake.symbol}`,
    amount: stake.amount,
    valueUsd: stake.valueUsd,
    unitPriceUsd: stake.amount > 0 ? stake.valueUsd / stake.amount : 0,
    sourceType: "protocol_locked",
    sourceLabel: "Umbrella",
    isLpToken: false,
    isWalletHeld: true,
    swappable: false,
    restrictionReason: "ineligible_protocol_locked",
  }
}
