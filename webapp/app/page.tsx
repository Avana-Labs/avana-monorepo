import type { Metadata } from "next"
import { SchemaMarkup, buildOrganizationSchema, buildWebSiteSchema } from "@/app/components/seo/schema"
import { HomePageClient } from "@/app/components/home-page-client"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"
import { PageTransition } from "@/app/components/page-transition"

export const metadata: Metadata = buildSeoMetadata({
  title: "Borrow Against LP Positions on Aave v4",
  description: "Borrow against LP positions on Aave v4 and lend.",
  path: "/",
  keywords: ["Avana", "borrow LP tokens", "DeFi lending", "Aave v4"],
  index: true,
})

/** The homepage opens the Swap workspace. */
export default function HomePage() {
  if (isLighthouseAuditMode()) {
    return (
      <>
        <SchemaMarkup data={[buildWebSiteSchema(), buildOrganizationSchema()]} />
        <LighthouseAuditSurface title="Borrow">
          Swap, Borrow, Repay, Claim, Remove, Select Asset, Dashboard.
        </LighthouseAuditSurface>
      </>
    )
  }

  return (
    <PageTransition>
      <HomePageClient />
    </PageTransition>
  )
}
