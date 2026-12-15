"use client"

import { useEffect, useMemo, useRef } from "react"
import { useAction, useConvexAuth} from "convex/react"
import type { Address } from "viem"
import { api } from "@/convex/_generated/api"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { everyWhileVisible } from "@/app/lib/chain/visible-interval"
import { useLendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useWalletActivity } from "@/app/lib/activity/use-wallet-activity"
import { readChainLendPositions, type LendHubAsset } from "@/app/lib/lend-system/chain-lend-positions"
import {
  lendPrincipal,
  lendHistoryShares,
  advanceLendBasis,
  type LendBasisCursor,
  type OlderHistoryLike,
} from "@/app/lib/lend-system/lend-principal"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

/** How often the wallet's supplies are re-read at the chain head. */
export const LEND_POSITIONS_REFRESH_MS = 15_000

const isAddress = (value: string): value is Address => /^0x[0-9a-fA-F]{40}$/.test(value)

const refreshListeners = new Set<() => void>()

/** Asks the lend positions reader to re-read the chain now (after a lend transaction confirms). */
export function requestLendPositionsRefresh() {
  for (const listener of refreshListeners) listener()
}

/**
 * Keeps the lend session's positions in step with the chain on both app chains: services/convex names the Hub assets
 * and their lend reserves (`hubAssets.list`), the Lend Spokes give the wallet's supplies. Re-read every
 * {@link LEND_POSITIONS_REFRESH_MS} while the tab is visible, when it becomes visible again, when the markets change and
 * on {@link requestLendPositionsRefresh}. A guest reads nothing.
 *
 * Lend principal reconciles finalized history with a resumable cursor and a separate accounting read budget.
 */
