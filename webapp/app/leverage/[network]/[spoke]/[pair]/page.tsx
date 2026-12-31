import { connection } from "next/server"
import type { Metadata } from "next"
import { localizedTitle, serverTitleTranslator } from "@/app/lib/i18n/server-title"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { fetchLoopMarketDetail } from "@/app/lib/loop-system/data-server"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import { loopAboutDescription, loopFaqs } from "@/app/lib/loop-system/content"
import { marketOfRoute } from "@/app/lib/market-address/route-segments"
import { NotFoundContent } from "@/app/not-found-content"
import { LoopMarketDetailClientShell } from "./page-client-shell"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ network: string; spoke: string; pair: string }>
  searchParams: Promise<{ borrow?: string | string[] }>
}

function loopPageTitle(detail: LoopMarketDetail) {
  return translateLoopMarketTitle((key) => key, detail.market.pairLabel, detail.market.debt.symbol)
}
const FALLBACK_DESCRIPTION = "Explore Leverage market details, leverage, swap fees and borrow rates on Avana."

async function marketOfPage({ params, searchParams }: PageProps) {
  const [{ network, spoke, pair }, { borrow }] = await Promise.all([params, searchParams])
  return marketOfRoute("loop", network, [spoke, pair], Array.isArray(borrow) ? borrow[0] : borrow)
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  await connection()
  const market = await marketOfPage(props)
  const detail = market.found ? await fetchLoopMarketDetail(market.id).catch(() => null) : null
  if (!detail) return { title: await localizedTitle("Page not found"), description: FALLBACK_DESCRIPTION }
  const t = await serverTitleTranslator()
  return buildSeoMetadata({
    title: `${translateLoopMarketTitle(t, detail.market.pairLabel, detail.market.debt.symbol)} · ${t("Leverage")}`,
    description: loopAboutDescription(detail.market),
    path: market.path,
    index: true,
    keywords: [detail.market.pairLabel, detail.market.debt.symbol, "leveraged LP", "leverage market", "Uniswap v4"],
  })
}

export default async function LoopMarketDetailPage(props: PageProps) {
  await connection()
  const market = await marketOfPage(props)
  if (!market.found) {
    if (market.otherNetwork) return <NotFoundContent otherNetwork={market.otherNetwork} product="loop" />
    // Rendered, not thrown: the page runs after its loading frame has streamed, where a thrown notFound() fails that
    // boundary (React #419 in the console). The same 404 page shows.
    return <NotFoundContent />
  }

  const detail = await fetchLoopMarketDetail(market.id)
  if (!detail) return <NotFoundContent />
  const canonicalUrl = `${SITE_URL}${market.path}`
  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={[
            buildWebPageSchema({
              name: `${loopPageTitle(detail)} · Avana Leverage`,
              description: loopAboutDescription(detail.market),
              url: canonicalUrl,
            }),
            buildBreadcrumbSchema([
              { name: "Home", url: SITE_URL },
              { name: "Leverage", url: `${SITE_URL}/leverage` },
              { name: loopPageTitle(detail), url: canonicalUrl },
            ]),
            buildFaqSchema(loopFaqs(detail.market)),
          ]}
        />
        <LoopMarketDetailClientShell detail={detail} />
      </>
    </PageTransition>
  )
}
