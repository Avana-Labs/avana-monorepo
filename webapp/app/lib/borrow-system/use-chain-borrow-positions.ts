"use client"

import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { useCallback, useEffect, useMemo, useRef } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { zeroAddress, type Address } from "viem"
import { aaveAdapterAbi, lpVaultAbi } from "@avana/protocol/abis"
import { api } from "@/convex/_generated/api"
import { readDeviceCopy, saveDeviceCopy } from "@/app/lib/chain/device-copy"
import { createRetry, onActionMined, onReadsDue, sharedReader, startFreshReads } from "@/app/lib/chain/shared-reads"
import { useBorrowSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import {
  chainBorrowPositions,
  type AccountViewLike,
  type ChainBorrowAccountRef,
  type ChainDebtReserveRef,
} from "@/app/lib/borrow-system/chain-positions"
import {
  onBorrowPositionsRefresh,
  pledgeHintStorageKey,
  setChainBorrowRefs,
  unindexedPledgeMarkets,
  type ChainMarketRef,
  type ChainTokenPrice,
} from "@/app/lib/borrow-system/chain-refs"
import { adapterFor, type ChainAdapterRef } from "./chain-refs"
import { readAccountData, readDebt, readDrawnShares, readPledgedPositions } from "./current-account"
import type { UserRewardPosition } from "./model"

const isAddress = (value: string): value is Address => /^0x[0-9a-fA-F]{40}$/.test(value)

type BorrowAccountsResult = {
  feeRecipients?: readonly { chainId: number; recipient: string }[]
  adapters?: readonly ChainAdapterRef[]
  accounts: readonly ChainBorrowAccountRef[]
  markets?: readonly ChainMarketRef[]
  debtReserves: readonly ChainDebtReserveRef[]
  tokenPrices?: readonly ChainTokenPrice[]
}

/** A chain's read client, as the account and fee reads use it. */
export type ReadChain = {
  readContract(args: {
    address: Address
    abi: readonly unknown[]
    functionName: string
    args?: readonly unknown[]
  }): Promise<unknown>
}

export type RewardsDeps = {
  chain(chainId: number): ReadChain | null
  /** USD with 8 decimals per whole token, or null when unpriced (that token's fees then count 0). */
  priceUsd8(chainId: number, token: string): bigint | null
}

/** What readPositionFees reads with: the chains' read clients and the pool tokens' prices. */
export function rewardsDeps(refs: BorrowAccountsResult): RewardsDeps {
  const prices = new Map((refs.tokenPrices ?? []).map((p) => [`${p.chainId}:${p.token.toLowerCase()}`, BigInt(p.priceUsd8)]))
  return {
    chain: sharedReader,
    priceUsd8: (chainId, token) => prices.get(`${chainId}:${token.toLowerCase()}`) ?? null,
  }
}

/** Resolve each listed market once per wallet while the index catches up. */
export function createBorrowAccountDiscovery(
  wallet: Address,
  clientFor: (chainId: number) => ReadChain | null = sharedReader,
) {
  const lookups = new Map<string, Promise<Address>>()
  const keyOf = (row: ChainMarketRef | ChainBorrowAccountRef) => `${row.chainId}:${row.integrationId}:${row.marketId}`

  async function read(refs: BorrowAccountsResult): Promise<BorrowAccountsResult> {
    const indexed = new Set(refs.accounts.map(keyOf))
    const hinted = new Set(unindexedPledgeMarkets(wallet, refs).map(keyOf))
    const results = await Promise.allSettled((refs.markets ?? []).flatMap((market) => {
      const key = keyOf(market)
      if (indexed.has(key)) return []
      const adapter = adapterFor(refs, market)
      const client = adapter && clientFor(market.chainId)
      if (!adapter || !client) return []

      const lookupKey = `${key}:${adapter.aaveAdapter.toLowerCase()}`
      let lookup = lookups.get(lookupKey)
      if (!lookup || hinted.has(key)) {
        const request = (client.readContract({
          address: adapter.aaveAdapter as Address, abi: aaveAdapterAbi, functionName: "accountOf",
          args: [wallet, BigInt(market.marketId)],
        }) as Promise<Address>).catch((error: unknown) => {
          if (lookups.get(lookupKey) === request) lookups.delete(lookupKey)
          throw error
        })
        lookups.set(lookupKey, request)
        lookup = request
      }
      return [lookup.then((proxy) => proxy === zeroAddress ? null : { ...market, proxy })]
    }))
    const discovered = results.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : [])
    const unavailable = results.find((result) => result.status === "rejected")
    if (unavailable && refs.accounts.length === 0 && discovered.length === 0) throw unavailable.reason
    return discovered.length ? { ...refs, accounts: [...refs.accounts, ...discovered] } : refs
  }

  return { read, invalidate: () => lookups.clear() }
}

