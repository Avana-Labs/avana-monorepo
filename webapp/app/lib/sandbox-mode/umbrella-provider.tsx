"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useMemo, useState, type ReactNode } from "react"
import { formatUnits } from "viem"
import { useOptionalAvanaSessions as useSandboxSessions } from "@sandbox/app/lib/avana-session/avana-sessions-context"
import {
  UmbrellaContext,
  type UmbrellaEntry,
  type UmbrellaSession,
  type UmbrellaTransaction,
} from "@/app/lib/umbrella/session"
import type { UmbrellaAction } from "@/app/lib/umbrella/chain"
import { SANDBOX_WALLET_ADDRESS } from "./identity"
import { DECIMALS, entryOf } from "./umbrella-entry"

/**
 * Umbrella on Sandbox pages: the Sandbox's Umbrella markets (GHO, USDC, USDT) and the
 * simulated wallet's stakes, cooldowns and rewards, handed to the app's Umbrella screens in the
 * shape they read from the chain. Stake, cooldown, unstake and claim run on the Sandbox engine.
 */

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
