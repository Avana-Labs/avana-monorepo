"use client"

import { useEffect, useMemo, useRef } from "react"
import { useAction, useConvexAuth} from "convex/react"
import type { Address } from "viem"
import { api } from "@/convex/_generated/api"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { readDeviceCopy, saveDeviceCopy } from "@/app/lib/chain/device-copy"
import { createRetry, onActionMined, onReadsDue, sharedReader, startFreshReads } from "@/app/lib/chain/shared-reads"
import { useLendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useWalletActivity } from "@/app/lib/activity/use-wallet-activity"
import { readChainLendPositions, type ChainLendRead, type LendHubAsset } from "@/app/lib/lend-system/chain-lend-positions"
import {
  lendPrincipal,
  lendHistoryShares,
  advanceLendBasis,
  type LendBasisCursor,
  type OlderHistoryLike,
} from "@/app/lib/lend-system/lend-principal"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

/** Waits before the history archive is asked again, doubling each time in a row up to the longest. */
const HISTORY_RETRY_MS = 15_000
const HISTORY_RETRY_MAX_MS = 300_000
/** Errors in a row after which the archive is left alone until the wallet's history changes (S7-121). */
const HISTORY_MAX_ERRORS = 4
/** Pages read in one go before the archive gets a pause. */
const HISTORY_PAGES_AT_ONCE = 10
const DEVICE_COPY = "lend"
const BASIS_COPY = "lend-basis"

const isAddress = (value: string): value is Address => /^0x[0-9a-fA-F]{40}$/.test(value)

const refreshListeners = new Set<() => void>()

/** Asks the lend positions reader to re-read the chain now (after a lend transaction confirms). */
export function requestLendPositionsRefresh() {
  for (const listener of refreshListeners) listener()
}

