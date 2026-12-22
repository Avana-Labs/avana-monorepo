"use client"

import { useEffect, useState } from "react"
import { api } from "@/convex/_generated/api"
import { useMarketsLoadState, type MarketsLoadState } from "@/app/lib/avana-session/use-markets-load-state"
import { onReadsDue, sharedReader } from "@/app/lib/chain/shared-reads"
import { chainIds } from "@/app/lib/chains"
import { PRICES_STALE_AFTER_MS, usePublicRead } from "@/app/lib/convex/public-reads"
import { useSharedQuery } from "@/app/lib/convex/shared-client-query"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_FAILURE_EVENT } from "@/app/lib/sandbox-mode/session-signals"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { useActiveChainKey } from "@/app/lib/web3/active-chain"

/**
 * The site's health as the footer's status link shows it (empty-states spec, section 5, Josue 2 Dec 2026), from the
 * signals the action cards use: market data, oracle prices and the wallet's reads.
 */
export type SiteHealth = "operational" | "degraded" | "outage"

/** `prices.getPriceStatus`: undefined until it answers, null when the read failed. */
export type PriceStatusRead = { updatedAt: number | null; staleAfterMs: number; count: number } | null | undefined

const NO_ARGS = {}

/** How often the price age and the wallet's chain are checked again while the page is visible. */
export const SITE_HEALTH_CHECK_MS = 60_000

/**
 * "outage" when market data can't load at all: no answer within the markets timeout (`useMarketsLoadState`), no Convex
 * deployment, no market indexed, or a Sandbox engine that failed to start. "degraded" when it loads but the prices are
 * stale or missing (the rule of `usePriceFreshness`), or the wallet's chain does not answer. "operational" otherwise;
 * null while the market data is still loading.
 */
export function siteHealthOf({
  markets,
  priceStatus,
  walletReadsFailed,
  now,
}: {
  markets: MarketsLoadState
  priceStatus: PriceStatusRead
  walletReadsFailed: boolean
  now: number
}): SiteHealth | null {
  if (markets === "failed" || priceStatus?.count === 0) return "outage"
  if (markets === "loading") return null
  const pricesStale =
    priceStatus === null ||
    (priceStatus !== undefined &&
      (priceStatus.updatedAt == null || now - priceStatus.updatedAt > priceStatus.staleAfterMs))
  return pricesStale || walletReadsFailed ? "degraded" : "operational"
}

/**
 * The site's health, live. Chain modes read the oracle's status through the one shared Convex client (the query the
 * price provider already subscribes to, so a page that reads prices adds nothing) and, for a signed-in wallet, ask its
 * chain for the block number, as its balance reads do. Sandbox runs in this tab: its health is the engine starting.
 */
export function useSiteHealth(): SiteHealth | null {
  const sandbox = useIsSandbox()
  const sandboxFailed = useSandboxFailed(sandbox)
  const copy = usePublicRead("prices:getPriceStatus", sandbox ? null : NO_ARGS)
  const subscribed = useSharedQuery(api.prices.getPriceStatus, copy?.status === "failed" ? {} : "skip") as PriceStatusRead
  const read = copy?.status === "ready" ? (copy.value as PriceStatusRead) : subscribed
  const priceStatus = read && { ...read, staleAfterMs: Math.max(read.staleAfterMs, PRICES_STALE_AFTER_MS) }
  const markets = useMarketsLoadState(sandbox || priceStatus !== undefined, 0)
  const now = useVisibleNow(SITE_HEALTH_CHECK_MS)
  const { isSignedIn } = useSiweAuth()
  const walletReadsFailed = useChainUnreachable(!sandbox && isSignedIn)
  return siteHealthOf({ markets: sandboxFailed ? "failed" : markets, priceStatus, walletReadsFailed, now })
}

/** Renders nothing: reports the health to the footer, which loads this module only once the page is idle. */
export function SiteHealthSource({ onChange }: { onChange: (health: SiteHealth | null) => void }) {
  const health = useSiteHealth()
  useEffect(() => {
    onChange(health)
  }, [health, onChange])
  return null
}

/** Whether this tab's Sandbox engine reported that it failed to start. A Retry mounts the footer's source again. */
function useSandboxFailed(enabled: boolean): boolean {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!enabled) return
    const onFailure = () => setFailed(true)
    window.addEventListener(SANDBOX_FAILURE_EVENT, onFailure)
    return () => window.removeEventListener(SANDBOX_FAILURE_EVENT, onFailure)
  }, [enabled])
  return enabled && failed
}

/** The current time, moved on every `intervalMs` and when the tab shows again; a hidden tab keeps its last time. */
function useVisibleNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") setNow(Date.now())
    }
    const timer = window.setInterval(tick, intervalMs)
    document.addEventListener("visibilitychange", tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [intervalMs])
  return now
}

/** Failed chain checks in a row before the footer says Degraded: one rate-limited read during a faucet burst flipped it (S6). */
export const CHAIN_FAILURES_BEFORE_DEGRADED = 2

/**
 * Whether the active chain failed its last checks (`CHAIN_FAILURES_BEFORE_DEGRADED` in a row), read through the client
 * the wallet's balances and positions use, whenever they are read again (no request of its own: it is the block they are
 * read at), and once more soon after a first failure. A chain without an RPC on this network has nothing to read, so it never fails.
 */
function useChainUnreachable(enabled: boolean): boolean {
  const chainId = chainIds()[useActiveChainKey()]
  const [result, setResult] = useState<{ chainId: number; failures: number } | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => (enabled ? onReadsDue(() => setRetry((n) => n + 1)) : undefined), [enabled])
  useEffect(() => {
    if (result?.failures !== 1) return
    const timer = window.setTimeout(() => setRetry((n) => n + 1), 10_000)
    return () => window.clearTimeout(timer)
  }, [result])
  useEffect(() => {
    const reader = enabled ? sharedReader(chainId) : null
    if (!reader) return
    let cancelled = false
    reader.getBlockNumber().then(
      () => {
        if (!cancelled) setResult({ chainId, failures: 0 })
      },
      () => {
        if (!cancelled)
          setResult((prev) => ({ chainId, failures: (prev?.chainId === chainId ? prev.failures : 0) + 1 }))
      },
    )
    return () => {
      cancelled = true
    }
  }, [enabled, chainId, retry])
  return enabled && result?.chainId === chainId && result.failures >= CHAIN_FAILURES_BEFORE_DEGRADED
}
