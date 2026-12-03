import { DataSourceError } from "@sandbox/app/lib/data/core/source-runtime"
import { SANDBOX_WALLET, sandboxClient } from "@sandbox/app/lib/sandbox-runtime/client"

/**
 * The visitor's sandbox wallet. Wallet data lives in the browser tab's sandbox engine, so it
 * can only be read on the client.
 */
export function getAuthenticatedWallet(sourceId: string, operation: string) {
  if (typeof window === "undefined") {
    throw new DataSourceError({
      code: "auth",
      sourceId,
      operation,
      message: "Sandbox wallet data is loaded in the browser.",
    })
  }
  return { wallet: SANDBOX_WALLET }
}

/** Client for wallet-scoped reads against the in-browser sandbox engine. */
export async function getAuthenticatedConvexClient(sourceId: string, operation: string) {
  const { wallet } = getAuthenticatedWallet(sourceId, operation)
  return { client: sandboxClient, wallet }
}
