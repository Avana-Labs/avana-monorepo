"use client"

/**
 * A wallet's balances by product, read live from the chain. Lend and borrow positions are read by their own
 * sessions; this hook gives the wallet's tokens and unpledged LP NFTs.
 */

import { useSandboxPage } from "@/app/lib/network-mode/client"
import { useSandboxWalletBalances } from "@/app/lib/sandbox-mode/wallet-balances"
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react"
import { isAddress, type Address } from "viem"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { readDeviceCopy, saveDeviceCopy } from "@/app/lib/chain/device-copy"
import { createRetry, isRefusal, onActionMined, onReadsDue, sharedReader, startFreshReads } from "@/app/lib/chain/shared-reads"
import { chainIds } from "@/app/lib/chains"
import { useActiveChainKey } from "@/app/lib/web3/active-chain"
import { SWAP_ASSETS } from "./catalog"
import type { BalanceChainClient, BalanceMarket, ManifestToken, WalletLpPosition } from "./chain-wallet-balances"
import type { UserAssetBalance } from "./contracts"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { useSteadyFigures } from "@/app/portfolio-2/use-steady-figures"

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
  const membership = useTabRead(api.wallet.membership.get, wallet ? { wallet } : "skip")
  const summary = useMemo(
    () =>
      wallet === null
        ? NO_SUMMARY
        : membership === undefined
          ? undefined
          : { sinceMs: membership?.sinceMs ?? null, discountBps: membership?.discountBps ?? null },
    [wallet, membership],
  )
  // The Sandbox paints the tab's last answer (the Portfolio hero's tab copy) while its engine starts, as its balances.
  const sandbox = useSandboxPage()
  const copy = useSteadyFigures(sandbox && wallet ? `sandbox-membership:${wallet}` : null, summary ?? NO_SUMMARY, summary !== undefined, {
    session: true,
  })
  return summary ?? (sandbox && wallet ? (copy ?? undefined) : undefined)
}

const NO_BALANCES: UserAssetBalance[] = []

/**
 * The wallet's balances on the chain picked in the Network preference, read from the chain (`chain-wallet-balances.ts`):
 * its tokens as "wallet" rows and its LP NFTs that an Avana market accepts as "borrow_collateral_unpledged" rows. The
 * tokens and markets come from Convex (`deployments.swapContractsOf`, `collateralMarkets.list`). Painted from this
 * device's last read, then read again after an action, after a swap and on the page's shared clock. Undefined while loading; empty for a guest id or without a Convex deployment.
 *
 * `guest` is for a caller outside every ConvexProvider (the guest home workspace, `home-page-guest-workspace.tsx`):
 * it answers empty without calling `useQuery`, which throws without a provider even when skipped.
 */
