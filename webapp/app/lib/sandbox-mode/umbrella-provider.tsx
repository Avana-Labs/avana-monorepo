"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useMemo, useState, type ReactNode } from "react"
import { formatUnits, type Address } from "viem"
import { useOptionalAvanaSessions as useSandboxSessions } from "@sandbox/app/lib/avana-session/avana-sessions-context"
import {
  UmbrellaContext,
  type UmbrellaEntry,
  type UmbrellaSession,
  type UmbrellaTransaction,
} from "@/app/lib/umbrella/session"
import type { UmbrellaAction } from "@/app/lib/umbrella/chain"
import type { UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { SANDBOX_WALLET_ADDRESS } from "./identity"

/**
 * Umbrella on Sandbox pages: the Sandbox's Umbrella markets (GHO, USDC, USDT) and the
 * simulated wallet's stakes, cooldowns and rewards, handed to the app's Umbrella screens in the
 * shape they read from the chain. Stake, cooldown, unstake and claim run on the Sandbox engine.
 */

const DECIMALS = 18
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
  const tranche = position?.tranches?.find((entry: any) => entry.status !== "expired") ?? position?.tranches?.[0]
  const end = tranche ? BigInt(Math.floor(tranche.endsAt / 1000)) : 0n
  const walletTokens = session.walletBalances?.[marketId] ?? 0
  const staked = position?.amount ?? 0
  // Like the stake token's `maxWithdraw`: only stake in a tranche whose unstake window is open can be withdrawn.
  const nowMs = Number(nowSeconds) * 1000
  const withdrawableUsd = (position?.tranches ?? [])
    .filter((entry: any) => nowMs >= entry.endsAt && nowMs < entry.windowEndsAt)
    .reduce((sum: number, entry: any) => sum + (entry.amountUsd ?? 0), 0)
  const withdrawable = Math.min(staked, price > 0 ? withdrawableUsd / price : withdrawableUsd)
  // The Sandbox runs concurrent cooldowns (one tranche each), so a new one can take any stake not already cooling or
  // ready; an expired tranche's stake is free again, as the engine's `startCooldown` budget counts it.
  const coolingUsd = (position?.tranches ?? [])
    .filter((entry: any) => nowMs < entry.windowEndsAt)
    .reduce((sum: number, entry: any) => sum + (entry.amountUsd ?? 0), 0)
  const coolable = Math.max(0, staked - (price > 0 ? coolingUsd / price : coolingUsd))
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
      rewardApr: market.apy,
    } as any,
    position: {
      balance: units(walletTokens),
      shares: units(staked),
      maxDeposit: units(walletTokens),
      maxWithdraw: units(withdrawable),
      staked: units(staked),
      cooldownAssets: units(position?.cooldownAmount ?? 0),
      // Rounded down, so Max never asks for a hair more than the engine allows.
      coolableAssets: BigInt(Math.floor(coolable * 1e6)) * 1_000_000_000_000n,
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
    } as any,
  }
}

export function SandboxUmbrellaProvider({ children }: { children: ReactNode }) {
  const sandbox = useSandboxSessions()
  const umbrella = (sandbox as any)?.umbrella
  const [transaction, setTransaction] = useState<UmbrellaTransaction>()

  const entries = useMemo(() => {
    if (!umbrella?.markets) return []
    const now = BigInt(Math.floor(Date.now() / 1000))
    const order: string[] = umbrella.marketOrder ?? Object.keys(umbrella.markets)
    return order.filter((id) => umbrella.markets[id]).map((id, index) => entryOf(umbrella, id, index, now))
  }, [umbrella])

  const act = useCallback(
    async (entry: UmbrellaEntry, action: UmbrellaAction, amount = 0n) => {
      if (!umbrella || transaction?.phase === "wallet") return false
      const tokens = Number(formatUnits(amount, DECIMALS))
      const status: UmbrellaTransaction = {
        marketId: entry.id,
        wallet: SANDBOX_WALLET_ADDRESS,
        action,
        amount,
        phase: "wallet",
      }
      setTransaction(status)
      try {
        const stakedTokens = Number(formatUnits(entry.position?.staked ?? 0n, DECIMALS))
        const result =
          action === "stake" || action === "stakeSupply"
            ? await umbrella.stake(entry.id, tokens)
            : action === "cooldown"
              ? await umbrella.startCooldown(entry.id, tokens > 0 ? tokens : stakedTokens)
              : action === "unstake" || action === "withdrawSupply"
                ? await umbrella.unstake(entry.id, tokens > 0 ? tokens : stakedTokens)
                : await umbrella.claim(entry.id)
        setTransaction({ ...status, phase: "confirmed", hash: result?.hash })
        return true
      } catch (error) {
        setTransaction({
          ...status,
          phase: "error",
          error: error instanceof Error ? error.message : "The simulated action failed.",
        })
        return false
      }
    },
    [transaction?.phase, umbrella],
  )

  const value = useMemo(
    () =>
      ({
        account: SANDBOX_WALLET_ADDRESS,
        loaded: Boolean(umbrella?.isHydrated),
        act,
        refresh: async () => undefined,
        connect: () => undefined,
        clearTransaction: () => setTransaction(undefined),
        entries,
        transaction,
        busy: transaction?.phase === "wallet" || transaction?.phase === "pending",
      }) as unknown as UmbrellaSession,
    [act, entries, transaction, umbrella?.isHydrated],
  )

  return <UmbrellaContext.Provider value={value}>{children}</UmbrellaContext.Provider>
}
