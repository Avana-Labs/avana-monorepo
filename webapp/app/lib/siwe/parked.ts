import type { SiweSession } from "./auth-store"

/**
 * Set when a wallet disconnects (#40): it names the wallet whose sign-in is kept for a quick reconnect. The server does
 * not paint that wallet while it is set, so a page loaded after a disconnect shows no one's figures.
 */
export const SIWE_PARKED_COOKIE = "avana_siwe_parked"

/** The server session to paint: none when the browser parked that same wallet on a disconnect. */
export function unparkedSession(session: SiweSession | null, parkedWallet: string | undefined): SiweSession | null {
  if (!session || !parkedWallet) return session
  return parkedWallet.toLowerCase() === session.wallet.toLowerCase() ? null : session
}
