"use client"

import { useEffect } from "react"
import { api } from "@/convex/_generated/api"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

export type LendHubAssetRef = {
  chainId: number
  slug: string
  underlying: string
  decimals: number
  /** USD with 8 decimals per whole token. */
  priceUsd8: string
  lendReserves: readonly { spoke: string; reserveId: string; paused?: boolean; frozen?: boolean }[]
}

let latest: readonly LendHubAssetRef[] | null = null

export function setLendHubAssets(assets: readonly LendHubAssetRef[] | null) {
  latest = assets
}

export function lendHubAssets(): readonly LendHubAssetRef[] | null {
  return latest
}

export function useLendHubAssetRefs() {
  const assets = useFastQuery(api.hubAssets.list, {}) as readonly LendHubAssetRef[] | undefined
  useEffect(() => {
    if (assets) setLendHubAssets(assets)
  }, [assets])
}
