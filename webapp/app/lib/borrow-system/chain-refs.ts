import type { ChainBorrowAccountRef, ChainDebtReserveRef } from "@/app/lib/borrow-system/chain-positions"

/** A listed market with its CDP Spoke and the Borrow list's pool slug. */
export type ChainMarketRef = {
  chainId: number
  integrationId?: number
  marketId: string
  collateralReserveId?: string
  vaultDecimals?: number
  spoke: string
  poolSlug: string
  /** The pool's tokens in pool order and their decimals (absent from an older services/convex). */
  tokens?: readonly string[]
  tokenSymbols?: readonly string[]
  tokenDecimals?: readonly number[]
}

/** A pool token's USD price, 8 decimals. */
export type ChainTokenPrice = { chainId: number; token: string; priceUsd8: string }

/** The wallet's chain references, as services/convex last named them (`wallet.positions.borrowAccounts`). */
export type ChainBorrowRefs = {
  wallet: string
  feeRecipients?: readonly { chainId: number; recipient: string }[]
  adapters?: readonly ChainAdapterRef[]
  accounts: readonly ChainBorrowAccountRef[]
  /** Every listed market; empty from an older services/convex. */
  markets?: readonly ChainMarketRef[]
  tokenPrices?: readonly ChainTokenPrice[]
  debtReserves: readonly ChainDebtReserveRef[]
}

export type ChainAdapterRef = {
  chainId: number
  integrationId: number
  aaveAdapter: string
  lpVault: string
  riskModule: string
}

export function adapterFor(refs: Pick<ChainBorrowRefs, "adapters">, market: Pick<ChainMarketRef, "chainId" | "integrationId">) {
  return refs.adapters?.find((entry) => entry.chainId === market.chainId && entry.integrationId === market.integrationId)
}

/** One LP NFT in the wallet that an Avana market accepts, as the wallet balances reader found it. */
export type PledgeableLp = {
  chainId: number
  marketId: string
  integrationId: number
  /** bytes32 position key (Slipstream: the generation in the top byte). */
  positionKey: `0x${string}`
  npm: string
  tokenId: bigint
  lpVault: string
  valueUsd6: bigint
}

let latest: ChainBorrowRefs | null = null
let latestLps: { wallet: string; lps: readonly PledgeableLp[] } | null = null
const refreshListeners = new Set<(fundedWallet?: string) => void>()
const confirmedPledges = new Map<string, Map<string, number>>()
const PLEDGE_HINT_LIFETIME_MS = 60 * 60 * 1_000
const MAX_PLEDGE_HINTS = 32

export const pledgeHintStorageKey = (wallet: string) => `avana.confirmed-pledges.${wallet.toLowerCase()}`

function confirmedPledgeMarkets(wallet: string) {
  const key = pledgeHintStorageKey(wallet)
  const markets = new Map<string, number>()
  const now = Date.now()
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
    if (Array.isArray(saved)) for (const entry of saved.slice(-MAX_PLEDGE_HINTS)) {
      if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "number" && entry[1] > now && entry[1] <= now + PLEDGE_HINT_LIFETIME_MS) {
        markets.set(entry[0], entry[1])
      }
    }
  } catch {
    for (const [slug, expiry] of confirmedPledges.get(key) ?? []) if (expiry > now) markets.set(slug, expiry)
  }
  return markets
}

/** Discover first pledges at the chain head while the finalized account index catches up. */
export function rememberConfirmedPledge(wallet: string, market: ChainMarketRef) {
  if (chainBorrowRefs(wallet)?.accounts.some((account) => account.poolSlug === market.poolSlug)) return
  const markets = confirmedPledgeMarkets(wallet)
  markets.delete(market.poolSlug)
  markets.set(market.poolSlug, Date.now() + PLEDGE_HINT_LIFETIME_MS)
  persistConfirmedPledges(wallet, markets)
}

