import { connection } from "next/server"
import type { Metadata } from "next"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { PageTransition } from "@/app/components/page-transition"
import { RewardsPageClient } from "./rewards-page-client"
import { localizedTitle } from "@/app/lib/i18n/server-title"

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: await localizedTitle("Rewards"),
    description: "Earn AVA, redeem it for fee discounts, invite friends and see the referral leaderboard.",
    path: "/rewards",
    keywords: ["Avana rewards", "AVA", "referrals", "leaderboard"],
  })
}

export default async function RewardsPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  return (
    <PageTransition>
      <div className="bg-background">
        <main className="container mx-auto px-3 py-6 sm:px-4 md:py-10">
          <div className="mx-auto max-w-[1120px]">
            {/* No Suspense around it: React streamed the page's body after an empty fallback, so the footer painted under
                the header and then dropped, and the first quest picture waited for that. */}
            <RewardsPageClient />
          </div>
        </main>
      </div>
    </PageTransition>
  )
}
