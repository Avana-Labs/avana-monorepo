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
import { withSupplyApyLineFixture } from "@/app/lib/market-fixtures"
import type { LendPageData } from "./types"
import { loadChainMarketAddresses } from "@/app/lib/market-address/server"

export type LendPageSource = {
  adapter: DataSourceAdapter
  getLendPageData(context?: DataSourceRequestContext): Promise<DataSourceResponse<LendPageData>>
}

/** Seconds the Lend list's public data is shared across requests, per network mode: the same freshness as the edge copy of public reads (EDGE_FRESH_SECONDS). */
export const LEND_PAGE_FRESH_SECONDS = 10

const WALLET_ID = "guest-wallet"

type LendSystemState = ReturnType<typeof emptyLendSystemState>

async function lendPageFromState(
  state: LendSystemState,
  sparklines: (slugs: readonly string[]) => ReturnType<typeof fetchLendSparklines>,
): Promise<LendPageData> {
  const page = buildLendPageData(WALLET_ID, state)
  const lines = await sparklines(page.featuredSequence)
  const shown = Object.fromEntries(
    Object.entries(lines).map(([id, line]) => {
      const market = state.markets[id]
      return [
        id,
        market
          ? withSupplyApyLineFixture(line, { fixture: market.fixture, symbol: market.asset.symbol, supplyApyPct: market.supplyApy * 100 })
          : line,
      ]
    }),
  )
  return withFeaturedSparklines(page, shown)
}

const live = createMarketPageSource({
  product: "lend",
  buildEmptyState: (walletId) => emptyLendSystemState(walletId),
  fetchSnapshots: fetchLendMarketSnapshots,
  mergeSnapshots: mergeConvexLendSnapshots,
  walletId: WALLET_ID,
  readPageData: async (state) => lendPageFromState(state, fetchLendSparklines),
})

export const liveLendPageSource: LendPageSource = {
  adapter: live.adapter,
  async getLendPageData(context) {
    try {
      // The network mode is read here, outside the cross-request cache (which cannot read cookies).
      const { client, scopeKey } = await scopedPublicConvexClient()
      if (!client) return live.getPageData(context)
      // The rows' links are the markets' page addresses, from the address book.
      await loadChainMarketAddresses()
      const keyParts = ["lend-page-v3", scopeKey]
      const cached = unstable_cache(
        async () =>
          lendPageFromState(
            mergeConvexLendSnapshots(emptyLendSystemState(WALLET_ID), await readLendMarketSnapshots(client)),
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
