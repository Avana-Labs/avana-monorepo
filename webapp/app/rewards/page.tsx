import { Suspense } from "react"
import { connection } from "next/server"
import type { Metadata } from "next"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { PageTransition } from "@/app/components/page-transition"
import { RewardsPageClient } from "./rewards-page-client"

export const metadata: Metadata = buildSeoMetadata({
  title: "Rewards",
  description: "Earn points, redeem them for fee discounts, invite friends and see the referral leaderboard.",
  path: "/rewards",
  keywords: ["Avana rewards", "points", "referrals", "leaderboard"],
})

export default async function RewardsPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  return (
    <PageTransition>
      <div className="bg-background">
        <main className="container mx-auto px-3 py-6 sm:px-4 md:py-10">
          <div className="mx-auto max-w-[1152px]">
            <Suspense fallback={null}>
              <RewardsPageClient />
            </Suspense>
          </div>
        </main>
      </div>
    </PageTransition>
  )
}