export type ChainAccountView = { chainId: number; view: AccountViewLike }

/** The first failure when nothing could be read: the whole read failed (an RPC outage), not one account. */
function readOrThrow(views: ChainAccountView[], unavailable: ChainBorrowAccountRef[], failures: unknown[]) {
  if (views.length === 0 && failures.length > 0) throw failures[0]
  return { views, unavailable }
}

/**
 * The wallet's accounts on every chain it has one, read at the page's shared block (`sharedReader`) from their Spoke
 * (`getUserAccountData`, each debt reserve) and LP vault (the pledged positions). Each account is read on its own: one whose read reverts (a price
 * feed it depends on answers 0 or fails) is returned as unavailable, and every other account still loads. Only a read
 * where nothing loads fails, so the caller keeps its last positions.
 */
export async function readChainAccountViews(
  refs: BorrowAccountsResult,
): Promise<{ views: ChainAccountView[]; unavailable: ChainBorrowAccountRef[] }> {
  // One reader per chain for the whole pass, so every account is read at one block.
  const chains = new Map([...new Set(refs.accounts.map((account) => account.chainId))].map((id) => [id, sharedReader(id)]))
  const settled = await Promise.allSettled(refs.accounts.map(async (account): Promise<ChainAccountView> => {
    const chain = chains.get(account.chainId)
    const adapter = adapterFor(refs, account)
    if (!chain || !adapter) throw new Error("The account's deployment is not available.")
    const reserves = refs.debtReserves.filter((r) => r.chainId === account.chainId && r.spoke.toLowerCase() === account.spoke.toLowerCase())
    const [data, debts, positions] = await Promise.all([
      readAccountData(chain, account),
      Promise.all(reserves.map(async (r) => {
        const [total, drawnShares] = await Promise.all([readDebt(chain, account, r.reserveId), readDrawnShares(chain, account, r.reserveId).catch(() => undefined)])
        return { reserveId: BigInt(r.reserveId), asset: r.asset, total, drawnShares }
      })),
      readPledgedPositions(chain, adapter.lpVault as Address, account),
    ])
    return {
      chainId: account.chainId,
      view: {
        ...data, proxy: account.proxy, spoke: account.spoke, marketId: BigInt(account.marketId), deployed: true,
        debts, markets: [], positions,
      },
    }
  }))
  const views: ChainAccountView[] = []
  const unavailable: ChainBorrowAccountRef[] = []
  const failures: unknown[] = []
  settled.forEach((result, i) => {
    if (result.status === "fulfilled") views.push(result.value)
    else {
      unavailable.push(refs.accounts[i]!)
      failures.push(result.reason)
    }
  })
  return readOrThrow(views, unavailable, failures)
}

/**
 * One reward position per pledged LP NFT with uncollected fees: what `collectFees` would pay for it, from the LP
 * vault's `feesOf` (the pool's uncollected fees plus those the vault holds), valued in USD at the pool tokens' prices.
 */
