import "server-only"
import { ConvexHttpClient } from "convex/browser"
import { api } from "@/convex/_generated/api"
import type { LpManifest } from "./lp-mint"
import type { GrantStore } from "./faucet"

/**
 * The faucet's grant records, lock and chain manifests in Convex (`faucetGrants`), through the server's Convex client
 * and CONVEX_FAUCET_SECRET, which Convex requires of every faucet function.
 */
export function convexGrantStore(client: ConvexHttpClient, secret: string): GrantStore & { manifest(chainId: number): Promise<LpManifest | null> } {
  return {
    claim: (chainId, chain, wallet, claimId) => client.mutation(api.faucetGrants.claim, { secret, chainId, chain, wallet, claimId }),
    finish: async (chainId, wallet, claimId, outcome) => {
      await client.mutation(api.faucetGrants.finish, {
        secret,
        chainId,
        wallet,
        claimId,
        outcome: { ...outcome, steps: outcome.steps.map((s) => ({ ...s })) },
      })
    },
    recorded: (wallet, chainId) =>
      client.query(api.faucetGrants.recorded, { secret, wallet, ...(chainId !== undefined ? { chainId } : {}) }),
    manifest: (chainId) => client.query(api.faucetGrants.chainManifest, { secret, chainId }),
  }
}