/**
 * Keeps the lend session's positions in step with the chain on both app chains: services/convex names the Hub assets
 * and their lend reserves (`hubAssets.list`), the Lend Spokes give the wallet's supplies. The last reading on this device
 * paints first; the chain is read on mount, when an action is mined, on {@link requestLendPositionsRefresh}, when the
 * markets change and on the page's shared clock. A guest reads nothing.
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
  const principal = useRef<{ wallet: string; value: LendBasis | null } | null>(null)
  /** Draws the wallet's supplies again: the principal arrived, and the reads behind them are already answered. */
  const redraw = useRef<(() => void) | null>(null)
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
    let errors = 0
    let waits = 0
    let timer: ReturnType<typeof setTimeout> | undefined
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
    // The last principal stands until the new one is known: it counts only while its shares are the chain's.
    if (principal.current?.wallet !== wallet) principal.current = { wallet, value: readBasisCopy(wallet) }
    // COST: this device already added up every lend action the wallet's recent activity names, so the history is not
    // read again. It was read in full on every page load (an action per chain per page of 100 records, each with a
    // rate-limit write); now it is read once per device and again only after a new supply or withdrawal.
    const known = readBasisKeys(wallet)
    if (principal.current.value && known && latestLendKeys.split(",").every((key) => !key || known.has(key))) return
    const allDone = () => [...cursors.values()].every((cursor) => cursor.done)
    const again = () => {
      clearTimeout(timer)
      if (cancelled || errors >= HISTORY_MAX_ERRORS) return
      timer = setTimeout(() => void tick(), Math.min(HISTORY_RETRY_MS * 2 ** waits++, HISTORY_RETRY_MAX_MS))
    }
    const tick = async () => {
      if (cancelled || inFlight || allDone() || document.visibilityState === "hidden") return
      inFlight = true
      try {
        for (let page = 0; page < HISTORY_PAGES_AT_ONCE && !cancelled && !allDone(); page++) {
          const pages = await Promise.allSettled([...cursors].map(([chainId, cursor]) => advanceLendBasis(older, chainId, wallet, cursor)))
          if (pages.some((result) => result.status === "rejected")) {
            errors++
            break
          }
          errors = 0
          if (pages.some((result) => result.status === "fulfilled" && !result.value)) break
        }
        if (cancelled || !allDone()) return
        const history = new Map([...cursors].map(([chainId, cursor]) => [chainId, [...cursor.records.values()]]))
        const keys = new Set([...history.values()].flatMap((records) => records.map((r) => r.key)))
        if (!latestLendKeys || latestLendKeys.split(",").every((key) => keys.has(key))) {
          principal.current = {
            wallet,
            value: { units: lendPrincipal(wallet, history, hubAssets), shares: lendHistoryShares(wallet, history) },
          }
          saveDeviceCopy(BASIS_COPY, wallet, { ...principal.current.value, shares: [...principal.current.value!.shares], keys: [...keys] })
          redraw.current?.()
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
        if (!allDone()) again()
      }
    }
    // A hidden tab asks nothing; on the way back it goes on from where it was.
    const onVisible = () => {
      if (document.visibilityState === "visible" && errors < HISTORY_MAX_ERRORS) void tick()
    }
    void tick()
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      cancelled = true
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
    // hubAssets is read through marketsKey: its markets, not its live numbers, decide the principal.
  }, [wallet, marketsKey, latestLendKeys, older, isAuthenticated])

  // The latest Hub assets, used at each read: a Convex update of their live numbers triggers no chain read; a change of
  // markets (marketsKey) does.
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
    let shown = false
    const copy = readDeviceCopy<{ read: ChainLendRead; unread: string[] }>(DEVICE_COPY, wallet)
    if (copy) {
      shown = true
      hydratePositions(copy.read, copy.unread)
    }
    const read = () => {
      const hubAssets = latestHubAssets.current
      if (!hubAssets || cancelled) return
      if (inFlight) {
        refreshQueued = true
        return
      }
      inFlight = true
      readChainLendPositions({ client: sharedReader, wallet, hubAssets, withShares: true })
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
          if (cancelled) return
          const failed = hubAssets.some((asset) => chainPublicClient(asset.chainId) && next.supplied[asset.slug] === undefined)
          if (failed) retry.failed()
          else retry.worked()
          // Nothing answered (the RPC is down): the last figures stay instead of a page of unread markets.
          if (shown && Object.keys(next.supplied).length === 0) return
          shown = true
          const { supplied, walletBalances } = next
          if (Object.keys(supplied).length > 0) {
            saveDeviceCopy(DEVICE_COPY, wallet, { read: { supplied, walletBalances, principal: p }, unread })
          }
          hydratePositions({ ...next, principal: p }, unread)
        })
        .catch(() => retry.failed())
        .finally(() => {
          inFlight = false
          if (refreshQueued) {
            refreshQueued = false
            read()
          }
        })
    }
    const retry = createRetry(read)
    const onRequest = () => {
      startFreshReads()
      read()
    }
    read()
    redraw.current = read
    const offs = [onReadsDue(read), onActionMined(read)]
    refreshListeners.add(onRequest)
    return () => {
      cancelled = true
      redraw.current = null
      retry.stop()
      for (const off of offs) off()
      refreshListeners.delete(onRequest)
    }
  }, [wallet, loaded, marketsKey, hydratePositions])
}

/** What the wallet put in per market, and the shares its history adds up to. */
type LendBasis = { units: Record<string, number>; shares: ReadonlyMap<string, bigint> }

/** The history records the device's principal was added up from; null for a copy saved before they were kept. */
function readBasisKeys(wallet: string): ReadonlySet<string> | null {
  const keys = readDeviceCopy<{ keys?: string[] }>(BASIS_COPY, wallet)?.keys
  return keys ? new Set(keys) : null
}

function readBasisCopy(wallet: string): LendBasis | null {
  const copy = readDeviceCopy<{ units: Record<string, number>; shares: [string, bigint][] }>(BASIS_COPY, wallet)
  return copy && { units: copy.units, shares: new Map(copy.shares) }
}
