import { connection } from "next/server"
import type { Metadata } from "next"
import { localizedTitle, serverTitleTranslator } from "@/app/lib/i18n/server-title"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { applyPoolPreloadedOverlays, getPoolDetailFromConvex } from "@/app/lib/borrow-detail/convex-detail"
import { loadPoolBandsHeroHistory } from "@/app/lib/detail-page/market-hero-history"
import { compactHeroFeeds } from "@/app/lib/chart-feeds/compact"
import { withPledgedTip } from "@/app/lib/chart-feeds"
import { fetchCollateralBands, fetchCollateralMarketDocs } from "@/app/lib/detail-page/collateral-bands-server"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { canonicalBandSlug, groupBorrowPoolRows, poolBandSlugs } from "@/app/lib/borrow-system/pool-groups"
import { preloadDetailQuickStats } from "@/app/lib/detail-page/quick-stats-preload"
import { readPreloadedQuickStats } from "@/app/lib/detail-page/apply-preloaded-overlays"
import { marketOfRoute } from "@/app/lib/market-address/route-segments"
import { NotFoundContent } from "@/app/not-found-content"
import { BorrowMarketDetailClientShell } from "./page-client-shell"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ network: string; spoke: string; pair: string }>
}

async function marketOfPage(params: PageProps["params"]) {
  const { network, spoke, pair } = await params
  return marketOfRoute("pool", network, [spoke, pair])
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  await connection()
  const market = await marketOfPage(params)
  const detail = market.found ? await getPoolDetailFromConvex(market.id) : null
  if (!detail)
    return {
      title: await localizedTitle("Page not found"),
      description: "Explore borrow market details, supported collateral, and available liquidity on Avana.",
    }
  const t = await serverTitleTranslator()
  return buildSeoMetadata({
    title: `${detail.hero.name} · ${t("Borrow")}`,
    description: detail.about.description,
    path: market.path,
    index: true,
    keywords: [detail.hero.name, "LP collateral", "borrow against AMM positions"],
  })
}

export default async function MarketDetailPage({ params }: PageProps) {
  await connection()
  // The pool lists name no market: they are read while the address is looked up.
  const docsPromise = fetchCollateralMarketDocs()
  const borrowPromise = fetchBorrowPage().catch(() => null)
  const market = await marketOfPage(params)
  if (!market.found) {
    if (market.otherNetwork) return <NotFoundContent otherNetwork={market.otherNetwork} product="borrow" />
    // Rendered, not thrown: the page runs after its loading frame has streamed, where a thrown notFound() fails that
    // boundary (React #419 in the console). The same 404 page shows.
    return <NotFoundContent />
  }

  const docs = await docsPromise
  // A pool's bands share its address; the page is its canonical band's.
  const slug = canonicalBandSlug(market.id, docs)
  const marketId = slug
  const bandSlugs = poolBandSlugs(slug, docs)

  const detailPromise = getPoolDetailFromConvex(marketId)
  // The bands are read beside the rest, not after it: one round trip less before the page shows.
  const [feeds, quickStatsPreload, detailRaw, borrow, bands] = await Promise.all([
    loadPoolBandsHeroHistory([slug, ...bandSlugs.filter((band) => band !== slug)]),
    preloadDetailQuickStats("pool", marketId),
    detailPromise,
    borrowPromise,
    borrowPromise.then((borrow) => fetchCollateralBands(slug, { docs, borrow })),
  ])
  if (!detailRaw) return <NotFoundContent />
  const detail = applyPoolPreloadedOverlays(detailRaw, {
    quickStats: readPreloadedQuickStats(quickStatsPreload),
  })
  const poolRow = borrow
    ? groupBorrowPoolRows(
        borrow.poolCatalog.filter((row) => bandSlugs.includes(row.id)),
        docs,
      ).find((row) => row.id === slug)
    : undefined
  const pageDetail = poolRow ? { ...detail, row: { ...detail.row, ...poolRow } } : detail
  const canonicalUrl = `${SITE_URL}${market.path}`
  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={[
            buildWebPageSchema({
              name: `${detail.hero.name} · Avana Borrow`,
              description: detail.about.description,
              url: canonicalUrl,
            }),
            buildBreadcrumbSchema([
              { name: "Home", url: SITE_URL },
              { name: "Borrow", url: `${SITE_URL}/borrow` },
              { name: detail.hero.name, url: canonicalUrl },
            ]),
            buildFaqSchema(detail.faqs.map((faq) => ({ question: faq.question, answer: faq.answer }))),
          ]}
        />
        {/* The chart history goes over once, as numbers; the shell builds each range back (chart-feeds/compact.ts). */}
        <BorrowMarketDetailClientShell
          detail={pageDetail}
          heroFeeds={compactHeroFeeds(withPledgedTip(feeds, poolRow?.tvlUsd))}
          bands={bands}
          bandSlugs={bandSlugs}
          pageSlug={market.id}
        />
      </>
    </PageTransition>
  )
}
