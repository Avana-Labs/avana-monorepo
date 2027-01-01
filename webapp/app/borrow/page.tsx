import { connection } from "next/server"
import type { Metadata } from "next"
import { headers } from "next/headers"
import { freshSharedCopy } from "@/app/lib/convex/fresh-copy"
import { SchemaMarkup, buildWebPageSchema } from "@/app/components/seo/schema"
import { scopedPublicConvexClient } from "@/app/lib/convex/server-client"
import { borrowPageSourceFor, fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { LEND_PAGE_FRESH_SECONDS } from "@/app/lib/data/providers/lend/source"
import { borrowOnlyTotals } from "@/app/lib/borrow-system/borrow-only-totals"
import { groupBorrowRowsByPool } from "@/app/lib/detail-page/collateral-bands-server"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { BorrowPageClient } from "./borrow-page-client"
import { PageTransition } from "@/app/components/page-transition"
import { localizedTitle } from "@/app/lib/i18n/server-title"

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: await localizedTitle("Borrow"),
    description: "Unlock liquidity from LP positions and borrow against your collateral.",
    path: "/borrow",
    index: true,
    keywords: ["borrow LP tokens", "liquidity provider collateral", "Aave v4", "DeFi borrowing"],
  })
}

/** The network mode is read outside the cache, which cannot read cookies; a failed read is never cached: the request reads again on its own. */
const BORROW_LIST_ROWS_VERSION = "borrow-page-v4"

async function readBorrowList() {
  const read = async (client?: Parameters<typeof borrowPageSourceFor>[0] | null) => {
    const pageData = await fetchBorrowPage(client ? borrowPageSourceFor(client) : undefined)
    // One row per pool (list, Trending and search); a pool's band markets are routed by RiskModule.routeOf.
    return { pageData, poolCatalog: await groupBorrowRowsByPool(pageData.poolCatalog, client ?? undefined) }
  }
  try {
    const { client, scopeKey } = await scopedPublicConvexClient()
    if (client) {
      return await freshSharedCopy([BORROW_LIST_ROWS_VERSION, scopeKey], LEND_PAGE_FRESH_SECONDS, () => read(client))
    }
  } catch {
    // Read uncached below.
  }
  return read()
}

export default async function BorrowPage() {
  await connection()

  const [{ pageData, poolCatalog }, requestHeaders] = await Promise.all([readBorrowList(), headers()])
  const userAgent = requestHeaders.get("user-agent") ?? ""
  const initialIsDesktop = !/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)
  const { walletId, borrowableAssets, pendingRows } = pageData
  const heroMetrics = borrowOnlyTotals(pageData.heroMetrics, poolCatalog, borrowableAssets)
  // Loop's pools are listed on Loop: Borrow's rows add up to its header, which leaves Loop out.
  const borrowPools = poolCatalog.filter((pool) => !pool.loopPool)

  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={buildWebPageSchema({
            name: "Borrow",
            description: "Unlock liquidity from LP positions and borrow against your collateral.",
            url: `${SITE_URL}/borrow`,
          })}
        />
        <div className="bg-background">
          <main className="container mx-auto px-4 pb-8 pt-6 md:pt-10">
            <div className="mx-auto max-w-[1120px]">
              <BorrowPageClient
                pageData={{ walletId, poolCatalog: borrowPools, borrowableAssets, pendingRows, heroMetrics }}
                initialIsDesktop={initialIsDesktop}
              />
            </div>
          </main>
        </div>
      </>
    </PageTransition>
  )
}
