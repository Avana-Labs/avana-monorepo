import { connection } from "next/server"
import type { Metadata } from "next"
import { headers } from "next/headers"
import { unstable_cache } from "next/cache"
import { SchemaMarkup, buildWebPageSchema } from "@/app/components/seo/schema"
import { scopedPublicConvexClient } from "@/app/lib/convex/server-client"
import { borrowPageSourceFor, fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { LEND_PAGE_FRESH_SECONDS } from "@/app/lib/data/providers/lend/source"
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

/**
 * The list's public data (its markets, one row per pool) shared across requests for as long as Lend's (P7: every
 * request made four Convex reads). The network mode is read outside the cache, which cannot read cookies; a failed
 * read is never cached: the request reads again on its own.
 *
 * The key carries the rows' version: the cache outlives a deploy, so rows built by an older build are served on the
 * first load after it. Bump `BORROW_LIST_ROWS_VERSION` whenever a row's fields or their meaning change (v1 rows held a
 * debt-weighted premium and no range: Sepolia's first load read "+1.97%" for "+1.83–2.20%", 23 Dec).
 */
const BORROW_LIST_ROWS_VERSION = "borrow-page-v2"

async function readBorrowList() {
  const read = async (client?: Parameters<typeof borrowPageSourceFor>[0] | null) => {
    const pageData = await fetchBorrowPage(client ? borrowPageSourceFor(client) : undefined)
    // One row per pool (list, Trending and search); a pool's band markets are routed by RiskModule.routeOf.
    return { pageData, poolCatalog: await groupBorrowRowsByPool(pageData.poolCatalog, client ?? undefined) }
  }
  try {
    const { client, scopeKey } = await scopedPublicConvexClient()
    if (client) {
      return await unstable_cache(() => read(client), [BORROW_LIST_ROWS_VERSION, scopeKey], { revalidate: LEND_PAGE_FRESH_SECONDS })()
    }
  } catch {
    // Read uncached below.
  }
  return read()
}

export default async function BorrowPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()

  const [{ pageData, poolCatalog }, requestHeaders] = await Promise.all([readBorrowList(), headers()])
  const userAgent = requestHeaders.get("user-agent") ?? ""
  const initialIsDesktop = !/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)
  const { walletId, borrowableAssets, pendingRows } = pageData
  // Loop pools' collateral is Loop's deposit: Borrow's headline counts only its own, so Borrow + Loop = every pledge,
  // once (Josue, 22 Dec). The rows stay listed: a loop is a pledge on its Spoke.
  const loopPledgedUsd = poolCatalog.reduce((sum, row) => sum + (row.loopPool && row.tvlUsd > 0 ? row.tvlUsd : 0), 0)
  const heroMetrics =
    loopPledgedUsd > 0
      ? {
          ...pageData.heroMetrics,
          totalTvlUsd: Math.max(0, pageData.heroMetrics.totalTvlUsd - loopPledgedUsd),
          totalCollateralUsd: Math.max(0, pageData.heroMetrics.totalCollateralUsd - loopPledgedUsd),
          loopPledgedUsd,
        }
      : pageData.heroMetrics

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
                pageData={{ walletId, poolCatalog, borrowableAssets, pendingRows, heroMetrics }}
                initialIsDesktop={initialIsDesktop}
              />
            </div>
          </main>
        </div>
      </>
    </PageTransition>
  )
}
