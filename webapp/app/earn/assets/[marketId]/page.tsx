import { connection } from "next/server"
import { OpenInNetwork } from "@/app/components/network-mode/open-in-network"
import { SandboxOnlyMarket } from "@/app/components/network-mode/sandbox-only-market"
import { networkWithoutSandboxMarket } from "@/app/lib/sandbox-mode/sandbox-only-market"
import { networkOfMissingMarket } from "@/app/lib/network-mode/server"
import type { Metadata } from "next"
import { localizedTitle } from "@/app/lib/i18n/server-title"
import { notFound, redirect } from "next/navigation"
import { networkModeOfMarketSlug } from "@/app/lib/network-mode/modes"
import { fetchLendMarketSnapshots } from "@/app/lib/lend-system/market-hydration-server"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { applyLendPreloadedOverlays, getLendMarketDetailFromConvex } from "@/app/lib/lend-detail/convex-detail"
import { loadMarketHeroHistory } from "@/app/lib/detail-page/market-hero-history"
import { preloadDetailQuickStats } from "@/app/lib/detail-page/quick-stats-preload"
import { readPreloadedQuickStats } from "@/app/lib/detail-page/apply-preloaded-overlays"
import { LendMarketDetailClientShell } from "./page-client-shell"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ marketId: string }>
}

/** A token key for matching a market address to a symbol: lower case, letters and digits, WETH read as ETH. */
function tokenKey(value: string): string {
  const key = value.toLowerCase().replace(/[^a-z0-9]/g, "")
  return key === "weth" ? "eth" : key
}

/**
 * This network's Earn market for an address with no chain prefix that it does not have (a Sandbox slug such as "gho"
 * opened on Sepolia): the market of the same token, the first listed when two Hubs lend it. Null when none.
 */
async function equivalentLendMarketSlug(routeId: string): Promise<string | null> {
  let slug = routeId
  try {
    slug = decodeURIComponent(routeId)
  } catch {
    // A malformed escape: the address is read as given.
  }
  if (networkModeOfMarketSlug(slug)) return null
  const key = tokenKey(slug)
  if (!key) return null
  const markets = await fetchLendMarketSnapshots()
  return markets.find((market) => market.slug !== slug && tokenKey(market.symbol ?? "") === key)?.slug ?? null
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params
  const detail = await getLendMarketDetailFromConvex(marketId)
  if (!detail)
    return {
      title: await localizedTitle("Page not found"),
      description: "Explore lend market details, supply APY, and available liquidity on Avana.",
    }
  return buildSeoMetadata({
    title: `${detail.hero.name} · Earn`,
    description: detail.about.description,
    path: `/earn/assets/${marketId}`,
    index: true,
    keywords: [detail.hero.name, "supply yield", "DeFi lend market"],
  })
}

export default async function LendMarketDetailPage({ params }: PageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params

  const [detailRaw, feeds, quickStatsPreload] = await Promise.all([
    getLendMarketDetailFromConvex(marketId),
    loadMarketHeroHistory("lend", marketId),
    preloadDetailQuickStats("lend", marketId),
  ])
  if (!detailRaw) {
    // Another network's market (a shared Sepolia link in a Sandbox tab) opens there, not on a 404.
    const elsewhere = await networkOfMissingMarket(marketId)
    if (elsewhere) return <OpenInNetwork mode={elsewhere} />
    // A Sandbox address on a chain ("/earn/assets/gho" on Sepolia): the same token's market on this network (R1#12).
    const equivalent = await equivalentLendMarketSlug(marketId)
    if (equivalent) redirect(`/earn/assets/${encodeURIComponent(equivalent)}`)
    const network = await networkWithoutSandboxMarket("lend", marketId)
    if (network) return <SandboxOnlyMarket product="earn" network={network} />
    notFound()
  }
  const detail = applyLendPreloadedOverlays(detailRaw, {
    quickStats: readPreloadedQuickStats(quickStatsPreload),
    baselinePriceSymbol: detailRaw.hero.symbol,
  })
  const detailWithFeeds = { ...detail, ...feeds }
  const canonicalUrl = `${SITE_URL}/earn/assets/${marketId}`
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