export async function readPositionFees(
  refs: BorrowAccountsResult,
  views: ChainAccountView[],
  deps: RewardsDeps = rewardsDeps(refs),
): Promise<UserRewardPosition[]> {
  const results = await Promise.all(views.flatMap(({ chainId, view }) => {
    const account = refs.accounts.find((a) => a.chainId === chainId && a.proxy.toLowerCase() === view.proxy.toLowerCase())
    const market = refs.markets?.find((m) => m.chainId === chainId && m.poolSlug === account?.poolSlug)
    const adapter = market && adapterFor(refs, market)
    const chain = deps.chain(chainId)
    if (!market || !adapter || !chain) return []
    return (view.positions ?? []).map(async ({ key }) => {
      const balances = await chain.readContract({ address: adapter.lpVault as Address, abi: lpVaultAbi, functionName: "feesOf", args: [key] }) as readonly bigint[]
      const claimableUsd6 = balances.reduce((sum, amount, i) => {
        const token = market.tokens?.[i]
        const decimals = market.tokenDecimals?.[i]
        const price = token && deps.priceUsd8(chainId, token)
        return token && decimals !== undefined && price ? sum + amount * price / (BigInt(`1${"0".repeat(decimals)}`) * 100n) : sum
      }, 0n)
      return { id: `fees:${chainId}:${market.integrationId}:${market.marketId}:${key}`, positionKey: key, marketId: market.poolSlug, claimableUsd6, earnedUsd6: claimableUsd6 }
    })
  }))
  return results.filter((r) => r.claimableUsd6 > 0n)
}

/** One pass over the wallet's accounts: what the chain answered, before prices and markets turn it into positions. */
type AccountsReading = {
  accounts: readonly ChainBorrowAccountRef[]
  views: ChainAccountView[]
  unavailable: ChainBorrowAccountRef[]
  rewardPositions?: UserRewardPosition[]
}

const DEVICE_COPY = "borrow"

/**
 * Merges finalized Convex pointers with accounts discovered at the chain head. The last reading on this device paints
 * first; the chain is read on mount, when an action is mined, when a session asks, and on the page's shared clock. New
 * prices, markets or principal only redraw the last reading.
 */
