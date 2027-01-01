import { connection } from "next/server"
import type { Metadata } from "next"
import { localizedTitle, serverTitleTranslator } from "@/app/lib/i18n/server-title"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { applyLendPreloadedOverlays, getLendMarketDetailFromConvex } from "@/app/lib/lend-detail/convex-detail"
import { loadMarketHeroHistory } from "@/app/lib/detail-page/market-hero-history"
import { preloadDetailQuickStats } from "@/app/lib/detail-page/quick-stats-preload"
import { readPreloadedQuickStats } from "@/app/lib/detail-page/apply-preloaded-overlays"
import { marketOfRoute } from "@/app/lib/market-address/route-segments"
import { NotFoundContent } from "@/app/not-found-content"
import { LendMarketDetailClientShell } from "./page-client-shell"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ network: string; token: string }>
}

async function marketOfPage(params: PageProps["params"]) {
  const { network, token } = await params
  return marketOfRoute("earn", network, [token])
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  await connection()
  const market = await marketOfPage(params)
  const detail = market.found ? await getLendMarketDetailFromConvex(market.id) : null
  if (!detail)
    return {
      title: await localizedTitle("Page not found"),
      description: "Explore lend market details, supply APY, and available liquidity on Avana.",
    }
  const t = await serverTitleTranslator()
  return buildSeoMetadata({
    title: `${detail.hero.name} · ${t("Earn")}`,
    description: detail.about.description,
    path: market.path,
    index: true,
    keywords: [detail.hero.name, "supply yield", "DeFi lend market"],
  })
}

export default async function LendMarketDetailPage({ params }: PageProps) {
  await connection()
  const market = await marketOfPage(params)
  if (!market.found) {
    if (market.otherNetwork === "sandbox") {
      // A Sandbox token Sepolia also lists (USDC): its Sepolia market is offered in place of the Sandbox one.
      const twin = await marketOfRoute("earn", "sepolia", [(await params).token])
      const twinDetail = twin.found ? await getLendMarketDetailFromConvex(twin.id) : null
      return (
        <NotFoundContent
          otherNetwork="sandbox"
          product="earn"
          {...(twinDetail ? { twin: { href: twin.path, symbol: twinDetail.hero.symbol } } : {})}
        />
      )
    }
    if (market.otherNetwork) return <NotFoundContent otherNetwork={market.otherNetwork} product="earn" />
    // Rendered, not thrown: the page runs after its loading frame has streamed, where a thrown notFound() fails that
    // boundary (React #419 in the console). The same 404 page shows.
    return <NotFoundContent />
  }
  const marketId = market.id

  const [detailRaw, feeds, quickStatsPreload] = await Promise.all([
    getLendMarketDetailFromConvex(marketId),
    loadMarketHeroHistory("lend", marketId),
    preloadDetailQuickStats("lend", marketId),
  ])
  if (!detailRaw) return <NotFoundContent />
  const detail = applyLendPreloadedOverlays(detailRaw, {
    quickStats: readPreloadedQuickStats(quickStatsPreload),
    baselinePriceSymbol: detailRaw.hero.symbol,
  })
  const detailWithFeeds = { ...detail, ...feeds }
  const canonicalUrl = `${SITE_URL}${market.path}`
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
              { name: "Earn", url: `${SITE_URL}/earn` },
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
