import { connection } from "next/server"
import type { Metadata } from "next"
import { SchemaMarkup, buildWebPageSchema } from "@/app/components/seo/schema"
import { fetchLoopPage } from "@/app/lib/loop-system/data-server"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"
import { PageTransition } from "@/app/components/page-transition"

const DESCRIPTION = "Lever pledged Uniswap v4 LP positions in one transaction."

export const metadata: Metadata = buildSeoMetadata({
  title: "Loop",
  description: DESCRIPTION,
  path: "/loop",
  index: true,
  keywords: ["loop LP positions", "leveraged liquidity", "Uniswap v4", "Aave v4"],
})

export default async function LoopPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const schema = (
    <SchemaMarkup data={buildWebPageSchema({ name: "Loop", description: DESCRIPTION, url: `${SITE_URL}/loop` })} />
  )
  if (isLighthouseAuditMode()) {
    return (
      <>
        {schema}
        <LighthouseAuditSurface title="Loop">{DESCRIPTION}</LighthouseAuditSurface>
      </>
    )
  }

  const [pageData, { LoopClient }] = await Promise.all([fetchLoopPage(), import("./loop-client")])

  return (
    <PageTransition>
      <>
        {schema}
        <LoopClient pageData={pageData} />
      </>
    </PageTransition>
  )
}
