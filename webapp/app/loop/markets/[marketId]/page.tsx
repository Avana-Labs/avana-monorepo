import { connection } from "next/server"
import type { Metadata } from "next"
import { notFound, permanentRedirect } from "next/navigation"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { fetchLoopMarketDetail } from "@/app/lib/loop-system/data-server"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import { loopAboutDescription, loopFaqs } from "@/app/lib/loop-system/content"
import { LoopMarketDetailClientShell } from "./page-client-shell"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ marketId: string }>
}

const FALLBACK_TITLE = "Loop market · Avana"

/** "USDC / USDT · Borrow USDC": the pool and the debt it borrows (English, for SEO). */
function loopPageTitle(detail: LoopMarketDetail) {
  return translateLoopMarketTitle((key) => key, detail.market.pairLabel, detail.market.debt.symbol)
}
const FALLBACK_DESCRIPTION = "Explore Loop market details, leverage, swap fees and borrow rates on Avana."

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params
  // Audit build has no live backend: resolve metadata statically so the description lands in the initial <head>.
  if (isLighthouseAuditMode())
    return buildSeoMetadata({
      title: FALLBACK_TITLE,
      description: FALLBACK_DESCRIPTION,
      path: `/loop/markets/${marketId}`,
      keywords: ["leveraged LP", "loop market", "Uniswap v4"],
    })
  const detail = await fetchLoopMarketDetail(marketId).catch(() => null)
  if (!detail) return { title: FALLBACK_TITLE, description: FALLBACK_DESCRIPTION }
  return buildSeoMetadata({
    title: `${loopPageTitle(detail)} · Avana Loop`,
    description: loopAboutDescription(detail.market),
    path: `/loop/markets/${detail.id}`,
    index: true,
    keywords: [detail.market.pairLabel, detail.market.debt.symbol, "leveraged LP", "loop market", "Uniswap v4"],
  })
}

export default async function LoopMarketDetailPage({ params }: PageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params
  if (isLighthouseAuditMode()) return <LighthouseAuditSurface title="Total value locked" eyebrow={marketId} />

  const detail = await fetchLoopMarketDetail(marketId)
  if (!detail) notFound()
  // One page per (pool, debt): a band's slug moves to the pool's canonical one.
  if (detail.id !== decodeURIComponent(marketId)) permanentRedirect(`/loop/markets/${detail.id}`)
  const canonicalUrl = `${SITE_URL}/loop/markets/${marketId}`
  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={[
            buildWebPageSchema({
              name: `${loopPageTitle(detail)} · Avana Loop`,
              description: loopAboutDescription(detail.market),
              url: canonicalUrl,
            }),
            buildBreadcrumbSchema([
              { name: "Home", url: SITE_URL },
              { name: "Loop", url: `${SITE_URL}/loop` },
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
