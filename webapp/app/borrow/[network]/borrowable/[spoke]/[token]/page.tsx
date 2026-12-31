import { connection } from "next/server"
import type { Metadata } from "next"
import { localizedTitle, serverTitleTranslator } from "@/app/lib/i18n/server-title"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { applyAssetPreloadedOverlays, getAssetDetailFromConvex } from "@/app/lib/borrow-detail/convex-detail"
import { withUtilizationFeedFixture } from "@/app/lib/market-fixtures"
import { loadMarketHeroHistory } from "@/app/lib/detail-page/market-hero-history"
import { preloadDetailQuickStats } from "@/app/lib/detail-page/quick-stats-preload"
import { readPreloadedQuickStats } from "@/app/lib/detail-page/apply-preloaded-overlays"
import { AssetDetailClient } from "@/app/borrow/[network]/borrowable/[spoke]/[token]/asset-detail-client"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { marketOfRoute } from "@/app/lib/market-address/route-segments"
import { NotFoundContent } from "@/app/not-found-content"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ network: string; spoke: string; token: string }>
}

async function marketOfPage(params: PageProps["params"]) {
  const { network, spoke, token } = await params
  return marketOfRoute("asset", network, [spoke, token])
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  await connection()
  const market = await marketOfPage(params)
  const detail = market.found ? await getAssetDetailFromConvex(market.id) : null
  if (!detail)
    return { title: await localizedTitle("Page not found"), description: "View asset details, borrow rates, and deposit data on Avana." }
  const t = await serverTitleTranslator()
  return buildSeoMetadata({
    title: `${detail.hero.symbol} · ${t("Borrow")}`,
    description: detail.about.description,
    path: market.path,
    index: true,
    keywords: [detail.hero.symbol, detail.hero.name, "borrow against LP tokens"],
  })
}

export default async function BorrowAssetPage({ params }: PageProps) {
  await connection()
  const market = await marketOfPage(params)
  if (!market.found) {
    if (market.otherNetwork) return <NotFoundContent otherNetwork={market.otherNetwork} product="borrow" />
    // Rendered, not thrown: the page runs after its loading frame has streamed, where a thrown notFound() fails that
    // boundary (React #419 in the console). The same 404 page shows.
    return <NotFoundContent />
  }
  const canonicalSlug = market.id
  const [detailRawConvex, feeds, quickStatsPreload] = await Promise.all([
    getAssetDetailFromConvex(canonicalSlug),
    loadMarketHeroHistory("asset", canonicalSlug),
    preloadDetailQuickStats("asset", canonicalSlug),
  ])
  if (!detailRawConvex) return <NotFoundContent />
  const detailBase = detailRawConvex
  const detail = applyAssetPreloadedOverlays(detailBase, {
    quickStats: readPreloadedQuickStats(quickStatsPreload),
    baselinePriceSymbol: detailBase.hero.symbol,
  })
  const detailWithFeeds = {
    ...detail,
    ...feeds,
    heroUtilizationFeed: withUtilizationFeedFixture(feeds.heroUtilizationFeed, {
      fixture: detail.row.fixture,
      symbol: detail.hero.symbol,
      utilizationPct: detail.row.utilization,
    }),
  }
  const canonicalUrl = `${SITE_URL}${market.path}`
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
