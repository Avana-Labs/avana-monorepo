"use client"

import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { useCallback, useEffect, useMemo, useRef } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { zeroAddress, type Address, type PublicClient } from "viem"
import { aaveAdapterAbi, lpVaultAbi } from "@avana/protocol/abis"
import { api } from "@/convex/_generated/api"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { everyWhileVisible } from "@/app/lib/chain/visible-interval"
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

/** How often the wallet's accounts are re-read at the chain head. */
export const BORROW_POSITIONS_REFRESH_MS = 15_000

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
    chain: (chainId) => chainPublicClient(chainId) as ReadChain | null,
    priceUsd8: (chainId, token) => prices.get(`${chainId}:${token.toLowerCase()}`) ?? null,
  }
}

/** Resolve each listed market once per wallet while the index catches up. */
export function createBorrowAccountDiscovery(
  wallet: Address,
  clientFor: (chainId: number) => Pick<PublicClient, "readContract"> | null = chainPublicClient,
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
        const request = client.readContract({
          address: adapter.aaveAdapter as Address, abi: aaveAdapterAbi, functionName: "accountOf",
          args: [wallet, BigInt(market.marketId)], blockTag: "latest",
        }).catch((error: unknown) => {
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
 * The wallet's accounts on every chain it has one, read at the chain head from their Spoke (`getUserAccountData`, each
 * debt reserve) and LP vault (the pledged positions). Each account is read on its own: one whose read reverts (a price
 * feed it depends on answers 0 or fails) is returned as unavailable, and every other account still loads. Only a read
 * where nothing loads fails, so the caller keeps its last positions.
 */
export async function readChainAccountViews(
  refs: BorrowAccountsResult,
): Promise<{ views: ChainAccountView[]; unavailable: ChainBorrowAccountRef[] }> {
  const heads = new Map<number, Promise<bigint>>()
  const settled = await Promise.allSettled(refs.accounts.map(async (account): Promise<ChainAccountView> => {
    const client = chainPublicClient(account.chainId)
    const adapter = adapterFor(refs, account)
    if (!client || !adapter) throw new Error("The account's deployment is not available.")
    let head = heads.get(account.chainId)
    if (!head) {
      head = client.getBlockNumber({ cacheTime: 0 })
      heads.set(account.chainId, head)
    }
    const blockNumber = await head
    const chain = {
      readContract: (args: Parameters<ReadChain["readContract"]>[0]) =>
        client.readContract({ ...args, blockNumber } as Parameters<PublicClient["readContract"]>[0]),
    }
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

/**
 * Merges finalized Convex pointers with accounts discovered at the chain head.
 * Balances and collateral are refreshed after confirmations and while visible.
 */
export function useChainBorrowPositions(walletId: string): { refresh: () => void } {
  const session = useBorrowSessionContext()
  const wallet = isAddress(walletId) ? walletId : undefined
  const discovery = useMemo(() => wallet && createBorrowAccountDiscovery(wallet), [wallet])
  const { isAuthenticated } = useConvexAuth()
  const principal = useQuery(api.wallet.positions.borrowPrincipal, wallet && isAuthenticated ? { wallet } : "skip")
  // The catalog paints from the edge copy, the wallet's pointers from this device's last answer (Sepolia #1).
  const catalog = useFastQuery(api.wallet.positions.borrowCatalog, wallet ? {} : "skip")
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

  const refresh = useCallback(() => {
    if (!wallet || !refs || !discovery) return
    const run = ++generation.current
    void discovery.read(refs)
      .then(async (currentRefs) => {
        const { views, unavailable } = await readChainAccountViews(currentRefs)
        const rewardPositions = await readPositionFees(currentRefs, views).catch(() => undefined)
        if (run !== generation.current) return
        setChainBorrowRefs({ wallet, ...currentRefs })
        hydrateAccountPositions(wallet, {
          ...chainBorrowPositions(views, currentRefs.accounts, currentRefs.debtReserves, latestMarkets.current, principal),
          ...(rewardPositions ? { rewardPositions } : {}),
          unavailableMarketIds: unavailable.flatMap((account) => (account.poolSlug ? [account.poolSlug] : [])),
        })
      })
      .catch(() => {
        // A failed read keeps the last positions; the next tick retries.
      })
  }, [wallet, refs, principal, hydrateAccountPositions, discovery])

  useEffect(() => {
    setChainBorrowRefs(wallet && refs ? { wallet, ...refs } : null)
  }, [wallet, refs])

  useEffect(() => {
    refresh()
    // A hidden tab reads nothing; it catches up as soon as it is visible again.
    const stop = everyWhileVisible(refresh, BORROW_POSITIONS_REFRESH_MS)
    const off = onBorrowPositionsRefresh((fundedWallet) => {
      if (fundedWallet) {
        if (fundedWallet.toLowerCase() !== wallet?.toLowerCase()) return
        discovery?.invalidate()
      }
      refresh()
    })
    const onStorage = (event: StorageEvent) => {
      if (wallet && event.key === pledgeHintStorageKey(wallet)) refresh()
    }
    window.addEventListener("storage", onStorage)
    return () => {
      generation.current += 1
      stop()
      off()
      window.removeEventListener("storage", onStorage)
    }
  }, [refresh, wallet, marketIds, discovery])

  return { refresh }
}
