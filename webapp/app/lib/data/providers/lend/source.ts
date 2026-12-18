import { unstable_cache } from "next/cache"
import type {
  DataSourceAdapter,
  DataSourceRequestContext,
  DataSourceResponse,
} from "@/app/lib/data/core/source-runtime"
import { createMarketPageSource } from "@/app/lib/data/providers/catalog-page-source"
import { buildLendPageData, withFeaturedSparklines } from "@/app/lib/lend-system/read-model"
import { mergeConvexLendSnapshots } from "@/app/lib/lend-system/market-hydration"
import {
  fetchLendMarketSnapshots,
  fetchLendSparklines,
  readLendMarketSnapshots,
  readLendSparklines,
} from "@/app/lib/lend-system/market-hydration-server"
import { emptyLendSystemState } from "@/app/lib/lend-system/market-hydration"
import { scopedPublicConvexClient } from "@/app/lib/convex/server-client"
import { shareMarketRead } from "@/app/lib/detail-page/shared-market-read"
import { isSandboxRequest } from "@/app/lib/network-mode/server"
import { withLendMarketsPreview } from "@/app/lib/preview-series"
import type { LendPageData } from "./types"

export type LendPageSource = {
  adapter: DataSourceAdapter
  getLendPageData(context?: DataSourceRequestContext): Promise<DataSourceResponse<LendPageData>>
}

/**
 * Seconds the Lend list's public data is shared across requests, per network mode: the same freshness as the edge copy
 * of public reads (EDGE_FRESH_SECONDS). The page then streams its rows, and their token icons, without waiting on
 * Convex; the client's live subscription keeps the figures current.
 */
export const LEND_PAGE_FRESH_SECONDS = 10

const WALLET_ID = "guest-wallet"

type LendSystemState = ReturnType<typeof emptyLendSystemState>

/** The page from its market rows (with Preview figures off Sandbox), then the featured cards' sparklines. */
async function lendPageFromState(
  state: LendSystemState,
  sandbox: boolean,
  sparklines: (slugs: readonly string[]) => ReturnType<typeof fetchLendSparklines>,
): Promise<LendPageData> {
  // Preview (M34): a chain's market nobody borrows from yet shows its preview supply APY and utilization.
  const page = buildLendPageData(WALLET_ID, sandbox ? state : withLendMarketsPreview(state))
  return withFeaturedSparklines(page, await sparklines(page.featuredSequence))
}

const live = createMarketPageSource({
  product: "lend",
  buildEmptyState: (walletId) => emptyLendSystemState(walletId),
  fetchSnapshots: fetchLendMarketSnapshots,
  mergeSnapshots: mergeConvexLendSnapshots,
  walletId: WALLET_ID,
  readPageData: async (state) => lendPageFromState(state, await isSandboxRequest(), fetchLendSparklines),
})

export const liveLendPageSource: LendPageSource = {
  adapter: live.adapter,
  async getLendPageData(context) {
    try {
      // The network mode is read here, outside the cross-request cache (which cannot read cookies).
      const { client, scopeKey } = await scopedPublicConvexClient()
      if (!client) return live.getPageData(context)
      const sandbox = await isSandboxRequest()
      const keyParts = ["lend-page-v1", scopeKey]
      const cached = unstable_cache(
        async () =>
          lendPageFromState(
            mergeConvexLendSnapshots(emptyLendSystemState(WALLET_ID), await readLendMarketSnapshots(client)),
            sandbox,
            (slugs) => readLendSparklines(client, slugs),
          ),
        keyParts,
        { revalidate: LEND_PAGE_FRESH_SECONDS },
      )
      return { fetchedAt: new Date().toISOString(), data: await shareMarketRead(keyParts, cached) }
    } catch {
      // A failed read is never cached: the live path reads again, reports the failure and renders what it has.
      return live.getPageData(context)
    }
  },
}
