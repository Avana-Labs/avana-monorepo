import { connection } from "next/server"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { applyLendPreloadedOverlays, getLendMarketDetailFromConvex } from "@/app/lib/lend-detail/convex-detail"
import { loadMarketHeroHistory } from "@/app/lib/detail-page/market-hero-history"
import { preloadDetailQuickStats } from "@/app/lib/detail-page/quick-stats-preload"
import { readPreloadedQuickStats } from "@/app/lib/detail-page/apply-preloaded-overlays"
import { LendMarketDetailClientShell } from "./page-client-shell"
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
      title: "Earn market · Avana",
      description: "Explore lend market details, supply APY, and available liquidity on Avana.",
      path: `/lend/markets/${marketId}`,
      keywords: ["supply yield", "DeFi lend market"],
    })
  const detail = await getLendMarketDetailFromConvex(marketId)
  if (!detail)
    return {
      title: "Earn market · Avana",
      description: "Explore lend market details, supply APY, and available liquidity on Avana.",
    }
  return buildSeoMetadata({
    title: `${detail.hero.name} · Avana Earn`,
    description: detail.about.description,
    path: `/lend/markets/${marketId}`,
    index: true,
    keywords: [detail.hero.name, "supply yield", "DeFi lend market"],
  })
}

export default async function LendMarketDetailPage({ params }: PageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params
  if (isLighthouseAuditMode()) return <LighthouseAuditSurface title="Supply APY" eyebrow={marketId} />

  const [detailRaw, feeds, quickStatsPreload] = await Promise.all([
    getLendMarketDetailFromConvex(marketId),
    loadMarketHeroHistory("lend", marketId),
    preloadDetailQuickStats("lend", marketId),
  ])
  if (!detailRaw) notFound()
  const detail = applyLendPreloadedOverlays(detailRaw, {
    quickStats: readPreloadedQuickStats(quickStatsPreload),
    baselinePriceSymbol: detailRaw.hero.symbol,
  })
  const detailWithFeeds = { ...detail, ...feeds }
  const canonicalUrl = `${SITE_URL}/lend/markets/${marketId}`
  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={[
            buildWebPageSchema({
              name: `${detail.hero.name} · Avana Earn`,
              description: detail.about.description,
              url: canonicalUrl,
            }),
            buildBreadcrumbSchema([
              { name: "Home", url: SITE_URL },
              { name: "Earn", url: `${SITE_URL}/lend` },
              { name: detail.hero.name, url: canonicalUrl },
            ]),
            buildFaqSchema(detail.faqs.map((faq) => ({ question: faq.question, answer: faq.answer }))),
          ]}
        />
        <LendMarketDetailClientShell detail={detailWithFeeds} />
      </>
    </PageTransition>
  )
}
