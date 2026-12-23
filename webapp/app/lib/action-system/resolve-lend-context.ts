import type { LendSystemState } from "@/app/lib/lend-system/model"
import { formatActionAmount, formatActionApproxUsd, formatActionRatioPercent, formatActionUsd } from "@/app/lib/action-system/formatters"
import { formatLendMarketDropdownSublabel } from "@/app/lib/lend-system/market-labels"
import { earnMarketApyFigures } from "@/app/lib/lend-system/earn-apy"
import { getWalletBalanceForLendMarket } from "@/app/lib/lend-system/wallet-balances"
import { canonicalPriceUsd } from "@/app/lib/prices/canonical"

type LendContextSession = {
  state: LendSystemState
}

/**
 * The live oracle price (hydrated on the server, so it is right on first paint) before the
 * market's own price, which starts at the catalog figure until market data merges: the picker
 * flashed "$12,500" (the catalog value) before "$17,360" for the same ETH.
 */
function livePriceUsd(market: LendSystemState["markets"][string]) {
  return canonicalPriceUsd(market.asset.symbol) ?? market.assetPriceUsd
}

export function lendDepositSelectItems(
  session: LendContextSession,
  walletId: string,
  t: (key: string) => string = (key) => key,
) {
  return Object.values(session.state.markets)
    .map((market) => {
      const walletBalance = getWalletBalanceForLendMarket(session.state, walletId, market)
      // The market's liquidity, as services/convex reports it, else tokens × price.
      const liquidityUsd = market.availableLiquidityUsd ?? market.availableLiquidity * livePriceUsd(market)
      return {
        id: market.marketId,
        name: market.asset.name,
        symbol: market.asset.symbol,
        sublabel: formatLendMarketDropdownSublabel(market.asset.symbol),
        // Every action's picker reads the same two lines: the APY, then the liquidity (Josue, 23 Dec). The base Deposit
        // APY is the Earn row's headline (`earnApyFigures`); the wallet's balance shows on the form once picked.
        trailingLabel: `${formatActionRatioPercent(earnMarketApyFigures(market).baseApyPct / 100)} APY`,
        ...(Number.isFinite(liquidityUsd) ? { trailingSublabel: t("{amount} liquidity").replace("{amount}", formatActionUsd(liquidityUsd, { compact: true })) } : {}),
        marketFigures: true,
        walletBalance,
      }
    })
    .filter((item) => item.walletBalance > 0)
    .map(({ walletBalance: _walletBalance, ...item }) => item)
}

export function lendWithdrawSelectItems(session: LendContextSession, walletId: string) {
  return Object.values(session.state.positions)
    .filter((position) => position.walletId === walletId && position.status === "active")
    .map((position) => {
      const market = session.state.markets[position.marketId]
      const suppliedUsd = position.currentSuppliedAmount * (market ? livePriceUsd(market) : 0)
      return {
        id: position.marketId,
        name: market?.asset.name ?? position.marketId,
        symbol: market?.asset.symbol ?? "Asset",
        sublabel: market ? formatLendMarketDropdownSublabel(market.asset.symbol) : undefined,
        trailingLabel: formatActionApproxUsd(suppliedUsd),
        trailingSublabel: `${formatActionAmount(position.currentSuppliedAmount, market?.asset.symbol ?? "", 4).trim()} supplied`,
      }
    })
}
