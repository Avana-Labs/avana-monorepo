"use client"

import { useEffect, useMemo, useState } from "react"
import { isAddress } from "viem"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { subscribeChainProgress } from "@/app/lib/routers/wallet-steps"
import { safeReadParsed, safeSetItem } from "@/app/lib/safe-local-storage"
import { sandboxUmbrellaStakeRows } from "@/app/lib/sandbox-mode/umbrella-stake-rows"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { useOptionalAvanaSessions as useOptionalSandboxSessions } from "@sandbox/app/lib/avana-session/avana-sessions-context"
import { chainUmbrellaDeployments, sandboxStakeCooldown, stakeInCooldown, type UmbrellaStake } from "./stake-read"

/** A wallet's stake in one Umbrella reserve, valued: a Portfolio row and a part of net value. */
export type UmbrellaStakeRow = UmbrellaStake & { valueUsd: number; priceUnavailable: boolean }

type SandboxTranche = { endsAt?: number; windowEndsAt?: number; amountUsd?: number }
const SANDBOX_ROW_PREFIX = "umbrella-stake:"

const copyKey = (account: string) => `avana:umbrella-stakes:v1:${account.toLowerCase()}`
const isStake = (row: unknown): row is UmbrellaStake =>
  typeof row === "object" &&
  row !== null &&
  typeof (row as UmbrellaStake).id === "string" &&
  typeof (row as UmbrellaStake).symbol === "string" &&
  Number.isFinite((row as UmbrellaStake).amount)

/** The stakes last read for this wallet on this device, so the Portfolio paints them before the chain answers. */
export function readStakesCopy(account: string): UmbrellaStake[] | null {
  return safeReadParsed<UmbrellaStake[] | null>(
    copyKey(account),
    (raw) => {
      const rows: unknown = JSON.parse(raw)
      if (!Array.isArray(rows) || !rows.every(isStake)) throw new Error("bad copy")
      return rows
    },
    () => null,
  )
}

/**
 * The wallet's Umbrella stakes, in Sandbox (the tab's own) and on a chain (read from the stake tokens, painted first
 * from this device's last read). `loaded` is false only while a chain wallet has neither a copy nor an answer, so net
 * value never counts a stake as zero while it is still being read.
 */
export function useUmbrellaStakes(): { rows: UmbrellaStakeRow[]; totalUsd: number; loaded: boolean } {
  const sandbox = useIsSandbox()
  const priceFor = useCanonicalPriceFor()
  const sandboxUmbrella = (
    useOptionalSandboxSessions() as
      | {
          umbrella?: Parameters<typeof sandboxUmbrellaStakeRows>[0] & {
            positions?: Record<string, { amount: number; tranches?: SandboxTranche[] }>
          }
        }
      | null
      | undefined
  )?.umbrella
  const signedWallet = useSiweToken()?.wallet
  const account = !sandbox && signedWallet && isAddress(signedWallet) ? signedWallet : null
  const [deployments] = useState(() => chainUmbrellaDeployments())
  const [chain, setChain] = useState<{ account: string; stakes: UmbrellaStake[] } | null>(null)

  useEffect(() => {
    if (!account || deployments.length === 0) return
    const copy = readStakesCopy(account)
    if (copy) setChain({ account, stakes: copy })
    let live = true
    const read = () => {
      if (document.hidden) return
      void import("./stake-read")
        .then(({ readUmbrellaStakes }) => readUmbrellaStakes(deployments, account))
        .then((stakes) => {
          if (!live) return
          setChain({ account, stakes })
          safeSetItem(copyKey(account), JSON.stringify(stakes))
        })
        .catch(() => {
          // The read failed: the device copy (or nothing) stays; the next block or tab focus reads again.
        })
    }
    read()
    document.addEventListener("visibilitychange", read)
    const unsubscribe = subscribeChainProgress(read)
    return () => {
      live = false
      unsubscribe()
      document.removeEventListener("visibilitychange", read)
    }
  }, [account, deployments])

  return useMemo(() => {
    const now = Date.now()
    if (sandbox) {
      const rows = sandboxUmbrellaStakeRows(sandboxUmbrella, priceFor).map((row) => ({
        id: row.id,
        symbol: row.symbol,
        amount: row.amount,
        // The tab's own tranches, as the Umbrella page reads them: a Sandbox cooldown read as none here.
        ...sandboxStakeCooldown(sandboxUmbrella?.positions?.[row.id.slice(SANDBOX_ROW_PREFIX.length)]?.tranches, now),
        valueUsd: row.valueUsd,
        priceUnavailable: Boolean(row.priceUnavailable),
      }))
      return { rows, totalUsd: sum(rows), loaded: true }
    }
    if (!account || deployments.length === 0) return { rows: [], totalUsd: 0, loaded: true }
    if (chain?.account !== account) return { rows: [], totalUsd: 0, loaded: false }
    const rows = chain.stakes.map((stake) => {
      const price = priceFor(stake.symbol)
      // A device copy can hold a cooldown whose window has since closed.
      const { cooldownEndsAt, windowEndsAt, ...rest } = stake
      const inCooldown = stakeInCooldown(stake, now)
      return {
        ...rest,
        inCooldown,
        ...(inCooldown ? { cooldownEndsAt, windowEndsAt } : {}),
        valueUsd: price ? stake.amount * price : 0,
        priceUnavailable: !price,
      }
    })
    return { rows, totalUsd: sum(rows), loaded: true }
  }, [account, chain, deployments.length, priceFor, sandbox, sandboxUmbrella])
}

const sum = (rows: readonly UmbrellaStakeRow[]) =>
  rows.reduce((total, row) => (row.priceUnavailable || !(row.valueUsd > 0) ? total : total + row.valueUsd), 0)
