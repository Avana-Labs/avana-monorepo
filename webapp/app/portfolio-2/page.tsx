import { connection } from "next/server"
import type { Metadata } from "next"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"
import { PageTransition } from "@/app/components/page-transition"
import { Portfolio2Content } from "./portfolio-2-content"

/**
 * The redesigned Portfolio, served beside the current one (/dashboard) for review. Once one of the two is chosen,
 * the other route is removed. Like /dashboard it stays out of the index (the root layout's noindex default).
 */
export const metadata: Metadata = buildSeoMetadata({
  title: "Portfolio",
  description: "Your net value, positions, accounts and activity across Avana.",
  path: "/portfolio-2",
  keywords: ["Avana portfolio", "positions", "health factor", "activity"],
})

export default async function Portfolio2Page() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  if (isLighthouseAuditMode()) {
    return <LighthouseAuditSurface title="Portfolio">Track your accounts and positions.</LighthouseAuditSurface>
  }

  return (
    <PageTransition>
      <div className="bg-background">
        {/* The current Portfolio's (/dashboard) container, so both pages share one width and padding. */}
        <main className="container mx-auto px-3 py-6 sm:px-4 md:py-10">
          <div className="mx-auto max-w-[1120px]">
            <Portfolio2Content />
          </div>
        </main>
      </div>
    </PageTransition>
  )
}
