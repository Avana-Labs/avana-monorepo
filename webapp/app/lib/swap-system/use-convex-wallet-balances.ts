"use client"

/**
 * A wallet's balances by product, read live from the chain. Lend and borrow positions are read by their own
 * sessions; this hook gives the wallet's tokens and unpledged LP NFTs.
 */

import { isSandboxPage } from "@/app/lib/network-mode/client"
import { useSandboxWalletBalances } from "@/app/lib/sandbox-mode/wallet-balances"
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react"
import { useQuery } from "convex/react"
import { isAddress, type Address } from "viem"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { subscribeChainProgress } from "@/app/lib/routers/wallet-steps"
import { chainIds } from "@/app/lib/chains"
import { useActiveChainKey } from "@/app/lib/web3/active-chain"
import { SWAP_ASSETS } from "./catalog"
import { readChainWallet, type WalletLpPosition } from "./chain-wallet-balances"
import type { UserAssetBalance } from "./contracts"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

/**
 * Per-token cost basis of the wallet's holdings, keyed by lowercased assetId. No source exists yet
 * (it needs the indexer's per-wallet history), so it is always empty and the P/L shows as unavailable.
 */
export function useConvexClaimBasis(_walletId: string | null | undefined): Record<string, number> | undefined {
  return EMPTY_BASIS
}

const EMPTY_BASIS: Record<string, number> = {}

/**
 * "Member since" and "Fee discount" of the Wallet Overview tiles. `sinceMs` is the wallet's first interaction with Avana
 * (Convex `wallet.membership.get`), null when none is recorded, so the tile shows a dash and never an invented date.
 * `discountBps` is the fee discount Convex computes from the tenure. Undefined while loading; null-valued for a guest id, a null wallet or
 * without a Convex deployment.
 */
export function useConvexWalletOnboardingSummary(
  walletId: string | null | undefined,
): { sinceMs: number | null; discountBps: number | null } | undefined {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NO_SUMMARY
  return useLiveWalletOnboardingSummary(walletId)
}

const NO_SUMMARY = { sinceMs: null, discountBps: null }

function useLiveWalletOnboardingSummary(
  walletId: string | null | undefined,
): { sinceMs: number | null; discountBps: number | null } | undefined {
  const wallet = walletId && isAddress(walletId, { strict: false }) ? walletId : null
  const membership = useQuery(api.wallet.membership.get, wallet ? { wallet } : "skip")
  return useMemo(
    () =>
      wallet === null
        ? NO_SUMMARY
        : membership === undefined
          ? undefined
          : { sinceMs: membership?.sinceMs ?? null, discountBps: membership?.discountBps ?? null },
    [wallet, membership],
  )
}

const NO_BALANCES: UserAssetBalance[] = []

/**
 * The wallet's balances on the chain picked in the Network preference, read from the chain (`chain-wallet-balances.ts`):
 * its tokens as "wallet" rows and its LP NFTs that an Avana market accepts as "borrow_collateral_unpledged" rows. The
 * tokens and markets come from Convex (`deployments.swapContractsOf`, `collateralMarkets.list`). Read again on each new
 * block and after a swap. Undefined while loading; empty for a guest id or without a Convex deployment.
 *
 * `guest` is for a caller outside every ConvexProvider (the guest home workspace, `home-page-guest-workspace.tsx`):
 * it answers empty without calling `useQuery`, which throws without a provider even when skipped.
 */
export function useConvexProductWalletBalances(
  walletId: string | null | undefined,
  { guest = false }: { guest?: boolean } = {},
): UserAssetBalance[] | undefined {
  // Without a deployment, or for the guest workspace, there is no ConvexProvider and nothing to read.
  // `hasConvexClient` is a build-time constant and `guest` is fixed for the caller's lifetime, so every
  // render takes the same branch.
  if (!hasConvexClient || guest) return NO_BALANCES
  // A Sandbox page is Sandbox for its whole life (switches navigate), so the branch is stable.
  if (isSandboxPage()) return useSandboxWalletBalances(walletId)
  return useChainWalletBalances(walletId)
}

function useChainWalletBalances(walletId: string | null | undefined): UserAssetBalance[] | undefined {
  const read = useChainWalletRead(walletId)
  // Rows carry the session's wallet id as given (it may be checksummed), as the row builders match on it.
  return useMemo(
    () => (read === null ? NO_BALANCES : read?.rows.map((row) => ({ ...row, walletId: walletId ?? row.walletId }))),
    [read, walletId],
  )
}

const NO_LP_POSITIONS: WalletLpPosition[] = []

/**
 * The wallet's LP NFTs on the active chain, from the same read as its balances: each with the market that accepts it
 * (`market`, with the position key, units and value to pledge it), or `market: null` for an NFT no market accepts,
 * which cannot be pledged. Undefined while loading; empty for a guest id, without Convex or without an RPC.
 */
export function useWalletLpPositions(walletId: string | null | undefined): WalletLpPosition[] | undefined {
  // The Sandbox wallet holds no on-chain LP NFTs.
  if (!hasConvexClient || isSandboxPage()) return NO_LP_POSITIONS
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  const read = useChainWalletRead(walletId)
  return read === null ? NO_LP_POSITIONS : read?.lpPositions
}

