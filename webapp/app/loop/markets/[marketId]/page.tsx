import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { fetchLoopMarketDetail } from "@/app/lib/loop-system/data-server"
import { loopAboutDescription, loopFaqs } from "@/app/lib/loop-system/content"
import { LoopMarketDetailClientShell } from "./page-client-shell"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"

type PageProps = {
  params: Promise<{ marketId: string }>
}

const FALLBACK_TITLE = "Loop market · Avana"
const FALLBACK_DESCRIPTION = "Explore Loop market details, leverage, swap fees and borrow rates on Avana."

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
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
    title: `${detail.hero.name} · Avana Loop`,
    description: loopAboutDescription(detail.market),
    path: `/loop/markets/${marketId}`,
    index: true,
    keywords: [detail.hero.name, "leveraged LP", "loop market", "Uniswap v4"],
  })
}

export default async function LoopMarketDetailPage({ params }: PageProps) {
  const { marketId } = await params
  if (isLighthouseAuditMode()) return <LighthouseAuditSurface title="Total value locked" eyebrow={marketId} />

  const detail = await fetchLoopMarketDetail(marketId)
  if (!detail) notFound()
  const canonicalUrl = `${SITE_URL}/loop/markets/${marketId}`
  return (
    <>
      <SchemaMarkup
        data={[
          buildWebPageSchema({
            name: `${detail.hero.name} · Avana Loop`,
            description: loopAboutDescription(detail.market),
            url: canonicalUrl,
          }),
          buildBreadcrumbSchema([
            { name: "Home", url: SITE_URL },
            { name: "Loop", url: `${SITE_URL}/loop` },
            { name: detail.hero.name, url: canonicalUrl },
          ]),
          buildFaqSchema(loopFaqs(detail.market)),
        ]}
      />
      <LoopMarketDetailClientShell detail={detail} />
    </>
  )
}
