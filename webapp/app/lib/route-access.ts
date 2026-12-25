import { isNetworkModeRolloutEnabled } from "@/app/lib/network-mode/modes"

/** Routes that need a signed-in wallet which finished onboarding. */
const ONBOARDING_ROUTES = ["/portfolio", "/dashboard"]

export function requiresOnboarding(pathname: string) {
  if (isNetworkModeRolloutEnabled()) return false
  return ONBOARDING_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}

/** Routes with nothing to show without a wallet: a guest on a chain network gets the testnet's onboarding card there, as /onboarding draws it, never a $0 Portfolio or an empty Umbrella (Aave's dashboard asks to connect the same way). */
const WALLET_ROUTES = ["/portfolio", "/dashboard", "/umbrella"]

export function requiresWallet(pathname: string) {
  return WALLET_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}

export function onboardingPath() {
  return isNetworkModeRolloutEnabled() ? "/onboarding" : "/portfolio"
}