type ChainWalletRead = { rows: UserAssetBalance[]; lpPositions: WalletLpPosition[] }

/** The shared chain read of a wallet on the active chain: null when there is nothing to read, undefined while loading. */
function useChainWalletRead(walletId: string | null | undefined): ChainWalletRead | null | undefined {
  const chainId = chainIds()[useActiveChainKey()]
  const wallet = walletId && isAddress(walletId) ? (walletId.toLowerCase() as Address) : null
  const contracts = useQuery(api.deployments.swapContractsOf, wallet ? { chainId } : "skip")
  const markets = useFastQuery(api.collateralMarkets.listForWallet, wallet ? { chainId } : "skip")
  // A chain without an RPC on this network has nothing to read.
  const client = wallet ? chainPublicClient(chainId) : null
  const key = wallet && client ? `${chainId}:${wallet}` : null
  const balances = useSyncExternalStore(
    useCallback((listener: () => void) => (key ? subscribeBalances(key, listener) : () => {}), [key]),
    () => (key ? balancesSnapshot(key) : null),
    () => undefined,
  )

  useEffect(() => {
    if (!key || !wallet || !client || contracts === undefined || markets === undefined) return
    return startBalanceReads(
      key,
      () =>
        readChainWallet({
          client,
          chainId,
          wallet,
          tokens: contracts?.tokens ?? [],
          markets,
          assets: SWAP_ASSETS,
        }),
    )
  }, [key, wallet, client, chainId, contracts, markets])

  return key ? balances : null
}

type BalanceEntry = { read: ChainWalletRead | undefined; listeners: Set<() => void>; refresh: (() => void) | null }

const entries = new Map<string, BalanceEntry>()

function entryOf(key: string): BalanceEntry {
  let entry = entries.get(key)
  if (!entry) {
    entry = { read: undefined, listeners: new Set(), refresh: null }
    entries.set(key, entry)
  }
  return entry
}

function subscribeBalances(key: string, listener: () => void) {
  const entry = entryOf(key)
  entry.listeners.add(listener)
  return () => entry.listeners.delete(listener)
}

function balancesSnapshot(key: string): ChainWalletRead | undefined {
  return entries.get(key)?.read
}

/**
 * Reads now, then on each new block, one read at a time; returns the stop function. Several hooks on the same wallet
 * and chain share one read: a second start only adds a reference.
 */
const readers = new Map<string, { count: number; read: () => Promise<ChainWalletRead>; stop: () => void }>()

/** A visible tab re-reads only if its rows are older than this. */
const BALANCE_STALE_MS = 60_000
/** Follow-up reads after the wallet's own transaction moves. */
const BALANCE_AFTER_TX_MS = [3_000, 8_000, 15_000, 30_000] as const

function startBalanceReads(
  key: string,
  read: () => Promise<ChainWalletRead>,
): () => void {
  const running = readers.get(key)
  if (running) {
    // The latest tokens and markets win.
    running.count++
    running.read = read
    return () => release(key)
  }
  const entry = entryOf(key)
  let inFlight = false
  let again = false
  const refresh = () => {
    if (inFlight) {
      again = true
      return
    }
    inFlight = true
    ;(readers.get(key)?.read ?? read)()
      .then((next) => {
        entry.read = next
        for (const listener of entry.listeners) listener()
      })
      .catch(() => {
        // Unreadable now (RPC down); the next block reads again and the last rows stay shown.
      })
      .finally(() => {
        inFlight = false
        if (again) {
          again = false
          refresh()
        }
      })
  }
  entry.refresh = refresh
  // Balances change when this wallet transacts. No block polling: read once on start, again when the tab comes back
  // after a minute away, and a few times after one of this wallet's own transactions moves (3, 8, 15 and 30 s later),
  // so an idle open tab costs no RPC call at all.
  let lastRead = 0
  const now = () => Date.now()
  const readNow = () => {
    lastRead = now()
    refresh()
  }
  const onVisible = () => {
    if (document.visibilityState === "visible" && now() - lastRead >= BALANCE_STALE_MS) readNow()
  }
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible)
  const followUps: ReturnType<typeof setTimeout>[] = []
  const unsubscribe = subscribeChainProgress(() => {
    for (const t of followUps.splice(0)) clearTimeout(t)
    readNow()
    for (const ms of BALANCE_AFTER_TX_MS) followUps.push(setTimeout(readNow, ms))
  })
  readNow()
  const unwatch = () => {
    for (const t of followUps.splice(0)) clearTimeout(t)
    unsubscribe()
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible)
  }
  readers.set(key, {
    count: 1,
    read,
    stop: () => {
      unwatch()
      entry.refresh = null
    },
  })
  return () => release(key)
}

function release(key: string) {
  const running = readers.get(key)
  if (!running) return
  running.count--
  if (running.count > 0) return
  running.stop()
  readers.delete(key)
}

/** Reads every watched wallet's balances again now, e.g. after a swap confirms. */
export function refreshWalletBalances() {
  for (const entry of entries.values()) entry.refresh?.()
}
