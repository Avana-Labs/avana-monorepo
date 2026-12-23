import type { Address } from "viem"
import type { RouterAddresses } from "./router-addresses"
import type { RouterAllowance } from "./router-allowances"

/*
 * The router approvals Settings lists, read once per wallet and network and kept for the session: the header reads
 * them once the page is idle, so opening Settings shows the list at once. A failed read is not kept, and an approval or
 * a revoke drops the entry so the next look reads the chain again. Everything heavy loads on the first read, so this
 * module stays cheap to import from the pull code.
 */

type Catalog = {
  markets: readonly { chainId: number; tokens: readonly string[] }[]
  debtReserves: readonly { chainId: number; asset: string }[]
}

const pending = new Map<string, Promise<RouterAllowance[]>>()
const settled = new Map<string, RouterAllowance[]>()

const cacheKey = (wallet: Address, chainId: number) => `${wallet.toLowerCase()}:${chainId}`

/** The rows already read for this wallet and network, or undefined if none are. */
export function cachedRouterApprovals(wallet: Address, chainId: number): RouterAllowance[] | undefined {
  return settled.get(cacheKey(wallet, chainId))
}

/** Replaces the kept rows (a revoke removes its row without another read). */
export function setCachedRouterApprovals(wallet: Address, chainId: number, rows: RouterAllowance[]): void {
  const key = cacheKey(wallet, chainId)
  settled.set(key, rows)
  pending.set(key, Promise.resolve(rows))
}

/** Drops what is kept, for one wallet and network or, with no wallet, for all of them. */
export function invalidateRouterApprovals(wallet?: Address, chainId?: number): void {
  if (!wallet) {
    pending.clear()
    settled.clear()
    return
  }
  for (const key of [...pending.keys(), ...settled.keys()]) {
    const [owner, chain] = key.split(":")
    if (owner === wallet.toLowerCase() && (chainId == null || chain === String(chainId))) {
      pending.delete(key)
      settled.delete(key)
    }
  }
}

async function readApprovals(wallet: Address, chainId: number): Promise<RouterAllowance[]> {
  const [{ api }, { sharedQueryOnce }, { readRouterAllowances }, { chainPublicClient }, { viemRouterChain }] = await Promise.all([
    import("@/convex/_generated/api"),
    import("@/app/lib/convex/shared-client-query"),
    import("./router-allowances"),
    import("@/app/lib/chain/public-client"),
    import("@/app/lib/borrow-system/chain-execution-viem"),
  ])
  const [routerList, catalog] = (await Promise.all([
    sharedQueryOnce(api.deployments.routers, {}),
    sharedQueryOnce(api.wallet.positions.borrowCatalog, {}),
  ])) as [readonly RouterAddresses[] | null | undefined, Catalog | null | undefined]
  if (routerList === undefined || catalog === undefined) throw new Error("no client")
  const routers = routerList?.find((entry) => entry.chainId === chainId) ?? null
  if (!routers) return []
  const tokens = catalog
    ? [
        ...catalog.markets.filter((m) => m.chainId === chainId).flatMap((m) => m.tokens),
        ...catalog.debtReserves.filter((r) => r.chainId === chainId).map((r) => r.asset),
      ].filter((token): token is Address => /^0x[0-9a-fA-F]{40}$/.test(token))
    : []
  const client = chainPublicClient(chainId)
  if (!client) throw new Error("no client")
  return readRouterAllowances({ read: viemRouterChain(client).readContract, owner: wallet, routers, tokens })
}

/** The wallet's router approvals on `chainId`: one chain read per wallet and network, shared by every caller. */
export function loadRouterApprovals(wallet: Address, chainId: number): Promise<RouterAllowance[]> {
  const key = cacheKey(wallet, chainId)
  let promise = pending.get(key)
  if (!promise) {
    promise = readApprovals(wallet, chainId).then(
      (rows) => {
        if (pending.get(key) === promise) settled.set(key, rows)
        return rows
      },
      (error: unknown) => {
        // A failed read is not kept: the next look tries again.
        if (pending.get(key) === promise) pending.delete(key)
        throw error
      },
    )
    pending.set(key, promise)
  }
  return promise
}
