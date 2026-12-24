"use client"

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { isAddress, type Address } from "viem"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { sharedQueryOnce, useSharedQuery } from "@/app/lib/convex/shared-client-query"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { getAppSettings, setAppSettings, type HealthFactorAlert } from "@/app/lib/settings/app-settings"
import { currentHref } from "@/app/lib/stored-links"
import { usePriceFor } from "@/app/lib/prices/token-prices-context"
import { readStakesCopy } from "@/app/lib/umbrella/use-umbrella-stakes"
import { chainUmbrellaDeployments, type UmbrellaStake } from "@/app/lib/umbrella/stake-read"
import type { Digest, DigestItem } from "./notification-digest"
import { setSandboxPositionAlert, useSandboxAlertArgs } from "./use-notification-feed"

export type AskAiQuota = { used: number; limit: number }

export type NotificationDigest = {
  wallet: string | null
  sandbox: boolean
  /** Undefined while loading, null when the read failed. */
  digest: Digest | null | undefined
  /** Ask AI questions used and allowed today; null when not known (Sandbox, signed out). */
  quota: AskAiQuota | null
  setPositionAlert(key: string, below: HealthFactorAlert): void
}

/** The wallet's drawer digest, shared by the drawer, the bell's dot and the critical banner. */
export function useNotificationDigest(): NotificationDigest {
  const sandbox = useIsSandbox()
  const { authedWallet, isSignedIn } = useSiweAuth()
  const wallet = sandbox ? SANDBOX_WALLET_ADDRESS : isSignedIn && authedWallet ? authedWallet : null
  const alerts = useSandboxAlertArgs()
  const digest = useDigestRead(wallet, sandbox, alerts)
  // The quota is the wallet's own (its session's subject); the Sandbox wallet has none.
  const served = useTabRead(api.askAI.quota, wallet && !sandbox ? {} : "skip") as
    | { used: number; limit: number }
    | null
    | undefined
  const quota = served && Number.isFinite(served.limit) && served.limit > 0 ? { used: served.used, limit: served.limit } : null

  // Convex has no Umbrella data: a chain wallet's finished cooldowns come from the stake read the Portfolio already
  // makes (stake-read.ts), shared by every caller and read again only on tab focus.
  const stakes = useChainUmbrellaStakes(!sandbox && wallet && isAddress(wallet) ? (wallet as Address) : null)
  const priceFor = usePriceFor()
  const merged = useMemo(() => {
    if (!digest || stakes.length === 0) return digest
    const ready = cooldownReadyItems(stakes, Date.now(), priceFor)
    return ready.length === 0 ? digest : { ...digest, needs: [...ready, ...digest.needs] }
  }, [digest, priceFor, stakes])

  // A chain wallet's level goes in its Settings (synced to its profile); the Sandbox wallet's stays with its session.
  const setPositionAlert = useCallback(
    (key: string, below: HealthFactorAlert) => {
      if (sandbox) {
        setSandboxPositionAlert(key, below)
        return
      }
      const current = getAppSettings().alerts.positions ?? []
      setAppSettings({ alerts: { positions: [...current.filter((p) => p.key !== key), { key, below }] } })
    },
    [sandbox],
  )

  return { wallet, sandbox, digest: merged, quota, setPositionAlert }
}

/** How often a visible tab asks for the digest again when nothing it shows changed (cost: one call per tab per 5 min). */
export const DIGEST_REFRESH_MS = 5 * 60_000

/*
 * The chain digest's last answer per wallet and alert levels, kept for the tab: the bell, the banner and the drawer read
 * the same answer, so the drawer opens on its numbers (Josue, 22 Dec: no "Loading…"), and callers mounting together
 * share one request.
 */
const digestAnswers = new Map<string, Digest | null>()
const digestAsking = new Map<string, Promise<void>>()
const digestListeners = new Set<() => void>()
const subscribeDigest = (listener: () => void) => {
  digestListeners.add(listener)
  return () => {
    digestListeners.delete(listener)
  }
}
const withCurrentHref = (item: DigestItem): DigestItem => ({ ...item, href: currentHref(item.href) })
/** The digest with every link it shows at today's address (a notification keeps the one it was saved with). */
export function withCurrentHrefs(digest: Digest): Digest {
  return {
    ...digest,
    needs: digest.needs.map(withCurrentHref),
    watch: digest.watch.map(withCurrentHref),
    critical: digest.critical && withCurrentHref(digest.critical),
  }
}
function askDigest(key: string): Promise<void> {
  const asking = digestAsking.get(key)
  if (asking) return asking
  const answered = (value: Digest | null) => {
    digestAnswers.set(key, value)
    for (const listener of [...digestListeners]) listener()
  }
  const request = sharedQueryOnce(api.wallet.notifications.digest, JSON.parse(key)).then(
    (value) => {
      if (value !== undefined) answered(value && withCurrentHrefs(value as Digest))
    },
    () => answered(null),
  )
  const done = request.finally(() => digestAsking.delete(key))
  digestAsking.set(key, done)
  return done
}

