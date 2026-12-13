"use client"

import { useSyncExternalStore } from "react"
import { useConvex } from "convex/react"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { getSiweSession, subscribeSiwe } from "@/app/lib/siwe/auth-store"
import { refreshWalletBalances, useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import { TESTNET_GRANT_CHAINS, TESTNET_GRANT_URL } from "./testnet-funding"

/**
 * "Get gas": a testnet wallet whose ETH ran low tops itself back up from the faucet (`POST /api/faucet/grant
 * { chain, gas: true }`: below 0.01 ETH, back up to the grant's 0.05, once a day). MetaMask sets the fee of a batched
 * action itself and holds back its whole fee before it signs (a pledge reserved 0.0053 ETH on 8 Dec 2026), so an
 * action's button offers "Get gas" instead of the action while the wallet holds less than that.
 */

/** Below this much ETH an action's button offers "Get gas" first: MetaMask reserved 0.0053 ETH for one pledge. */
export const GAS_LOW_ETH = 0.006

/** "idle", "pending" while the refill runs, "wait" once the day's refill is used, "failed" for a refill worth retrying. */
export type GasRefillPhase = "idle" | "pending" | "wait" | "failed"

let phase: GasRefillPhase = "idle"
const listeners = new Set<() => void>()
const setPhase = (next: GasRefillPhase) => {
  phase = next
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Asks the faucet to refill the signed-in wallet's gas; a second click while one runs joins it. */
export async function refillGas(request: typeof fetch = fetch, chains: readonly string[] = TESTNET_GRANT_CHAINS): Promise<GasRefillPhase> {
  if (phase === "pending") return phase
  setPhase("pending")
  let next: GasRefillPhase = "idle"
  try {
    for (const chain of chains) {
      const response = await request(TESTNET_GRANT_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain, gas: true }),
      })
      if (response.status === 429) next = "wait"
      else if (!response.ok) next = "failed"
    }
  } catch {
    next = "failed"
  }
  setPhase(next)
  refreshWalletBalances()
  return next
}

/** Test reset. */
export function resetGasRefillForTests() {
  phase = "idle"
  listeners.clear()
}

/** The signed-in wallet's native ETH, from the app's wallet read; undefined while it loads or off the testnet. */
function useWalletEth(wallet: string | null): number | undefined {
  // Some pages (Umbrella on a chain) mount no ConvexProvider, and the balance read's `useQuery` throws there.
  // A page keeps or lacks its provider for its whole life, so the branch is stable.
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined
  if (!convex) return undefined
  return useLiveWalletEth(wallet)
}

function useLiveWalletEth(wallet: string | null): number | undefined {
  const balances = useConvexProductWalletBalances(wallet)
  if (!wallet || !balances) return undefined
  return balances.find((row) => row.sourceType === "wallet" && row.assetId === "eth")?.amount ?? 0
}

/**
 * Whether the signed-in testnet wallet's ETH is too low to act, and the refill's phase. Never in the Sandbox, whose
 * simulated wallet pays no gas, nor while the balance loads.
 */
export function useGasRefill(): { low: boolean; phase: GasRefillPhase } {
  const mode = useNetworkMode()
  const session = useSyncExternalStore(subscribeSiwe, getSiweSession, () => null)
  const onChain = mode !== null && mode !== "sandbox"
  const eth = useWalletEth(onChain ? (session?.wallet ?? null) : null)
  const current = useSyncExternalStore(subscribe, () => phase, () => "idle" as const)
  return { low: onChain && eth !== undefined && eth < GAS_LOW_ETH, phase: current }
}
