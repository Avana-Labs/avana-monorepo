"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { formatUnits, isAddress, isAddressEqual, type Hex } from "viem"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { useWalletGate, useWarmActionWallet } from "@/app/lib/web3/wallet-gate"
import type { UmbrellaDeployment } from "./deployment"
import type { readUmbrellaMarket, readUmbrellaPosition, UmbrellaAction } from "./chain"

type Market = Awaited<ReturnType<typeof readUmbrellaMarket>>
type Position = Awaited<ReturnType<typeof readUmbrellaPosition>>
export type UmbrellaMarketId = string
export type UmbrellaActionKind = UmbrellaAction
export type CooldownStatus = "idle" | "cooling" | "ready" | "expired"
export type UmbrellaEntry = {
  id: string
  deployments: UmbrellaDeployment[]
  market?: Market
  position?: Position
  wallet: string | null
  marketError: boolean
  walletError: boolean
}
export type UmbrellaTransaction = {
  marketId: string
  wallet: string
  label: string
  phase: "wallet" | "pending" | "confirmed" | "error"
  hash?: Hex
  error?: string
}

export function assetAmount(value: bigint, decimals: number) {
  return Number(formatUnits(value, decimals))
}

/** Derives cooldown state from the chain clock and the upstream share snapshot. */
export function cooldownStatus(position?: Position): CooldownStatus {
  if (!position?.cooldownAssets) return "idle"
  const end = BigInt(position.cooldown.endOfCooldown)
  if (position.chainTime < end) return "cooling"
  return position.chainTime <= end + BigInt(position.cooldown.withdrawalWindow) ? "ready" : "expired"
}

function groupDeployments(deployments: UmbrellaDeployment[]) {
  const groups = new Map<string, UmbrellaDeployment[]>()
  for (const deployment of deployments) {
    const key = `${deployment.chainId}:${deployment.stakeToken.toLowerCase()}`
    const records = groups.get(key) ?? []
    records.push(deployment)
    groups.set(key, records)
  }
  return [...groups].map(([id, records]) => ({ id, deployments: records }))
}

function useUmbrellaSession(deployments: UmbrellaDeployment[]) {
  const signedWallet = useSiweToken()?.wallet
  const account = signedWallet && isAddress(signedWallet) ? signedWallet : null
  const walletGate = useWalletGate()
  useWarmActionWallet(true)
  const groups = useMemo(() => groupDeployments(deployments), [deployments])
  const [entries, setEntries] = useState<UmbrellaEntry[]>(() =>
    groups.map((group) => ({ ...group, wallet: null, marketError: false, walletError: false })),
  )
  const [loaded, setLoaded] = useState(false)
  const [transaction, setTransaction] = useState<UmbrellaTransaction>()
  const generation = useRef(0)
  const sending = useRef(false)

  const refresh = useCallback(async () => {
    const sequence = ++generation.current
    const next = await Promise.all(
      groups.map(async (group): Promise<UmbrellaEntry> => {
        try {
          const chain = await import("./chain")
          const [market, position] = await Promise.allSettled([
            chain.readUmbrellaMarketGroup(group.deployments),
            account ? chain.readUmbrellaPosition(group.deployments[0], account) : undefined,
          ])
          return {
            ...group,
            wallet: account,
            market: market.status === "fulfilled" ? market.value : undefined,
            position: position.status === "fulfilled" ? position.value : undefined,
            marketError: market.status === "rejected",
            walletError: position.status === "rejected",
          }
        } catch {
          return { ...group, wallet: account, marketError: true, walletError: !!account }
        }
      }),
    )
    if (sequence !== generation.current) return
    setEntries((previous) =>
      next.map((entry) => ({
        ...entry,
        market: entry.market ?? previous.find((old) => old.id === entry.id)?.market,
      })),
    )
    setLoaded(true)
  }, [account, groups])

  useEffect(() => {
    const refreshVisible = () => {
      if (!document.hidden) void refresh()
    }
    refreshVisible()
    const interval = window.setInterval(refreshVisible, 15_000)
    document.addEventListener("visibilitychange", refreshVisible)
    return () => {
      generation.current++
      window.clearInterval(interval)
      document.removeEventListener("visibilitychange", refreshVisible)
    }
  }, [refresh])

  const act = useCallback(
    async (entry: UmbrellaEntry, action: UmbrellaAction, amount = 0n) => {
      if (!account || sending.current) return false
      sending.current = true
      let status: UmbrellaTransaction = {
        wallet: account,
        marketId: entry.id,
        phase: "wallet",
        label: { stake: "Stake", cooldown: "Cooldown", unstake: "Unstake", claim: "Rewards claim" }[action],
      }
      setTransaction(status)
      try {
        const chain = await import("./chain")
        const hash = await chain.sendUmbrellaAction(entry.deployments[0], account, action, amount, (hash, label) => {
          status = { ...status, label, hash, phase: "pending" }
          setTransaction(status)
        })
        setTransaction({ ...status, hash, phase: "confirmed" })
        return true
      } catch (error) {
        if (error instanceof Error && error.name === "UmbrellaWalletUnavailable") walletGate.connect()
        const message =
          error instanceof Error && error.name === "WaitForTransactionReceiptTimeoutError"
            ? "Receipt unavailable. Check the transaction hash before retrying."
            : "The wallet declined the request or the transaction failed."
        setTransaction({ ...status, phase: "error", error: message })
        return false
      } finally {
        sending.current = false
        void refresh()
      }
    },
    [account, refresh, walletGate],
  )

  return {
    account,
    loaded,
    act,
    refresh,
    connect: walletGate.connect,
    clearTransaction: () => setTransaction(undefined),
    entries: entries.map((entry) => ({ ...entry, position: entry.wallet === account ? entry.position : undefined })),
    transaction: transaction?.wallet === account ? transaction : undefined,
    busy: transaction?.phase === "wallet" || transaction?.phase === "pending",
  }
}

type UmbrellaSession = ReturnType<typeof useUmbrellaSession>
const UmbrellaContext = createContext<UmbrellaSession | null>(null)

export function UmbrellaProvider({
  deployments,
  children,
}: {
  deployments: UmbrellaDeployment[]
  children: ReactNode
}) {
  const session = useUmbrellaSession(deployments)
  return <UmbrellaContext.Provider value={session}>{children}</UmbrellaContext.Provider>
}

export function useUmbrella() {
  const session = useContext(UmbrellaContext)
  if (!session) throw new Error("UmbrellaProvider is required.")
  return session
}

export function rewardValueUsd(entry: UmbrellaEntry) {
  if (!entry.market || !entry.position) return null
  const rewards = entry.position.rewards
  if (rewards.some((reward) => !isAddressEqual(reward.token, entry.deployments[0].asset))) return null
  return (
    (rewards.reduce((sum, reward) => sum + assetAmount(reward.amount, reward.decimals), 0) *
      Number(entry.market.priceUsd8)) /
    1e8
  )
}
