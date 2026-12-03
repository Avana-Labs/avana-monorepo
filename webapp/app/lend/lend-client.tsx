"use client"

import { useRouter } from "next/navigation"
import type { LendPageData } from "@/app/lib/data/providers/lend"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
import { LendHero } from "./components/lend-hero"
import { FeaturedGhoCard } from "./components/featured-gho-card"
import { LendAssetSpokes } from "./components/lend-asset-spokes"

export function LendClient({ pageData }: { pageData: LendPageData }) {
  const router = useRouter()
  // Render the server-provided (live Convex) page data directly — no client-side
  const { markets, assetGroups, featuredGho } = pageData

  // Token prices come from the global TokenPricesProvider in ProductRuntimeProviders (seeded
  // with the live oracle on the server). A local provider here would shadow that seed with an
  // empty context and pin every price to the fixture.
  return (
    <div className="bg-background">
      <main className="pb-8 pt-6 md:pt-10">
        <h1 className="sr-only">Earn</h1>
        <div className="container mx-auto px-4">
          <div className="mx-auto max-w-[1120px]">
            <LendHero markets={markets} />

            <div className="mt-7">
              <FeaturedGhoCard gho={featuredGho ?? null} />
            </div>

            {/* The top markets by APY across every product (Loop, Borrow pools, Umbrella, Lend). */}
            <HotMarketsCard layout="grid" className="mt-7" />

            <LendAssetSpokes
              groups={assetGroups}
              onDeposit={(marketId) => router.push(actionPagePath("lend", "deposit", { market: marketId }))}
            />
          </div>
        </div>
      </main>
    </div>
  )
}
