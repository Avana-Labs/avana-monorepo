"use client"

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { formatUnits, isAddress, isAddressEqual, type Hex } from "viem"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { useWalletGate, useWarmActionWallet } from "@/app/lib/web3/wallet-gate"
import type { UmbrellaDeployment } from "./deployment"
import type { readUmbrellaMarket, readUmbrellaPosition, UmbrellaAction } from "./chain"
import { subscribeChainProgress } from "@/app/lib/routers/wallet-steps"
import { followSendShowing, heldSendOn } from "@/app/lib/routers/held-send"
import { isStillPending, SEND_CANCELLED, SendNotFoundError } from "@/app/lib/routers/send-messages"
import { isWalletCancel } from "@/app/lib/routers/user-rejection"
import { readDeviceCopy, saveDeviceCopy } from "@/app/lib/chain/device-copy"

const UMBRELLA_COPY = "umbrella-page"
const GUEST_COPY = "guest"

type Market = Awaited<ReturnType<typeof readUmbrellaMarket>>
type Position = Awaited<ReturnType<typeof readUmbrellaPosition>>
export type UmbrellaMarketId = string
export type UmbrellaActionKind = Exclude<UmbrellaAction, "stakeSupply" | "withdrawSupply">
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
  action: UmbrellaAction
  /** Hub asset units the action moves, captured when it starts. */
  amount: bigint
  phase: "wallet" | "pending" | "confirmed" | "error"
  hash?: Hex
  error?: string
  /** The send is still in flight past the long wait (held while `pending`, else `error` says so): never a failure. */
  pending?: boolean
}

const UMBRELLA_INTENT_KIND: Partial<Record<UmbrellaAction, string>> = {
  stake: "stake",
  stakeSupply: "stake",
  unstake: "unstake",
  cooldown: "cooldown",
  claim: "claimRewards",
}

export function assetAmount(value: bigint, decimals: number) {
  return Number(formatUnits(value, decimals))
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
  /** The wallet (or guest) the chain was last read for: until it is the current one the page shows a kept copy. */
  const [readFor, setReadFor] = useState<string | null>(null)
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
    setReadFor(account ?? GUEST_COPY)
    if (next.every((entry) => entry.market && !entry.marketError && !entry.walletError)) {
      saveDeviceCopy(UMBRELLA_COPY, account ?? GUEST_COPY, next.map(({ id, market, position }) => ({ id, market, position })))
    }
  }, [account, groups])

  // The page this device last read paints at once (before the first paint after hydration), then the chain read replaces it.
  useLayoutEffect(() => {
    const copy = readDeviceCopy<{ id: string; market?: Market; position?: Position }[]>(UMBRELLA_COPY, account ?? GUEST_COPY)
    if (!copy || !groups.every((group) => copy.some((kept) => kept.id === group.id && kept.market))) return
    setEntries((current) =>
      current.some((entry) => entry.market)
        ? current
        : groups.map((group) => {
            const kept = copy.find((entry) => entry.id === group.id)
            return { ...group, wallet: account, market: kept?.market, position: kept?.position, marketError: false, walletError: false }
          }),
    )
    setLoaded(true)
  }, [account, groups])

  useEffect(() => {
    const refreshVisible = () => {
      if (!document.hidden) void refresh()
    }
    refreshVisible()
    document.addEventListener("visibilitychange", refreshVisible)
    const unsubscribe = subscribeChainProgress(refreshVisible)
    return () => {
      generation.current++
      unsubscribe()
      document.removeEventListener("visibilitychange", refreshVisible)
    }
  }, [refresh])

  const act = useCallback(
    async (entry: UmbrellaEntry, action: UmbrellaAction, amount = 0n) => {
      // A send of this page still pending after the long wait (the page opened again): nothing goes out twice.
      if (!account || sending.current || heldSendOn(window.location.pathname, { account, chainId: entry.deployments[0].chainId })) return false
      sending.current = true
      let status: UmbrellaTransaction = {
        wallet: account,
        marketId: entry.id,
        action,
        amount,
        phase: "wallet",
      }
      setTransaction(status)
      try {
        const chain = await import("./chain")
        // Past the long wait the send is held: still pending, the button locked, the wait going on until it lands.
        const { hash, executedAmount } = await followSendShowing(
          (follower) =>
            chain.sendUmbrellaAction(
              entry.deployments[0],
              account,
              action,
              amount,
              (hash, step) => {
                status = { ...status, hash, phase: "pending" }
                setTransaction(status)
                const kind = step === "Approval" ? undefined : UMBRELLA_INTENT_KIND[action]
                if (kind) {
                  void import("@/app/lib/intents/record-intent").then(({ recordSubmittedIntent }) =>
                    recordSubmittedIntent({ chainId: entry.deployments[0].chainId, wallet: account, txHash: hash, kind }),
                  )
                }
              },
              BigInt(entry.market?.priceUsd8 ?? 0),
              { follower },
            ),
          (isHeld) => {
            const { pending: _held, ...rest } = status
            status = isHeld ? { ...rest, pending: true } : rest
            setTransaction(status)
          },
        )
        // The receipt reads the amount the chain moved, when the logs show it.
        setTransaction({ ...status, hash, ...(executedAmount ? { amount: executedAmount } : {}), phase: "confirmed" })
        return true
      } catch (error) {
        if (error instanceof Error && error.name === "UmbrellaWalletUnavailable") walletGate.connect()
        const pending = isStillPending(error)
        const message = isWalletCancel(error)
          ? SEND_CANCELLED
          : (pending && error instanceof Error) || error instanceof SendNotFoundError
            ? error.message
            : error instanceof Error && error.name === "WaitForTransactionReceiptTimeoutError"
              ? "Receipt unavailable. Check the transaction hash before retrying."
              : "The transaction failed."
        setTransaction({ ...status, phase: "error", error: message, ...(pending ? { pending: true } : {}) })
        return false
      } finally {
        sending.current = false
        void refresh()
        // A load-balanced RPC can answer the first read from a node a block behind the receipt, leaving the old wallet balance on screen: read again once the next blocks are in.
        for (const delay of [4_000, 12_000]) setTimeout(() => void refresh(), delay)
      }
    },
    [account, refresh, walletGate],
  )

  return {
    account,
    loaded,
    /** False while the page shows the copy this device kept: actions wait for the chain read. */
    live: readFor === (account ?? GUEST_COPY),
    act,
    refresh,
    connect: walletGate.connect,
    clearTransaction: () => setTransaction(undefined),
    entries: entries.map((entry) => ({ ...entry, position: entry.wallet === account ? entry.position : undefined })),
    transaction: transaction?.wallet === account ? transaction : undefined,
    busy: transaction?.phase === "wallet" || transaction?.phase === "pending",
  }
}

export type UmbrellaSession = ReturnType<typeof useUmbrellaSession>
export const UmbrellaContext = createContext<UmbrellaSession | null>(null)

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
