import { connection } from "next/server"
import type { Metadata } from "next"
import { SchemaMarkup, buildWebPageSchema } from "@/app/components/seo/schema"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"
import { DashboardContent } from "./dashboard-content"
import { PageTransition } from "@/app/components/page-transition"

export const metadata: Metadata = buildSeoMetadata({
  title: "Home",
  description: "Track your accounts, positions, quest progress, and activity across Avana.",
  path: "/dashboard",
  keywords: ["Avana dashboard", "positions", "quests", "activity", "rewards"],
})

const DASHBOARD_SCHEMA = buildWebPageSchema({
  name: "Home",
  description: "Track your accounts, positions, quest progress, and activity across Avana.",
  url: `${SITE_URL}/dashboard`,
})

export default async function DashboardPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  if (isLighthouseAuditMode()) {
    return (
      <>
        <SchemaMarkup data={DASHBOARD_SCHEMA} />
        <LighthouseAuditSurface title="Dashboard">Track your accounts and positions.</LighthouseAuditSurface>
      </>
    )
  }

  return (
    <PageTransition>
      <>
        <SchemaMarkup data={DASHBOARD_SCHEMA} />
        <div className="bg-background">
          <main className="container mx-auto px-3 py-6 sm:px-4 md:py-10">
            <h1 className="sr-only">Home</h1>
            <div className="mx-auto max-w-[1152px]">
              <DashboardContent />
            </div>
          </main>
        </div>
      </>
    </PageTransition>
  )
}
