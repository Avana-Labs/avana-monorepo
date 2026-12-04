import { connection } from "next/server"
import { notFound, permanentRedirect } from "next/navigation"
import type { Metadata } from "next"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { applyPoolPreloadedOverlays, getPoolDetailFromConvex } from "@/app/lib/borrow-detail/convex-detail"
import { loadPoolBandsHeroHistory } from "@/app/lib/detail-page/market-hero-history"
import { fetchCollateralBands, fetchCollateralMarketDocs } from "@/app/lib/detail-page/collateral-bands-server"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { canonicalBandSlug, groupBorrowPoolRows, poolBandSlugs } from "@/app/lib/borrow-system/pool-groups"
import { preloadDetailQuickStats } from "@/app/lib/detail-page/quick-stats-preload"
import { readPreloadedQuickStats } from "@/app/lib/detail-page/apply-preloaded-overlays"
import { BorrowMarketDetailClientShell } from "./page-client-shell"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ marketId: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params
  // Audit build has no live backend: resolve metadata statically so the description lands in the
  // initial <head> for Lighthouse instead of streaming in late.
  if (isLighthouseAuditMode())
    return buildSeoMetadata({
      title: "Market · Avana Borrow",
      description: "Explore borrow market details, supported collateral, and available liquidity on Avana.",
      path: `/borrow/markets/${marketId}`,
      keywords: ["LP collateral", "borrow against AMM positions"],
    })
  const detail = await getPoolDetailFromConvex(marketId)
  if (!detail)
    return {
      title: "Market · Avana",
      description: "Explore borrow market details, supported collateral, and available liquidity on Avana.",
    }
  return buildSeoMetadata({
    title: `${detail.hero.name} · Avana Borrow`,
    description: detail.about.description,
    path: `/borrow/markets/${marketId}`,
    index: true,
    keywords: [detail.hero.name, "LP collateral", "borrow against AMM positions"],
  })
}

export default async function MarketDetailPage({ params }: PageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params
  if (isLighthouseAuditMode()) return <LighthouseAuditSurface title="Total supplied" eyebrow={marketId} />

  // One page per pair on its Spoke: a band market's URL (any band of any of its pools) moves to the canonical band.
  const slug = decodeURIComponent(marketId)
  const docs = await fetchCollateralMarketDocs()
  const canonical = canonicalBandSlug(slug, docs)
  if (canonical !== slug) permanentRedirect(`/borrow/markets/${encodeURIComponent(canonical)}`)
  const bandSlugs = poolBandSlugs(slug, docs)

  const detailPromise = getPoolDetailFromConvex(marketId)
  const [feeds, quickStatsPreload, detailRaw, borrow] = await Promise.all([
    // The chart covers every band of the pair's pools, as Key Statistics does (Total Pledged sums the bands).
    loadPoolBandsHeroHistory([slug, ...bandSlugs.filter((band) => band !== slug)]),
    preloadDetailQuickStats("pool", marketId),
    detailPromise,
    fetchBorrowPage().catch(() => null),
  ])
  if (!detailRaw) notFound()
  const bands = await fetchCollateralBands(slug, { docs, borrow })
  const detail = applyPoolPreloadedOverlays(detailRaw, {
    quickStats: readPreloadedQuickStats(quickStatsPreload),
  })
  // The page's row is the pair's: TVL and LTV over its pools' bands.
  const poolRow = borrow
    ? groupBorrowPoolRows(
        borrow.poolCatalog.filter((row) => bandSlugs.includes(row.id)),
        docs,
      ).find((row) => row.id === slug)
    : undefined
  const detailWithFeeds = { ...detail, ...feeds, ...(poolRow ? { row: { ...detail.row, ...poolRow } } : {}) }
  const canonicalUrl = `${SITE_URL}/borrow/markets/${marketId}`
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
        <BorrowMarketDetailClientShell detail={detailWithFeeds} bands={bands} bandSlugs={bandSlugs} />
      </>
    </PageTransition>
  )
}