/**
 * COST: the digest is asked, not watched. It reads the markets' and reserves' rows the sampler rewrites every sample, so
 * a live query re-ran for every signed-in tab on each sample. It is asked again when the wallet's notifications change
 * (the tab's one personal query watches them already: a health or rate alert lands there first), on the tab coming back
 * into view, and every 5 minutes while visible. The Sandbox answers in the tab and stays live.
 */
function useDigestRead(wallet: string | null, sandbox: boolean, alerts: Record<string, unknown>): Digest | null | undefined {
  const args = wallet ? { wallet, ...alerts } : null
  const key = args ? JSON.stringify(args) : null
  const live = useSharedQuery(api.wallet.notifications.digest, sandbox && args ? (args as never) : "skip") as Digest | null | undefined
  // The tab's own feed: shares the one personal subscription, so watching it here costs nothing.
  const feed = useTabRead(api.wallet.notifications.list, !sandbox && wallet ? { wallet, limit: 100 } : "skip")
  const answer = useSyncExternalStore(
    subscribeDigest,
    () => (key === null ? undefined : digestAnswers.get(key)),
    () => undefined,
  )
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (sandbox || key === null) return
    const again = () => {
      if (document.visibilityState === "visible") setTick((n) => n + 1)
    }
    const timer = setInterval(again, DIGEST_REFRESH_MS)
    document.addEventListener("visibilitychange", again)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", again)
    }
  }, [sandbox, key])
  useEffect(() => {
    if (sandbox || key === null) return
    void askDigest(key)
  }, [sandbox, key, feed, tick])
  if (sandbox) return live
  return answer
}

/** A finished cooldown whose withdrawal window is still open needs the wallet; one closing within a day ranks higher. */
export function cooldownReadyItems(
  stakes: readonly UmbrellaStake[],
  now: number,
  priceFor: (symbol: string) => number | undefined,
): DigestItem[] {
  const day = 24 * 60 * 60 * 1000
  return stakes.flatMap((stake): DigestItem[] => {
    const { cooldownEndsAt, windowEndsAt } = stake
    if (!stake.inCooldown || cooldownEndsAt === undefined || now < cooldownEndsAt) return []
    if (windowEndsAt !== undefined && now >= windowEndsAt) return []
    const price = priceFor(stake.symbol)
    return [
      {
        id: `cooldown-ready:${stake.id}:${cooldownEndsAt}`,
        kind: "cooldown-ready",
        urgency: windowEndsAt !== undefined && windowEndsAt - now < day ? 80 : 60,
        subject: stake.symbol,
        href: "/umbrella",
        at: cooldownEndsAt,
        ...(price ? { amountUsd: stake.amount * price } : {}),
        ...(windowEndsAt !== undefined ? { endsAt: windowEndsAt } : {}),
      },
    ]
  })
}

const NO_STAKES: UmbrellaStake[] = []
let stakeStore: { account: Address | null; stakes: UmbrellaStake[] } = { account: null, stakes: NO_STAKES }
const stakeListeners = new Set<() => void>()
/** The last chain read started, so the drawer, bell and banner mounting together read once. */
let lastStakeRead = { account: null as Address | null, at: 0 }
const setStakes = (account: Address, stakes: UmbrellaStake[]) => {
  stakeStore = { account, stakes }
  for (const listener of stakeListeners) listener()
}
const subscribeStakes = (listener: () => void) => {
  stakeListeners.add(listener)
  return () => stakeListeners.delete(listener)
}

/** One shared Umbrella stake read for the chrome's digest callers: this device's copy first, then the chain. */
function useChainUmbrellaStakes(account: Address | null): UmbrellaStake[] {
  const store = useSyncExternalStore(subscribeStakes, () => stakeStore, () => stakeStore)
  useEffect(() => {
    if (!account) return
    const deployments = chainUmbrellaDeployments()
    if (deployments.length === 0) return
    if (stakeStore.account !== account) setStakes(account, readStakesCopy(account) ?? NO_STAKES)
    let live = true
    const read = () => {
      if (document.hidden) return
      const now = Date.now()
      if (lastStakeRead.account === account && now - lastStakeRead.at < 5_000) return
      lastStakeRead = { account, at: now }
      void import("@/app/lib/umbrella/stake-read")
        .then(({ readUmbrellaStakes }) => readUmbrellaStakes(deployments, account))
        .then((stakes) => {
          if (live) setStakes(account, stakes)
        })
        .catch(() => undefined)
    }
    read()
    document.addEventListener("visibilitychange", read)
    return () => {
      live = false
      document.removeEventListener("visibilitychange", read)
    }
  }, [account])
  return account && store.account === account ? store.stakes : NO_STAKES
}
