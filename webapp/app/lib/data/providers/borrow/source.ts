import { emptyBorrowSystemState, mergeConvexMarketSnapshots } from "@/app/lib/borrow-system/market-hydration"
import { fetchConvexMarketSnapshots, readConvexMarketSnapshots } from "@/app/lib/borrow-system/market-hydration-server"
import { buildBorrowPageData } from "@/app/lib/borrow-system/read-model"
import type {
  DataSourceAdapter,
  DataSourceRequestContext,
  DataSourceResponse,
} from "@/app/lib/data/core/source-runtime"
import { createMarketPageSource } from "@/app/lib/data/providers/catalog-page-source"
import type { PublicReadClient } from "@/app/lib/convex/server-client"
import type { BorrowPageData } from "./types"

export type BorrowPageSource = {
  adapter: DataSourceAdapter
  getBorrowPageData(context?: DataSourceRequestContext): Promise<DataSourceResponse<BorrowPageData>>
}

/** The guest wallet the public list is read for (`createMarketPageSource`'s default). */
const WALLET_ID = "guest-wallet"

const source = createMarketPageSource({
  product: "borrow",
  buildEmptyState: (walletId) => emptyBorrowSystemState(walletId),
  fetchSnapshots: fetchConvexMarketSnapshots,
  mergeSnapshots: mergeConvexMarketSnapshots,
  readPageData: (state, walletId) => buildBorrowPageData(state, walletId),
})

export const liveBorrowPageSource: BorrowPageSource = {
  adapter: source.adapter,
  getBorrowPageData: (context) => source.getPageData(context),
}

/**
 * The Borrow list read through `client`, a reader with its network mode resolved, for a cross-request cache (P7): no
 * cookie is read inside, and a failed read throws rather than being cached as an empty list.
 */
export function borrowPageSourceFor(client: PublicReadClient): BorrowPageSource {
  return {
    adapter: source.adapter,
    async getBorrowPageData() {
      const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(WALLET_ID), await readConvexMarketSnapshots(client))
      return { fetchedAt: new Date().toISOString(), data: await buildBorrowPageData(state, WALLET_ID) }
    },
  }
}
