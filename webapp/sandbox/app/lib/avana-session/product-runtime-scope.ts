"use client"

/**
 * Which Convex session/market subscriptions a signed-in route should open.
 * Product pages stay at ≤3 session-provider subscriptions; cross-product remotes
 * (rewards / swap / umbrella) only mount on their own surfaces (or dashboard).
 */
export type ProductRuntimeScope = {
  /** Wallet session + product-balance hydration (borrow/lend/multiply/swap/home). */
  walletSession: boolean
  /** Public market snapshot hydrate for borrow / lend / multiply catalogs. */
  marketSnapshots: boolean
  hydrateBorrowMarkets: boolean
  hydrateLendMarkets: boolean
  hydrateMultiplyMarkets: boolean
  swapTransactions: boolean
  rewards: boolean
  umbrella: boolean
  ensureUmbrellaFixtures: boolean
}

const IDLE: ProductRuntimeScope = {
  walletSession: false,
  marketSnapshots: false,
  hydrateBorrowMarkets: false,
  hydrateLendMarkets: false,
  hydrateMultiplyMarkets: false,
  swapTransactions: false,
  rewards: false,
  umbrella: false,
  ensureUmbrellaFixtures: false,
}

function pathPrefix(pathname: string, route: string) {
  return pathname === route || pathname.startsWith(`${route}/`)
}

/** Resolve subscription scope from the current pathname (no hooks — easy to unit test). */
export function resolveProductRuntimeScope(pathname: string | null | undefined): ProductRuntimeScope {
  if (!pathname) return IDLE

  if (pathPrefix(pathname, "/borrow") || pathPrefix(pathname, "/actions/borrow")) {
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
    }
  }

  // Earn: its list at /lend and a Hub asset's page at /hub/assets/<id>.
  if (pathPrefix(pathname, "/lend") || pathPrefix(pathname, "/hub") || pathPrefix(pathname, "/actions/lend")) {
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateLendMarkets: true,
    }
  }

  // The app's Loop page shows the Sandbox's Multiply markets and positions.
  if (
    pathPrefix(pathname, "/actions/multiply") ||
    pathPrefix(pathname, "/loop") ||
    pathPrefix(pathname, "/actions/loop")
  ) {
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateMultiplyMarkets: true,
    }
  }

  if (pathPrefix(pathname, "/swap") || pathPrefix(pathname, "/actions/swap")) {
    return {
      ...IDLE,
      walletSession: true,
      swapTransactions: true,
    }
  }

  if (pathPrefix(pathname, "/umbrella") || pathPrefix(pathname, "/actions/umbrella")) {
    return {
      ...IDLE,
      umbrella: true,
      ensureUmbrellaFixtures: true,
    }
  }

  if (pathPrefix(pathname, "/actions/rewards") || pathPrefix(pathname, "/rewards")) {
    // Claiming must load and save the durable rewards state, or the claim is lost on navigation.
    return {
      ...IDLE,
      walletSession: true,
      rewards: true,
    }
  }

  // The Portfolio, also at its old address /dashboard (rewritten to /portfolio, so the page keeps that pathname).
  // Without these sessions a fresh tab opened there showed "No recent activity." until another page loaded the wallet.
  if (pathPrefix(pathname, "/portfolio") || pathPrefix(pathname, "/dashboard")) {
    // Consolidated portfolio surface: hydrate B/L/M sessions + the Multiply market
    // snapshots used by the market-scoped Available card, plus rewards/umbrella remotes.
    // Borrow markets too: without the live LP price the Borrow tab valued collateral at the
    // catalog estimate (cbBTC/USDC $37.5K vs $48.6K elsewhere). Swap history remains off here.
    return {
      ...IDLE,
      walletSession: true,
      marketSnapshots: true,
      hydrateBorrowMarkets: true,
      // Lend markets too: without them the Earn tab read the seed catalog's APYs (USDC 4.85%) while the Earn page and
      // the deposit form read the market snapshot (USDC 4.58%).
      hydrateLendMarkets: true,
      hydrateMultiplyMarkets: true,
      rewards: true,
      umbrella: true,
      ensureUmbrellaFixtures: true,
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

  if (pathPrefix(pathname, "/onboarding") || pathPrefix(pathname, "/sandbox")) {
    return {
      ...IDLE,
      walletSession: true,
      ensureUmbrellaFixtures: true,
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
