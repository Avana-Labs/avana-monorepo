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
    claim: (chainId, chain, wallet, claimId, network) =>
      client.mutation(api.faucetGrants.claim, { secret, chainId, chain, wallet, claimId, ...(network ? { network } : {}) }),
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
    reclaim: (chainId, wallet, claimId, kind, everyMs) =>
      client.mutation(api.faucetGrants.reclaim, { secret, chainId, wallet, claimId, kind, everyMs }),
    refinish: async (chainId, wallet, claimId, steps, gasRefilled) => {
      await client.mutation(api.faucetGrants.refinish, { secret, chainId, wallet, claimId, steps: steps.map((s) => ({ ...s })), gasRefilled })
    },
    manifest: (chainId) => client.query(api.faucetGrants.chainManifest, { secret, chainId }),
  }
}
