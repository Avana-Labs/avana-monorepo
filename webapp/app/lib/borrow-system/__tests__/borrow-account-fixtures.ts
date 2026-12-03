import { buildBorrowSessionSeed } from "@sandbox/app/lib/borrow-system/demo-session"
import { deserializeBorrowSystemState } from "@sandbox/app/lib/borrow-system/codec"
import { borrowMarketFromSnapshot, emptyBorrowSystemState } from "@/app/lib/borrow-system/market-hydration"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import { RAY, WAD } from "@/app/lib/borrow-system/model/units"

/** Wallet accounts for the collateral and position picker tests (C15), on chain and in Sandbox. */
export const WALLET = "0x00000000000000000000000000000000000000aa"

export const CHAIN_MARKETS = {
  /** $5,000 pledged, $2,000 of GHO owed. */
  small: { slug: "uni-v3-weth-usdc", name: "WETH / USDC", pair: ["WETH", "USDC"] },
  /** $20,000 pledged, no debt, $40 of fees to collect. */
  large: { slug: "uni-v3-wbtc-usdc", name: "WBTC / USDC", pair: ["WBTC", "USDC"] },
  /** $3,000 of LP in the wallet, nothing pledged. */
  wallet: { slug: "uni-v3-link-weth", name: "LINK / WETH", pair: ["LINK", "WETH"] },
  /** Nothing pledged and no LP. */
  empty: { slug: "uni-v3-weth-dai", name: "WETH / DAI", pair: ["WETH", "DAI"] },
} as const

const tokens = (usd: number) => BigInt(usd) * 10n ** 18n
const usd6 = (usd: number) => BigInt(usd) * 1_000_000n

function snapshot(slug: string, name: string, [token0, token1]: readonly [string, string]) {
  return {
    slug,
    scope: "pool" as const,
    name,
    symbol: `${token0}/${token1}`,
    chainId: 1,
    spokeId: "uni-v3",
    venueLabel: "Uniswap v3",
    visuals: [
      { symbol: token0, shortLabel: token0[0]!, bgClassName: "", textClassName: "" },
      { symbol: token1, shortLabel: token1[0]!, bgClassName: "", textClassName: "" },
    ],
    lpPriceUsd: 1,
    suppliedUsd: 1_000_000,
    borrowedUsd: 0,
    availableUsd: 0,
    utilizationPct: 0,
    supplyApyPct: 2,
    borrowAprPct: 4,
    tvlUsd: 1_000_000,
    volumeUsd: 0,
    feesUsd: 0,
    maxLtvPct: 75,
    liquidationThresholdPct: 80,
  }
}

/** A chain wallet: each market its own account, each pledge an NFT, its debt's health factor read from Aave. */
export function chainBorrowState(): BorrowSystemState {
  const base = emptyBorrowSystemState(WALLET)
  const markets = Object.fromEntries(
    Object.values(CHAIN_MARKETS).map((market) => [
      market.slug,
      borrowMarketFromSnapshot(snapshot(market.slug, market.name, market.pair), []),
    ]),
  )
  return {
    ...base,
    markets,
    accounts: {
      [WALLET]: {
        ...base.accounts[WALLET]!,
        walletLpBalancesUsd6: { [CHAIN_MARKETS.wallet.slug]: usd6(3_000) },
        collateralPositions: [
          {
            id: "nft-1",
            positionKey: `0x${"0".repeat(63)}1`,
            marketId: CHAIN_MARKETS.small.slug,
            collateralShares: tokens(5_000),
            principalTokenAmount: tokens(5_000),
            collateralEnabled: true,
          },
          {
            id: "nft-2",
            positionKey: `0x${"0".repeat(63)}2`,
            marketId: CHAIN_MARKETS.large.slug,
            collateralShares: tokens(20_000),
            principalTokenAmount: tokens(20_000),
            collateralEnabled: true,
          },
        ],
        debtPositions: [
          {
            id: "debt-1",
            assetId: "uni-v3:gho",
            baseAssetId: "gho",
            spokeId: "uni-v3",
            marketId: CHAIN_MARKETS.small.slug,
            debtSharesUsd6: usd6(2_000),
            debtIndexRay: RAY,
            borrowRateWad: WAD / 20n,
            principalBorrowedUsd6: usd6(2_000),
            accountHealthFactorWad: 2n * WAD,
          },
        ],
        rewardPositions: [
          { id: "fees-1", marketId: CHAIN_MARKETS.large.slug, claimableUsd6: usd6(40), earnedUsd6: usd6(40) },
        ],
      },
    },
  }
}

/**
 * The Sandbox wallet's Borrow state: the Sandbox seed's markets, pledges, debts and fees. Its LP balances are the ones
 * the engine reports once the wallet loads (`hydrateWalletData` keeps only the markets it holds LP in): here one market
 * the wallet has not pledged in, so every other market holds nothing of the wallet's.
 */
export function sandboxBorrowState(): BorrowSystemState {
  const state = deserializeBorrowSystemState(buildBorrowSessionSeed(WALLET)) as unknown as BorrowSystemState
  const account = state.accounts[WALLET]!
  const pledged = new Set(account.collateralPositions.map((position) => position.marketId))
  const unpledged = Object.keys(state.markets).find((id) => !pledged.has(id))!
  return {
    ...state,
    accounts: { [WALLET]: { ...account, walletLpBalancesUsd6: { [unpledged]: usd6(7_500) } } },
  }
}
