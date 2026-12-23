"use client"

import { PHONE_PAGE_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { useRouter } from "next/navigation"
import type { LendPageData } from "@/app/lib/data/providers/lend"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { LendHero } from "./components/lend-hero"
import { FeaturedGhoCard } from "./components/featured-gho-card"
import { LendAssetSpokes } from "./components/lend-asset-spokes"

export function LendClient({ pageData }: { pageData: LendPageData }) {
  const router = useRouter()
  const { t } = useTranslation()
  // Render the server-provided (live Convex) page data directly — no client-side
  const { markets, assetGroups, featuredGho } = pageData

  // Token prices come from the global TokenPricesProvider in ProductRuntimeProviders (seeded
  // with the live oracle on the server). A local provider here would shadow that seed with an
  // empty context and pin every price to the fixture.
  return (
    <div className="bg-background">
      {/* Below lg the pinned Deposit bar covers the page's foot: room for it. */}
      <main className="pb-28 pt-6 md:pt-10 lg:pb-8">
        <div className="container mx-auto px-4">
          <div className="mx-auto max-w-[1120px]">
            {/* The page's name: a phone shows it above the figures, as Umbrella and Rewards do (Josue, 23 Dec 2026). */}
            <h1 className={PHONE_PAGE_TITLE_CLASS}>{t("Earn")}</h1>
            <LendHero markets={markets} />

            <div className="mt-7">
              <FeaturedGhoCard gho={featuredGho ?? null} />
            </div>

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
