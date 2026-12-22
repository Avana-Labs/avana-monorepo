import { connection } from "next/server"
import type { Metadata } from "next"
import { headers } from "next/headers"
import { SchemaMarkup, buildWebPageSchema } from "@/app/components/seo/schema"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { groupBorrowRowsByPool } from "@/app/lib/detail-page/collateral-bands-server"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { BorrowPageClient } from "./borrow-page-client"
import { PageTransition } from "@/app/components/page-transition"

export const metadata: Metadata = buildSeoMetadata({
  title: "Borrow",
  description: "Unlock liquidity from LP positions and borrow against your collateral.",
  path: "/borrow",
  index: true,
  keywords: ["borrow LP tokens", "liquidity provider collateral", "Aave v4", "DeFi borrowing"],
})

export default async function BorrowPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()

  const [pageData, requestHeaders] = await Promise.all([fetchBorrowPage(), headers()])
  const userAgent = requestHeaders.get("user-agent") ?? ""
  const initialIsDesktop = !/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)
  const { walletId, borrowableAssets, pendingRows } = pageData
  // One row per pool (list, Trending and search); a pool's band markets are routed by RiskModule.routeOf.
  const poolCatalog = await groupBorrowRowsByPool(pageData.poolCatalog)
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
            <h1 className="sr-only">Borrow markets</h1>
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
