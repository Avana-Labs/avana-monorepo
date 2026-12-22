import {
  createDataSourceAdapter,
  type DataSourceAdapter,
  type DataSourceRequestContext,
  type DataSourceResponse,
} from "@/app/lib/data/core/source-runtime"
import { readScopeKey } from "@/app/lib/convex/server-client"

type MarketPageReader<State, PageData> = (state: State, walletId: string) => Promise<PageData> | PageData

type MarketPageSource<PageData> = {
  adapter: DataSourceAdapter
  getPageData(context?: DataSourceRequestContext): Promise<DataSourceResponse<PageData>>
}

type CreateMarketPageSourceOptions<State, Snapshot, PageData> = {
  product: string
  buildEmptyState: (walletId: string) => State
  fetchSnapshots: () => Promise<ReadonlyArray<Snapshot>>
  mergeSnapshots: (state: State, snapshots: ReadonlyArray<Snapshot>) => State
  readPageData: MarketPageReader<State, PageData>
  walletId?: string
}

/**
 * A list page's server source: the markets services/convex reports, read into the page shape.
 * With no rows (no deployment configured, or nothing listed yet) the page renders its empty state.
 */
export function createMarketPageSource<State, Snapshot, PageData>({
  product,
  buildEmptyState,
  fetchSnapshots,
  mergeSnapshots,
  readPageData,
  walletId = "guest-wallet",
}: CreateMarketPageSourceOptions<State, Snapshot, PageData>): MarketPageSource<PageData> {
  const productLabel = product[0].toUpperCase() + product.slice(1)
  const adapter = createDataSourceAdapter({
    id: `${product}-live`,
    label: `${productLabel} page source`,
    mode: "live",
  })

  // Only simultaneous public catalog reads share work. The next settled read refreshes data.
  // Shared per network: `fetchSnapshots` reads the markets of the request that started it, so a Sandbox request and a
  // Sepolia request arriving together each start their own. Sharing one, the second was served the first one's network.
  const pending = new Map<string, Promise<DataSourceResponse<PageData>>>()
  return {
    adapter,
    async getPageData() {
      const scope = await readScopeKey()
      let running = pending.get(scope)
      if (!running) {
        running = (async () => {
          const snapshots = await fetchSnapshots()
          const state = mergeSnapshots(buildEmptyState(walletId), snapshots)
          return { fetchedAt: new Date().toISOString(), data: await readPageData(state, walletId) }
        })().finally(() => {
          pending.delete(scope)
        })
        pending.set(scope, running)
      }
      return running
    },
  }
}
