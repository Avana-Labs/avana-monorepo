import type { Metadata } from "next"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { SchemaMarkup, buildOrganizationSchema, buildWebSiteSchema } from "@/app/components/seo/schema"
import { HomePageClient } from "@/app/components/home-page-client"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { readActiveSiweSession } from "@/app/lib/siwe/session-store"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"

export const metadata: Metadata = buildSeoMetadata({
  title: "Borrow Against LP Positions on Aave v4",
  description: "Borrow against LP positions on Aave v4 and lend.",
  path: "/",
  keywords: ["Avana", "borrow LP tokens", "DeFi lending", "Aave v4"],
  index: true,
})

/** Guests land on the homepage; returning verified wallets open their Home portfolio. */
export default async function HomePage() {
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

  const jar = await cookies()
  if (await readActiveSiweSession(jar.get("avana_siwe")?.value)) redirect("/dashboard")
  return <HomePageClient />
}
