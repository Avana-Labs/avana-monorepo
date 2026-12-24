"use client"

import { actionOfHref } from "@/app/lib/action-system/contracts"

/**
 * Which Convex session/market subscriptions a signed-in route should open.
 * Product pages stay at ≤3 session-provider subscriptions; cross-product remotes
 * (rewards / swap) only mount on their own surfaces (or dashboard).
 */
export type ProductRuntimeScope = {
  /** Wallet session + product-balance hydration (borrow/lend/swap/home). */
  walletSession: boolean
  /** Public market snapshot hydrate for borrow / lend markets. */
  marketSnapshots: boolean
  hydrateBorrowMarkets: boolean
  hydrateLendMarkets: boolean
  swapTransactions: boolean
  rewards: boolean
  /** The Loop markets list (`loop:listMarkets`), for the Loop pages and their actions. */
  loopMarkets: boolean
}

const IDLE: ProductRuntimeScope = {
  walletSession: false,
  marketSnapshots: false,
  hydrateBorrowMarkets: false,
  hydrateLendMarkets: false,
  swapTransactions: false,
  rewards: false,
  loopMarkets: false,
}

function pathPrefix(pathname: string, route: string) {
  return pathname === route || pathname.startsWith(`${route}/`)
}

/** Resolve subscription scope from the current pathname (no hooks — easy to unit test). */
export function resolveProductRuntimeScope(pathname: string | null | undefined): ProductRuntimeScope {
  if (!pathname) return IDLE
  // An action page (/actions/deposit) opens its product's sessions.
  const action = actionOfHref(pathname)?.product

  if (pathPrefix(pathname, "/borrow") || action === "borrow") {
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
    }
  }

  // Earn: its list at /earn and a Hub asset's page at /earn/assets/<id>.
  if (pathPrefix(pathname, "/earn") || action === "lend") {
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateLendMarkets: true,
    }
  }

  if (pathPrefix(pathname, "/loop") || action === "loop") {
    // Loop runs on a pledged Borrow position: the Borrow markets (pool and debt figures), the wallet's chain
    // accounts (always read) and the Loop markets.
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
      loopMarkets: true,
    }
  }

  if (pathPrefix(pathname, "/swap")) {
    return {
      ...IDLE,
      walletSession: true,
      swapTransactions: true,
    }
  }

  if (pathPrefix(pathname, "/activity")) {
    // A receipt: in Sandbox the swap session's own records back the engine's stored transactions.
    return { ...IDLE, walletSession: true, swapTransactions: true }
  }

  if (pathPrefix(pathname, "/rewards") || action === "rewards") {
    // Points, quests, referrals and the leaderboard; the markets name the pools the pin quest offers.
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
      hydrateLendMarkets: true,
      rewards: true,
    }
  }

  // The Portfolio, also at its old address /dashboard (rewritten to /portfolio, so the page keeps that pathname).
  if (pathPrefix(pathname, "/portfolio") || pathPrefix(pathname, "/dashboard")) {
    // Consolidated portfolio surface: hydrate the Borrow/Lend sessions plus the rewards remote.
    // Borrow markets too: without the live LP price the Borrow tab valued collateral at the
    // catalog estimate (cbBTC/USDC $37.5K vs $48.6K elsewhere). Swap history remains off here.
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
      // Lend markets too: the wallet's lend positions (read from the chain) are valued at their market's price.
      hydrateLendMarkets: true,
      rewards: true,
      // The Loop tab: the wallet's pledged NFTs are only read once the Loop markets name their pools.
      loopMarkets: true,
    }
  }

  // Signed-in home workspace embeds borrow + swap.
  if (pathname === "/") {
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
      swapTransactions: true,
    }
  }

  return IDLE
}

/** Every subscription either scope opens. */
export function mergeProductRuntimeScopes(a: ProductRuntimeScope, b: ProductRuntimeScope): ProductRuntimeScope {
  const merged = { ...a }
  for (const key of Object.keys(b) as (keyof ProductRuntimeScope)[]) merged[key] = a[key] || b[key]
  return merged
}

/**
 * The route's scope, widened to Portfolio's while the header's account panel is open (AN-11): the panel's total and
 * Activity rows read the same sessions on every page, so they match Portfolio's whatever page it opens on.
 */
export function withAccountPanelScope(scope: ProductRuntimeScope, accountPanelOpen: boolean): ProductRuntimeScope {
  return accountPanelOpen ? mergeProductRuntimeScopes(scope, resolveProductRuntimeScope("/portfolio")) : scope
}
