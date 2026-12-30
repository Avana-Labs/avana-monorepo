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
import { useSteadyFigures } from "@/app/portfolio-2/use-steady-figures"

const UMBRELLA_COPY = "sandbox-umbrella"
type UmbrellaCopy = { markets: Record<string, any>; positions: Record<string, any>; walletBalances: Record<string, number>; marketOrder?: string[] }

export function SandboxUmbrellaProvider({ children }: { children: ReactNode }) {
  const sandbox = useSandboxSessions()
  const umbrella = (sandbox as any)?.umbrella
  const [transaction, setTransaction] = useState<UmbrellaTransaction>()
  const hydrated = Boolean(umbrella?.isHydrated)
  // A reload paints the page's last reserves and stake (its tab copy, as the Portfolio hero's) while the Sandbox
  // engine starts; actions wait for the engine (`live`).
  const read = useMemo<UmbrellaCopy>(
    () => ({
      markets: umbrella?.markets ?? {},
      positions: umbrella?.positions ?? {},
      walletBalances: umbrella?.walletBalances ?? {},
      ...(umbrella?.marketOrder ? { marketOrder: umbrella.marketOrder } : {}),
    }),
    [umbrella?.marketOrder, umbrella?.markets, umbrella?.positions, umbrella?.walletBalances],
  )
  const copy = useSteadyFigures(UMBRELLA_COPY, read, hydrated && Object.keys(read.markets).length > 0, { session: true })
  const kept = !hydrated && copy && Object.keys(copy.markets).length > 0 ? copy : null
  const shown = useMemo(() => (kept ? { ...kept, isHydrated: true } : umbrella), [kept, umbrella])

  const entries = useMemo(() => {
    if (!shown?.markets) return []
    const now = BigInt(Math.floor(Date.now() / 1000))
    const order: string[] = shown.marketOrder ?? Object.keys(shown.markets)
    return order.filter((id) => shown.markets[id]).map((id, index) => entryOf(shown, id, index, now))
  }, [shown])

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
        loaded: hydrated || kept !== null,
        live: hydrated,
        act,
        refresh: async () => undefined,
        connect: () => undefined,
        clearTransaction: () => setTransaction(undefined),
        entries,
        transaction,
        busy: transaction?.phase === "wallet" || transaction?.phase === "pending",
      }) as unknown as UmbrellaSession,
    [act, entries, hydrated, kept, transaction],
  )

  return <UmbrellaContext.Provider value={value}>{children}</UmbrellaContext.Provider>
}
