import { isNetworkModeRolloutEnabled } from "@/app/lib/network-mode/modes"

/**
 * Routes that need a signed-in wallet which finished onboarding. Everything else is open to
 * guests and to signed-in wallets still onboarding: they browse live market data, and the
 * action CTA (not the gate) asks them to connect or onboard before transacting.
 * /dashboard is the Portfolio's old address, rewritten to /portfolio (next.config.mjs), so the page keeps that pathname.
 */
const ONBOARDING_ROUTES = ["/portfolio", "/dashboard"]

/**
 * With network modes on, the Portfolio is open too: a guest sees it read-only with Get Started,
 * a wallet still onboarding sees it read-only with Enter the testnet (the flow lives on /onboarding),
 * and Sandbox always opens on its funded Portfolio.
 */
export function requiresOnboarding(pathname: string) {
  if (isNetworkModeRolloutEnabled()) return false
  return ONBOARDING_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}

/**
 * Routes with nothing to show without a wallet: a guest on a chain network gets the testnet's onboarding card there, as
 * /onboarding draws it, never a $0 Portfolio or an empty Umbrella (Aave's dashboard asks to connect the same way).
 * Sandbox's simulated wallet always opens them.
 */
const WALLET_ROUTES = ["/portfolio", "/dashboard", "/umbrella"]

/** The pages themselves only: neither has an address under it, so a made-up one is "Page not found" on every network. */
export function requiresWallet(pathname: string) {
  return WALLET_ROUTES.includes(pathname)
}

/** Where a wallet that has not finished onboarding goes to finish it. */
export function onboardingPath() {
  return isNetworkModeRolloutEnabled() ? "/onboarding" : "/portfolio"
}
