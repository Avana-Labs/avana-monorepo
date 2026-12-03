import { connection } from "next/server"
import { notFound } from "next/navigation"
import type { Metadata } from "next"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { applyAssetPreloadedOverlays, getAssetDetailFromConvex } from "@/app/lib/borrow-detail/convex-detail"
import { normalizeBorrowAssetRouteId } from "@/app/lib/borrow-routes"
import { loadMarketHeroHistory } from "@/app/lib/detail-page/market-hero-history"
import { preloadDetailQuickStats } from "@/app/lib/detail-page/quick-stats-preload"
import { readPreloadedQuickStats } from "@/app/lib/detail-page/apply-preloaded-overlays"
import { AssetDetailClient } from "@/app/borrow/assets/[assetId]/asset-detail-client"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ assetId: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { assetId } = await params
  // Audit build has no live backend: resolve metadata statically (no async data fetch) so the
  // description lands in the initial <head> for Lighthouse instead of streaming in late.
  if (isLighthouseAuditMode())
    return buildSeoMetadata({
      title: "Asset · Avana Borrow",
      description: "View asset details, borrow rates, and supply data on Avana.",
      path: `/borrow/assets/${assetId}`,
      keywords: ["borrow against LP tokens"],
    })
  const detail = await getAssetDetailFromConvex(assetId)
  if (!detail)
    return { title: "Asset · Avana", description: "View asset details, borrow rates, and supply data on Avana." }
  return buildSeoMetadata({
    title: `${detail.hero.symbol} · Avana Borrow`,
    description: detail.about.description,
    path: `/borrow/assets/${assetId}`,
    index: true,
    keywords: [detail.hero.symbol, detail.hero.name, "borrow against LP tokens"],
  })
}

export default async function BorrowAssetPage({ params }: PageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { assetId } = await params
  if (isLighthouseAuditMode()) return <LighthouseAuditSurface title="Asset data" eyebrow={assetId} />

  // The route id is the services/convex slug of the debt reserve.
  const canonicalSlug = normalizeBorrowAssetRouteId(assetId)
  const [detailRawConvex, feeds, quickStatsPreload] = await Promise.all([
    getAssetDetailFromConvex(assetId),
    loadMarketHeroHistory("asset", canonicalSlug),
    preloadDetailQuickStats("asset", canonicalSlug),
  ])
  // No services/convex row for this debt reserve: 404, like the pool and lend routes.
  if (!detailRawConvex) notFound()
  const detailBase = detailRawConvex
  const detail = applyAssetPreloadedOverlays(detailBase, {
    quickStats: readPreloadedQuickStats(quickStatsPreload),
    baselinePriceSymbol: detailBase.hero.symbol,
  })
  const detailWithFeeds = { ...detail, ...feeds }
  const canonicalUrl = `${SITE_URL}/borrow/assets/${assetId}`
  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={[
            buildWebPageSchema({
              name: `${detail.hero.symbol} · Avana Borrow`,
              description: detail.about.description,
              url: canonicalUrl,
            }),
            buildBreadcrumbSchema([
              { name: "Home", url: SITE_URL },
              { name: "Borrow", url: `${SITE_URL}/borrow` },
              { name: detail.hero.symbol, url: canonicalUrl },
            ]),
            buildFaqSchema(detail.faqs.map((faq) => ({ question: faq.question, answer: faq.answer }))),
          ]}
        />
        {/* Signed out, the public price tree mounts no Convex provider; the page reads Convex directly. */}
        <SiweConvexProvider>
          <AssetDetailClient detail={detailWithFeeds} />
        </SiweConvexProvider>
      </>
    </PageTransition>
  )
}