export function useChainBorrowPositions(walletId: string): { refresh: () => void } {
  const session = useBorrowSessionContext()
  const wallet = isAddress(walletId) ? walletId : undefined
  const discovery = useMemo(() => wallet && createBorrowAccountDiscovery(wallet), [wallet])
  const { isAuthenticated } = useConvexAuth()
  const principal = useQuery(api.wallet.positions.borrowPrincipal, wallet && isAuthenticated ? { wallet } : "skip")
  // The catalog paints from the edge copy, the wallet's pointers from this device's last answer (Sepolia #1).
  const catalog = useFastQuery(api.wallet.positions.borrowCatalog, wallet ? {} : "skip", { persist: true })
  const pointers = useFastQuery(api.wallet.positions.borrowAccountPointers, wallet ? { wallet } : "skip", { persist: true })
  const refs = useMemo<BorrowAccountsResult | undefined>(() => {
    if (!catalog || !pointers) return
    const slugs = new Map(catalog.markets.map((m) => [`${m.chainId}:${m.integrationId}:${m.marketId}`, m.poolSlug]))
    const accounts = pointers.map((a) => ({ ...a, poolSlug: slugs.get(`${a.chainId}:${a.integrationId}:${a.marketId}`) ?? null }))
    const tokenPrices = catalog.tokenPrices.flatMap((price) =>
      price.priceUsd8 === null ? [] : [{ ...price, priceUsd8: price.priceUsd8 }],
    )
    return { ...catalog, accounts, tokenPrices }
  }, [catalog, pointers])
  const { hydrateAccountPositions, state } = session
  const marketIds = Object.keys(state.markets).join(",")
  const latestMarkets = useRef(state.markets)
  latestMarkets.current = state.markets
  const generation = useRef(0)
  const reading = useRef<{ wallet: string; last: AccountsReading } | null>(null)

  /** Draws the last reading at today's prices, markets and principal. */
  const show = useCallback(() => {
    if (!wallet || !refs) return
    if (reading.current?.wallet !== wallet) {
      const copy = readDeviceCopy<AccountsReading>(DEVICE_COPY, wallet)
      if (!copy) return
      reading.current = { wallet, last: copy }
    }
    const { accounts, views, unavailable, rewardPositions } = reading.current.last
    // Positions of markets that have not loaded would be left out, and the page would say the wallet has none.
    if (views.length > 0 && Object.keys(latestMarkets.current).length === 0) return
    hydrateAccountPositions(wallet, {
      ...chainBorrowPositions(views, accounts, refs.debtReserves, latestMarkets.current, principal),
      ...(rewardPositions ? { rewardPositions } : {}),
      unavailableMarketIds: unavailable.flatMap((account) => (account.poolSlug ? [account.poolSlug] : [])),
    })
  }, [wallet, refs, principal, hydrateAccountPositions])
  const latestShow = useRef(show)
  latestShow.current = show

  const retry = useRef<ReturnType<typeof createRetry>>()
  const refresh = useCallback(() => {
    if (!wallet || !refs || !discovery) return
    const run = ++generation.current
    void discovery.read(refs)
      .then(async (currentRefs) => {
        const { views, unavailable } = await readChainAccountViews(currentRefs)
        const rewardPositions = await readPositionFees(currentRefs, views).catch(() => undefined)
        if (run !== generation.current) return
        retry.current?.worked()
        const last = { accounts: currentRefs.accounts, views, unavailable, rewardPositions }
        reading.current = { wallet, last }
        saveDeviceCopy(DEVICE_COPY, wallet, last)
        setChainBorrowRefs({ wallet, ...currentRefs })
        latestShow.current()
      })
      .catch(() => {
        // A failed read keeps the last positions and is tried again a little later.
        if (run === generation.current) retry.current?.failed()
      })
  }, [wallet, refs, discovery])
  const latestRefresh = useRef(refresh)
  latestRefresh.current = refresh

  useEffect(() => {
    if (!wallet || !refs) return setChainBorrowRefs(null)
    // Accounts the chain named and the index does not have yet stay named while the next read runs.
    const known = new Set(refs.accounts.map((account) => `${account.chainId}:${account.proxy.toLowerCase()}`))
    const discovered = reading.current?.wallet === wallet
      ? reading.current.last.accounts.filter((account) => !known.has(`${account.chainId}:${account.proxy.toLowerCase()}`))
      : []
    setChainBorrowRefs({ wallet, ...refs, accounts: [...refs.accounts, ...discovered] })
  }, [wallet, refs])

  useEffect(() => show(), [show, marketIds])
  // New references read again; what the current block already answered is not asked twice.
  useEffect(() => refresh(), [refresh])

  useEffect(() => {
    if (!wallet) return
    const read = () => latestRefresh.current()
    retry.current = createRetry(read)
    const offs = [
      onReadsDue(read),
      onActionMined(read),
      onBorrowPositionsRefresh((fundedWallet) => {
        if (fundedWallet) {
          if (fundedWallet.toLowerCase() !== wallet.toLowerCase()) return
          discovery?.invalidate()
        }
        startFreshReads()
        read()
      }),
    ]
    const onStorage = (event: StorageEvent) => {
      if (event.key !== pledgeHintStorageKey(wallet)) return
      startFreshReads()
      read()
    }
    window.addEventListener("storage", onStorage)
    return () => {
      generation.current += 1
      retry.current?.stop()
      for (const off of offs) off()
      window.removeEventListener("storage", onStorage)
    }
  }, [wallet, discovery])

  return { refresh }
}