export function useConvexProductWalletBalances(
  walletId: string | null | undefined,
  { guest = false }: { guest?: boolean } = {},
): UserAssetBalance[] | undefined {
  // Without a deployment, or for the guest workspace, there is no ConvexProvider and nothing to read.
  // `hasConvexClient` is a build-time constant and `guest` and `sandbox` are fixed for the caller's lifetime, so every
  // render takes the same branch.
  const sandbox = useSandboxPage()
  if (!hasConvexClient || guest) return NO_BALANCES
  if (sandbox) return useSandboxWalletBalances(walletId)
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

/** What `useWalletLpPositions` gives where there is no wallet to read (no address, no chain, the Sandbox): not a read. */
export const NO_LP_POSITIONS: WalletLpPosition[] = []

/**
 * The wallet's LP NFTs on the active chain, from the same read as its balances: each with the market that accepts it
 * (`market`, with the position key, units and value to pledge it), or `market: null` for an NFT no market accepts,
 * which cannot be pledged. Undefined while loading; empty for a guest id, without Convex or without an RPC.
 */
export function useWalletLpPositions(walletId: string | null | undefined): WalletLpPosition[] | undefined {
  // The Sandbox wallet holds no on-chain LP NFTs.
  const sandbox = useSandboxPage()
  if (!hasConvexClient || sandbox) return NO_LP_POSITIONS
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  const read = useChainWalletRead(walletId)
  return read === null ? NO_LP_POSITIONS : read?.lpPositions
}

/** The reader and the ABIs it brings: only a page with a chain wallet loads them, never a guest's or the Sandbox's. */
const loadWalletReader = () => import("./chain-wallet-balances")

type ChainWalletRead = { rows: UserAssetBalance[]; lpPositions: WalletLpPosition[] }

/** The shared chain read of a wallet on the active chain: null when there is nothing to read, undefined while loading. */
function useChainWalletRead(walletId: string | null | undefined): ChainWalletRead | null | undefined {
  const chainId = chainIds()[useActiveChainKey()]
  const wallet = walletId && isAddress(walletId) ? (walletId.toLowerCase() as Address) : null
  // Both from this device's last answer first, so the chain read starts with the page instead of two answers later.
  const contracts = useFastQuery(api.deployments.swapContractsOf, wallet ? { chainId } : "skip", { persist: true })
  const markets = useFastQuery(api.collateralMarkets.listForWallet, wallet ? { chainId } : "skip", { persist: true })
  // A chain without an RPC on this network has nothing to read.
  const key = wallet && chainPublicClient(chainId) ? `${chainId}:${wallet}` : null
  const balances = useSyncExternalStore(
    useCallback((listener: () => void) => (key ? subscribeBalances(key, listener) : () => {}), [key]),
    () => (key ? balancesSnapshot(key) : null),
    () => undefined,
  )

  // With the page, not after the two answers below, so the read never waits for its code.
  useEffect(() => {
    if (key) void loadWalletReader().catch(() => undefined)
  }, [key])
  useEffect(() => {
    if (!key || !wallet || contracts === undefined || markets === undefined) return
    return startBalanceReads(key, () => readWallet(chainId, wallet, contracts?.tokens ?? [], markets))
  }, [key, wallet, chainId, contracts, markets])

  return key ? balances : null
}

/** One pass over the wallet at the page's shared block; `complete` is false when the network failed part of it. */
async function readWallet(
  chainId: number,
  wallet: Address,
  tokens: readonly ManifestToken[],
  markets: readonly BalanceMarket[],
): Promise<{ read: ChainWalletRead; complete: boolean }> {
  const reader = sharedReader(chainId)
  if (!reader) throw new Error("RPC unavailable for this chain.")
  let complete = true
  // The reader below leaves out what it cannot read; the page must not take that for an empty wallet.
  const noting = <T>(answer: Promise<T>) =>
    answer.catch((error: unknown) => {
      if (!isRefusal(error)) complete = false
      throw error
    })
  const client: BalanceChainClient = {
    readContract: (args) => noting(reader.readContract(args)),
    getBalance: (args) => noting(reader.getBalance(args)),
    getLogs: reader.getLogs,
    getBlockNumber: () => noting(reader.getBlockNumber()),
  }
  const { readChainWallet } = await loadWalletReader()
  const read = await readChainWallet({ client, chainId, wallet, tokens, markets, assets: SWAP_ASSETS })
  return { read, complete }
}

type WalletPass = Awaited<ReturnType<typeof readWallet>>

const DEVICE_COPY = "wallet"

type BalanceEntry = { read: ChainWalletRead | undefined; listeners: Set<() => void>; refresh: (() => void) | null }

const entries = new Map<string, BalanceEntry>()

function entryOf(key: string): BalanceEntry {
  let entry = entries.get(key)
  if (!entry) {
    const [chainId, wallet] = key.split(":") as [string, string]
    entry = { read: readDeviceCopy<ChainWalletRead>(`${DEVICE_COPY}:${chainId}`, wallet) ?? undefined, listeners: new Set(), refresh: null }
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
 * Reads now, once this wallet's action is mined (at its block, so one read is enough), and on the page's shared clock;
 * returns the stop function. Several hooks on the same wallet and chain share one read: a second start only adds a
 * reference, and reads again with its tokens and markets (what the block already answered is not asked twice).
 */
const readers = new Map<string, { count: number; read: () => Promise<WalletPass>; stop: () => void }>()

function startBalanceReads(key: string, read: () => Promise<WalletPass>): () => void {
  const running = readers.get(key)
  if (running) {
    // The latest tokens and markets win.
    running.count++
    running.read = read
    entryOf(key).refresh?.()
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
      .then(({ read: next, complete }) => {
        if (complete) retry.worked()
        else retry.failed()
        // Part of the wallet could not be read: the last rows stay rather than lose balances the wallet still has.
        if (!complete && entry.read) return
        entry.read = next
        if (complete) {
          const [chainId, wallet] = key.split(":") as [string, string]
          saveDeviceCopy(`${DEVICE_COPY}:${chainId}`, wallet, next)
        }
        for (const listener of entry.listeners) listener()
      })
      .catch(() => retry.failed())
      .finally(() => {
        inFlight = false
        if (again) {
          again = false
          refresh()
        }
      })
  }
  entry.refresh = refresh
  const retry = createRetry(refresh)
  const offs = [onReadsDue(refresh), onActionMined(refresh)]
  refresh()
  const unwatch = () => {
    retry.stop()
    for (const off of offs) off()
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
  // New tokens or markets stop and start a hook in one commit: only a reader nobody took over again is stopped.
  setTimeout(() => {
    if (running.count > 0 || readers.get(key) !== running) return
    running.stop()
    readers.delete(key)
  })
}

/** Reads every watched wallet's balances again now, e.g. after a swap confirms. */
export function refreshWalletBalances() {
  startFreshReads()
  for (const entry of entries.values()) entry.refresh?.()
}
