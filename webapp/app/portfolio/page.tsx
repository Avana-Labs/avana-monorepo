import { connection } from "next/server"
import type { Metadata } from "next"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"
import { PageTransition } from "@/app/components/page-transition"
import { Portfolio2Content } from "@/app/portfolio-2/portfolio-2-content"

/**
 * The Portfolio (the redesign first reviewed at /portfolio-2, which now redirects here). Its components stay in
 * app/portfolio-2. The old address /dashboard is rewritten to this page (next.config.mjs). Like every account page it
 * stays out of the index (the root layout's noindex default).
 */
export const metadata: Metadata = buildSeoMetadata({
  title: "Portfolio",
  description: "Your net value, positions, accounts and activity across Avana.",
  path: "/portfolio",
  keywords: ["Avana portfolio", "positions", "health factor", "activity"],
})

export default async function PortfolioPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  if (isLighthouseAuditMode()) {
    return <LighthouseAuditSurface title="Portfolio">Track your accounts and positions.</LighthouseAuditSurface>
  }

  return (
    <PageTransition>
      <div className="bg-background">
        {/* The page container (1120px wide), matched by the Portfolio's loading skeleton in loading-states.tsx. */}
        <main className="container mx-auto px-3 py-6 sm:px-4 md:py-10">
          <div className="mx-auto max-w-[1120px]">
            <Portfolio2Content />
          </div>
        </main>
      </div>
    </PageTransition>
  )
}
