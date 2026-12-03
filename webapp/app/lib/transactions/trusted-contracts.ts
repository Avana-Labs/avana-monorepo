"use client"

import { useMemo } from "react"
import type { Address } from "viem"
import { useRouterAddresses } from "@/app/lib/routers/router-addresses"
import { umbrellaDeployments } from "@/app/lib/umbrella/deployment"
import type { TrustedContracts } from "./decode-action"

/** The Umbrella stake tokens this build lists on `chainId` (the public deployment records in env). */
function stakeTokensOn(chainId: number): Address[] {
  try {
    return umbrellaDeployments(process.env.NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS ?? "[]")
      .filter((deployment) => deployment.chainId === chainId)
      .map((deployment) => deployment.stakeToken)
  } catch {
    return []
  }
}

/**
 * The contracts whose logs a receipt on `chainId` reads as Avana actions: the chain's routers, as Convex serves them
 * from the release manifest, and the Umbrella stake tokens. Empty routers until Convex answers.
 */
export function useTrustedReceiptContracts(chainId: number | null): TrustedContracts {
  const routers = useRouterAddresses()
  return useMemo(() => {
    if (chainId === null) return { routers: [] }
    const entry = routers.find((candidate) => candidate.chainId === chainId)
    return {
      routers: entry ? [entry.actionRouter, entry.borrowRouter] : [],
      stakeTokens: stakeTokensOn(chainId),
    }
  }, [chainId, routers])
}