export function unindexedPledgeMarkets(wallet: string, refs: Pick<ChainBorrowRefs, "accounts" | "markets">) {
  const markets = confirmedPledgeMarkets(wallet)
  let changed = false
  for (const { poolSlug } of refs.accounts) {
    if (poolSlug && markets.delete(poolSlug)) changed = true
  }
  if (changed) persistConfirmedPledges(wallet, markets)
  return refs.markets?.filter((market) => markets.has(market.poolSlug)) ?? []
}

function persistConfirmedPledges(wallet: string, markets: Map<string, number>) {
  const key = pledgeHintStorageKey(wallet)
  const recent = [...markets].slice(-MAX_PLEDGE_HINTS)
  try {
    if (recent.length) localStorage.setItem(key, JSON.stringify(recent))
    else localStorage.removeItem(key)
  } catch {
    confirmedPledges.set(key, new Map(recent))
  }
}

const refsListeners = new Set<() => void>()
const accountsKey = (refs: ChainBorrowRefs | null) =>
  refs && `${refs.wallet}:${refs.accounts.map((account) => `${account.chainId}:${account.proxy}`).join("|")}`

/** Set by the positions reader whenever services/convex answers. */
export function setChainBorrowRefs(refs: ChainBorrowRefs | null) {
  const before = accountsKey(latest)
  latest = refs
  if (accountsKey(refs) !== before) for (const listener of [...refsListeners]) listener()
}

/** Runs when the wallet's references load, or name another account (a first pledge in a market). */
export function onChainBorrowAccountsChange(listener: () => void) {
  refsListeners.add(listener)
  return () => {
    refsListeners.delete(listener)
  }
}

/** The references of `wallet`, or null before they load (or for another wallet). */
export function chainBorrowRefs(wallet: string): ChainBorrowRefs | null {
  return latest && latest.wallet.toLowerCase() === wallet.toLowerCase() ? latest : null
}

const lpListeners = new Set<() => void>()
const lpIds = (lps: readonly PledgeableLp[] | undefined) => (lps ?? []).map((lp) => `${lp.chainId}:${lp.marketId}:${lp.positionKey}`).join("|")

/** Set by the wallet balances reader with the wallet's LP NFTs that a market accepts; null while they load. */
export function setPledgeableLps(wallet: string, lps: readonly PledgeableLp[] | null) {
  const before = latestLps
  latestLps = lps ? { wallet, lps } : null
  // Loop lists these NFTs as positions it can loop: it re-reads when they arrive or change.
  const same = Boolean(before) === Boolean(latestLps) && before?.wallet === latestLps?.wallet && lpIds(before?.lps) === lpIds(latestLps?.lps)
  if (!same) for (const listener of lpListeners) listener()
}

/** Whether the wallet's LP NFTs have been read (an empty list counts): before that, "no LP" is not known. */
export function pledgeableLpsLoaded(wallet: string): boolean {
  return Boolean(latestLps && latestLps.wallet.toLowerCase() === wallet.toLowerCase())
}

export function onPledgeableLpsChange(listener: () => void) {
  lpListeners.add(listener)
  return () => {
    lpListeners.delete(listener)
  }
}

/** The LP NFTs of `wallet` that a market accepts; empty before they load (or for another wallet). */
export function pledgeableLps(wallet: string): readonly PledgeableLp[] {
  return latestLps && latestLps.wallet.toLowerCase() === wallet.toLowerCase() ? latestLps.lps : []
}

/** Asks the positions reader to re-read the chain now (after a transaction confirms). */
export function requestBorrowPositionsRefresh() {
  for (const listener of refreshListeners) listener()
}

/** A faucet grant can open accounts after this wallet's first lookup. */
export function refreshBorrowAccountsAfterFunding(wallet: string) {
  for (const listener of refreshListeners) listener(wallet)
}

export function onBorrowPositionsRefresh(listener: (fundedWallet?: string) => void) {
  refreshListeners.add(listener)
  return () => {
    refreshListeners.delete(listener)
  }
}
