import { connection } from "next/server"
import { OpenInNetwork } from "@/app/components/network-mode/open-in-network"
import { SandboxOnlyMarket } from "@/app/components/network-mode/sandbox-only-market"
import { networkWithoutSandboxMarket } from "@/app/lib/sandbox-mode/sandbox-only-market"
import { networkOfMissingMarket } from "@/app/lib/network-mode/server"
import { notFound, permanentRedirect } from "next/navigation"
import type { Metadata } from "next"
import { localizedTitle } from "@/app/lib/i18n/server-title"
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
import { BorrowMarketDetailClientShell } from "./page-client-shell"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ marketId: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params
  const detail = await getPoolDetailFromConvex(marketId)
  if (!detail)
    return {
      title: await localizedTitle("Page not found"),
      description: "Explore borrow market details, supported collateral, and available liquidity on Avana.",
    }
  return buildSeoMetadata({
    title: `${detail.hero.name} · Borrow`,
    description: detail.about.description,
    path: `/borrow/collateral/${marketId}`,
    index: true,
    keywords: [detail.hero.name, "LP collateral", "borrow against AMM positions"],
  })
}

export default async function MarketDetailPage({ params }: PageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params

  // One page per pair on its Spoke: a band market's URL (any band of any of its pools) moves to the canonical band.
  const slug = decodeURIComponent(marketId)
  const docs = await fetchCollateralMarketDocs()
  const canonical = canonicalBandSlug(slug, docs)
  if (canonical !== slug) permanentRedirect(`/borrow/collateral/${encodeURIComponent(canonical)}`)
  const bandSlugs = poolBandSlugs(slug, docs)

  const detailPromise = getPoolDetailFromConvex(marketId)
  const [feeds, quickStatsPreload, detailRaw, borrow] = await Promise.all([
    // The chart covers every band of the pair's pools, as Key Statistics does (Total Pledged sums the bands).
    loadPoolBandsHeroHistory([slug, ...bandSlugs.filter((band) => band !== slug)]),
    preloadDetailQuickStats("pool", marketId),
    detailPromise,
    fetchBorrowPage().catch(() => null),
  ])
  if (!detailRaw) {
    // Another network's market (a shared Sepolia link in a Sandbox tab) opens there, not on a 404.
    const elsewhere = await networkOfMissingMarket(marketId)
    if (elsewhere) return <OpenInNetwork mode={elsewhere} />
    const network = await networkWithoutSandboxMarket("pool", marketId)
    if (network) return <SandboxOnlyMarket product="borrow" network={network} />
    notFound()
  }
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
  const pageDetail = poolRow ? { ...detail, row: { ...detail.row, ...poolRow } } : detail
  const canonicalUrl = `${SITE_URL}/borrow/collateral/${marketId}`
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
          // The chart ends at the list row's Total Pledged: one number on Borrow and on this page.
          heroFeeds={compactHeroFeeds(withPledgedTip(feeds, poolRow?.tvlUsd))}
          bands={bands}
          bandSlugs={bandSlugs}
        />
      </>
    </PageTransition>
  )
}
