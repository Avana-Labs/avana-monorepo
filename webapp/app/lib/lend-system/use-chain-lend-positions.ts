"use client"

import { useEffect, useMemo, useRef } from "react"
import { useAction, useConvexAuth} from "convex/react"
import type { Address } from "viem"
import { api } from "@/convex/_generated/api"
import { hasChainRpc } from "@/app/lib/chain/chain-rpc"
import { readDeviceCopy, saveDeviceCopy } from "@/app/lib/chain/device-copy"
import { createRetry, onActionMined, onReadsDue, sharedReader, startFreshReads } from "@/app/lib/chain/shared-reads"
import { useLendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useWalletActivity } from "@/app/lib/activity/use-wallet-activity"
import type { ChainLendRead, LendHubAsset } from "@/app/lib/lend-system/chain-lend-positions"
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
const HISTORY_MAX_ERRORS = 4
/** Pages read in one go before the archive gets a pause. */
const HISTORY_PAGES_AT_ONCE = 10
const DEVICE_COPY = "lend"
const BASIS_COPY = "lend-basis"

const isAddress = (value: string): value is Address => /^0x[0-9a-fA-F]{40}$/.test(value)

/** The reader and its ABIs load with the first read: a page with no chain wallet (a guest's, the Sandbox's) never loads them. */
const loadLendReader = () => import("@/app/lib/lend-system/chain-lend-positions")

const refreshListeners = new Set<() => void>()

export function requestLendPositionsRefresh() {
  for (const listener of refreshListeners) listener()
}

/** Lend principal reconciles finalized history with a resumable cursor and a separate accounting read budget. */
export function useChainLendPositions(walletId: string) {
  const { isAuthenticated } = useConvexAuth()
  const session = useLendSessionContext()
  const { hydratePositions, state } = session
  const wallet = isAddress(walletId) ? walletId : undefined
  const hubAssets = useFastQuery(api.hubAssets.list, wallet ? {} : "skip", { persist: true }) as readonly LendHubAsset[] | undefined
  const older = useAction(api.wallet.history.older) as unknown as (args: {
    chainId: number
    wallet: string
    before?: string
    basis: true
  }) => Promise<OlderHistoryLike>
  const activity = useWalletActivity(walletId)
  const principal = useRef<{ wallet: string; value: LendBasis | null } | null>(null)
  const redraw = useRef<(() => void) | null>(null)
  const basis = useRef<{ wallet: string; cursors: Map<number, LendBasisCursor> } | null>(null)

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
    if (principal.current?.wallet !== wallet) principal.current = { wallet, value: readBasisCopy(wallet) }
    // It was read in full on every page load (an action per chain per page of 100 records, each with a rate-limit write); now it is read once per device and again only after a new supply or withdrawal.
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
  }, [wallet, marketsKey, latestLendKeys, older, isAuthenticated])

  const latestHubAssets = useRef(hubAssets)
  latestHubAssets.current = hubAssets
  const latestMarkets = useRef(state.markets)
  latestMarkets.current = state.markets
  const readable = hubAssets?.filter((asset) => hasChainRpc(asset.chainId))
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
      loadLendReader()
        .then(({ readChainLendPositions }) => readChainLendPositions({ client: sharedReader, wallet, hubAssets, withShares: true }))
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
            .filter((asset) => hasChainRpc(asset.chainId) && (next.supplied[asset.slug] === undefined || (next.supplied[asset.slug] > 0 && !latestMarkets.current[asset.slug])))
            .map((asset) => asset.slug)
          if (cancelled) return
          const failed = hubAssets.some((asset) => hasChainRpc(asset.chainId) && next.supplied[asset.slug] === undefined)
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

type LendBasis = { units: Record<string, number>; shares: ReadonlyMap<string, bigint> }

function readBasisKeys(wallet: string): ReadonlySet<string> | null {
  const keys = readDeviceCopy<{ keys?: string[] }>(BASIS_COPY, wallet)?.keys
  return keys ? new Set(keys) : null
}

function readBasisCopy(wallet: string): LendBasis | null {
  const copy = readDeviceCopy<{ units: Record<string, number>; shares: [string, bigint][] }>(BASIS_COPY, wallet)
  return copy && { units: copy.units, shares: new Map(copy.shares) }
}
