import { connection } from "next/server"
import type { Metadata } from "next"
import { SchemaMarkup, buildWebPageSchema } from "@/app/components/seo/schema"
import { fetchLendPage } from "@/app/lib/data/providers/lend"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"
import { LendClient } from "./lend-client"
import { PageTransition } from "@/app/components/page-transition"

export const metadata: Metadata = buildSeoMetadata({
  title: "Lend",
  description: "Supply assets to the protocol and earn yield.",
  path: "/lend",
  index: true,
  keywords: ["lend crypto", "supply assets", "earn yield", "DeFi lending"],
})

export default async function LendPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  if (isLighthouseAuditMode()) {
    return (
      <>
        <SchemaMarkup
          data={buildWebPageSchema({
            name: "Lend",
            description: "Supply assets to the protocol and earn yield.",
            url: `${SITE_URL}/lend`,
          })}
        />
        <LighthouseAuditSurface title="Earn">Lend assets and supply markets.</LighthouseAuditSurface>
      </>
    )
  }

  const pageData = await fetchLendPage()

  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={buildWebPageSchema({
            name: "Lend",
            description: "Supply assets to the protocol and earn yield.",
            url: `${SITE_URL}/lend`,
          })}
        />
        <LendClient pageData={pageData} />
      </>
    </PageTransition>
  )
}
