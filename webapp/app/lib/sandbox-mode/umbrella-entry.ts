/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Address } from "viem"
import type { UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import type { UmbrellaEntry } from "@/app/lib/umbrella/session"
import { SANDBOX_WALLET_ADDRESS } from "./identity"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"

/**
 * One Sandbox Umbrella reserve and the simulated wallet's stake in it, in the shape the app's Umbrella screens read
 * from the chain. Apart from the provider, so Ask AI reads the same figures without loading the Sandbox's sessions on
 * a chain network's pages (tests/unit/sandbox-bundle-boundary.test.ts).
 */

export const DECIMALS = 18
const COOLDOWN_SECONDS = 20n * 24n * 60n * 60n
const WINDOW_SECONDS = 2n * 24n * 60n * 60n

/** Whole tokens to 18-decimal units (micro-token precision). */
function units(amount: number): bigint {
  if (!Number.isFinite(amount) || amount <= 0) return 0n
  return BigInt(Math.round(amount * 1e6)) * 1_000_000_000_000n
}

/** A stand-in address per Sandbox market, so a market's rewards read as paid in its own asset. */
function marketAddress(index: number): Address {
  return `0x${(index + 1).toString(16).padStart(40, "a")}` as Address
}

function deploymentOf(index: number): UmbrellaDeployment {
  const address = marketAddress(index)
  return {
    chainId: 1,
    version: "sandbox",
    umbrella: address,
    rewardsController: address,
    stakeToken: address,
    tokenizationSpoke: address,
    hub: address,
    asset: address,
    assetId: index,
    spoke: address,
    riskModule: address,
    debtReserveId: index,
    offsetWallet: address,
  }
}

export function entryOf(session: any, marketId: string, index: number, nowSeconds: bigint): UmbrellaEntry {
  const market = session.markets[marketId]
  const position = session.positions?.[marketId]
  const price = market.priceUsd > 0 ? market.priceUsd : 1
  const tokens = (usd: number) => units(usd / price)
  const deployment = deploymentOf(index)
  // One cooldown at a time, as the stake token: the latest tranche is the running one.
  const tranche =
    [...(position?.tranches ?? [])].sort((a: any, b: any) => (b.endsAt ?? 0) - (a.endsAt ?? 0))[0] ?? undefined
  const end = tranche ? BigInt(Math.floor(tranche.endsAt / 1000)) : 0n
  const walletTokens = session.walletBalances?.[marketId] ?? 0
  const staked = position?.amount ?? 0
  // Like the stake token's `maxWithdraw`: only stake in a tranche whose unstake window is open can be withdrawn.
  const nowMs = Number(nowSeconds) * 1000
  const withdrawableUsd = (position?.tranches ?? [])
    .filter((entry: any) => nowMs >= entry.endsAt && nowMs < entry.windowEndsAt)
    .reduce((sum: number, entry: any) => sum + (entry.amountUsd ?? 0), 0)
  const withdrawable = Math.min(staked, price > 0 ? withdrawableUsd / price : withdrawableUsd)
  return {
    id: marketId,
    deployments: [deployment],
    wallet: SANDBOX_WALLET_ADDRESS,
    marketError: false,
    walletError: false,
    market: {
      symbol: market.symbol,
      assetName: market.symbol,
      decimals: DECIMALS,
      priceUsd8: BigInt(Math.round(price * 1e8)),
      staked: tokens(market.totalStakedUsd),
      cooldown: COOLDOWN_SECONDS,
      window: WINDOW_SECONDS,
      target: tokens(market.targetCoverageUsd),
      offset: tokens(market.deficitOffsetUsd),
      pending: 0n,
      offsetBalance: tokens(market.deficitOffsetUsd),
      deficit: tokens(market.currentDeficitUsd),
      active: true,
      rewardApr: aprToApyPct(market.apy),
    } as any,
    // Until the Sandbox state loads its balances are placeholder zeros: no position yet, so the card shows its
    // loading state instead of "Wallet balance 0".
    position: session.isHydrated === false ? undefined : ({
      balance: units(walletTokens),
      shares: units(staked),
      maxDeposit: units(walletTokens),
      maxWithdraw: units(withdrawable),
      staked: units(staked),
      cooldownAssets: units(position?.cooldownAmount ?? 0),
      idle: 0n,
      cooldown: {
        amount: units(position?.cooldownAmount ?? 0),
        endOfCooldown: Number(end),
        withdrawalWindow: Number(tranche ? WINDOW_SECONDS : 0n),
      },
      chainTime: nowSeconds,
      rewards:
        position && (position.pendingRewardsUsd ?? 0) > 0
          ? [{ token: deployment.asset, amount: tokens(position.pendingRewardsUsd), symbol: market.symbol, decimals: DECIMALS }]
          : [],
    } as any),
  }
}
