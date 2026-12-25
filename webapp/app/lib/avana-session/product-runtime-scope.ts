"use client"

import { actionOfHref } from "@/app/lib/action-system/contracts"

/** Which Convex session/market subscriptions a signed-in route should open. */
export type ProductRuntimeScope = {
  /** Wallet session + product-balance hydration (borrow/lend/swap/home). */
  walletSession: boolean
  /** Public market snapshot hydrate for borrow / lend markets. */
  marketSnapshots: boolean
  hydrateBorrowMarkets: boolean
  hydrateLendMarkets: boolean
  swapTransactions: boolean
  rewards: boolean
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
  const action = actionOfHref(pathname)?.product

  if (pathPrefix(pathname, "/borrow") || action === "borrow") {
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
    }
  }

  if (pathPrefix(pathname, "/earn") || action === "lend") {
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateLendMarkets: true,
    }
  }

  if (pathPrefix(pathname, "/loop") || action === "loop") {
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
      loopMarkets: true,
    }
  }

  if (pathPrefix(pathname, "/actions/swap")) {
    return {
      ...IDLE,
      walletSession: true,
      swapTransactions: true,
    }
  }

  if (pathPrefix(pathname, "/activity")) {
    return { ...IDLE, walletSession: true, swapTransactions: true }
  }

  if (pathPrefix(pathname, "/rewards") || action === "rewards") {
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
      hydrateLendMarkets: true,
      rewards: true,
    }
  }

  if (pathPrefix(pathname, "/portfolio") || pathPrefix(pathname, "/dashboard")) {
    // Consolidated portfolio surface: hydrate the Borrow/Lend sessions plus the rewards remote.
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
      hydrateLendMarkets: true,
      rewards: true,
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

export function mergeProductRuntimeScopes(a: ProductRuntimeScope, b: ProductRuntimeScope): ProductRuntimeScope {
  const merged = { ...a }
  for (const key of Object.keys(b) as (keyof ProductRuntimeScope)[]) merged[key] = a[key] || b[key]
  return merged
}

export function withAccountPanelScope(scope: ProductRuntimeScope, accountPanelOpen: boolean): ProductRuntimeScope {
  return accountPanelOpen ? mergeProductRuntimeScopes(scope, resolveProductRuntimeScope("/portfolio")) : scope
}