export function useChainLendPositions(walletId: string) {
  const { isAuthenticated } = useConvexAuth()
  const session = useLendSessionContext()
  const { hydratePositions, state } = session
  const wallet = isAddress(walletId) ? walletId : undefined
  const hubAssets = useFastQuery(api.hubAssets.list, wallet ? {} : "skip") as readonly LendHubAsset[] | undefined
  const older = useAction(api.wallet.history.older) as unknown as (args: {
    chainId: number
    wallet: string
    before?: string
    basis: true
  }) => Promise<OlderHistoryLike>
  const activity = useWalletActivity(walletId)
  const principal = useRef<{
    wallet: string
    value: { units: Record<string, number>; shares: ReadonlyMap<string, bigint> } | null
  } | null>(null)
  const basis = useRef<{ wallet: string; cursors: Map<number, LendBasisCursor> } | null>(null)

  // Stable keys, so the history is not read again on every Convex update.
  const marketsKey = useMemo(
    () => (hubAssets ?? []).map((a) => `${a.chainId}:${a.slug}:${a.lendReserves.length}`).join(","),
    [hubAssets],
  )
  const latestLendKeys = useMemo(
    () =>
      activity.rows
        .filter((r) => r.product === "lend")
        .map((r) => r.id)
        .join(","),
    [activity.rows],
  )

  useEffect(() => {
    if (!isAuthenticated || !wallet || !hubAssets) return
    let cancelled = false
    let inFlight = false
    const chains = [...new Set(hubAssets.map((a) => a.chainId))]
    const previous = basis.current?.wallet === wallet ? basis.current.cursors : new Map<number, LendBasisCursor>()
    const cursors = new Map(chains.map((chainId) => {
      const prior = previous.get(chainId)
      const cursor: LendBasisCursor = prior?.done
        ? { records: new Map(prior.records), anchor: prior.head, done: false }
        : { ...prior, records: new Map(prior?.records), done: false }
      return [chainId, cursor]
    }))
    basis.current = { wallet, cursors }
    principal.current = { wallet, value: null }
    const tick = async () => {
      if (cancelled || inFlight || [...cursors.values()].every((cursor) => cursor.done)) return
      inFlight = true
      try {
        await Promise.allSettled([...cursors].map(([chainId, cursor]) => advanceLendBasis(older, chainId, wallet, cursor)))
        if (cancelled || ![...cursors.values()].every((cursor) => cursor.done)) return
        const history = new Map([...cursors].map(([chainId, cursor]) => [chainId, [...cursor.records.values()]]))
        const keys = new Set([...history.values()].flatMap((records) => records.map((r) => r.key)))
        if (!latestLendKeys || latestLendKeys.split(",").every((key) => keys.has(key))) {
          principal.current = {
            wallet,
            value: { units: lendPrincipal(wallet, history, hubAssets), shares: lendHistoryShares(wallet, history) },
          }
        } else {
          // The recent index and archive can catch up on different ticks. Resume from their shared head.
          for (const cursor of cursors.values()) {
            cursor.done = false
            cursor.before = undefined
            cursor.anchor = cursor.head
          }
        }
      } catch {
        // Keep earnings unavailable if the archive contains data we cannot reconcile.
      } finally {
        inFlight = false
      }
    }
    void tick()
    const stop = everyWhileVisible(() => void tick(), LEND_POSITIONS_REFRESH_MS)
    return () => {
      cancelled = true
      stop()
    }
    // hubAssets is read through marketsKey: its markets, not its live numbers, decide the principal.
  }, [wallet, marketsKey, latestLendKeys, older, isAuthenticated])

  // The latest Hub assets, read at each tick: a Convex update of their live numbers does not restart the timer or
  // trigger an extra chain read; a change of markets (marketsKey) does.
  const latestHubAssets = useRef(hubAssets)
  latestHubAssets.current = hubAssets
  const latestMarkets = useRef(state.markets)
  latestMarkets.current = state.markets
  // Read once the market snapshot has landed; a Hub asset it lacks is reported unread rather than awaited.
  const readable = hubAssets?.filter((asset) => chainPublicClient(asset.chainId))
  const loaded = readable !== undefined && (readable.length === 0 || readable.some((asset) => state.markets[asset.slug] !== undefined))

  useEffect(() => {
    if (!wallet || !loaded) return
    let cancelled = false
    let inFlight = false
    let refreshQueued = false
    const read = () => {
      const hubAssets = latestHubAssets.current
      if (!hubAssets || cancelled) return
      if (inFlight) {
        refreshQueued = true
        return
      }
      inFlight = true
      readChainLendPositions({ client: chainPublicClient, wallet, hubAssets, withShares: true })
        .then((next) => {
          const basis = principal.current?.wallet === wallet ? principal.current.value : null
          const p = basis && Object.fromEntries(hubAssets.flatMap((asset) => {
            if (!(asset.slug in basis.units)) return []
            const matches = asset.lendReserves.every(({ spoke, reserveId }) => {
              const key = `${asset.chainId}:${spoke.toLowerCase()}:${reserveId}`
              return next.shares?.[key] === (basis.shares.get(key) ?? 0n)
            })
            return matches ? [[asset.slug, basis.units[asset.slug]]] : []
          }))
          const unread = hubAssets
            .filter((asset) => chainPublicClient(asset.chainId) && (next.supplied[asset.slug] === undefined || (next.supplied[asset.slug] > 0 && !latestMarkets.current[asset.slug])))
            .map((asset) => asset.slug)
          if (!cancelled) hydratePositions({ ...next, principal: p }, unread)
        })
        .catch(() => {
          // Unreadable now; the next read tries again.
        })
        .finally(() => {
          inFlight = false
          if (refreshQueued) {
            refreshQueued = false
            read()
          }
        })
    }
    read()
    // A hidden tab reads nothing; it catches up as soon as it is visible again.
    const stop = everyWhileVisible(read, LEND_POSITIONS_REFRESH_MS)
    refreshListeners.add(read)
    return () => {
      cancelled = true
      stop()
      refreshListeners.delete(read)
    }
  }, [wallet, loaded, marketsKey, hydratePositions])
}
