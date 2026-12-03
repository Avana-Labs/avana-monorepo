import type { ConvexReactClient } from "convex/react"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { isSandboxPage } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { getSiweSession } from "@/app/lib/siwe/auth-store"

/**
 * Where a rewards write goes, and for which wallet. On a Sandbox page it is the tab's Sandbox engine, for the Sandbox
 * wallet, which is always signed in: redeeming, recording a quest and pinning are simulated actions there. Otherwise it
 * is the deployment, for the signed-in wallet. Null without a sign-in, a deployment or a client.
 */
export async function rewardsWriteTarget(): Promise<{ client: ConvexReactClient; wallet: string } | null> {
  const sandbox = isSandboxPage()
  if (!sandbox && !hasConvexClient) return null
  const wallet = sandbox ? SANDBOX_WALLET_ADDRESS : getSiweSession()?.wallet
  if (!wallet) return null
  // Loaded on demand so a guest never pulls the Convex client in.
  const { getSiweConvexClient } = await import("@/app/lib/convex/siwe-convex-provider")
  const client = getSiweConvexClient()
  return client ? { client, wallet } : null
}
