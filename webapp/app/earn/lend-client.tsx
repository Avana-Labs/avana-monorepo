"use client"

import { PHONE_PAGE_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { withLendRates, withOwnDeposits } from "@/app/lib/lend-system/own-deposits"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { NO_SANDBOX_LEND_FIGURES, SandboxLendFiguresReader } from "@/app/lib/sandbox-mode/sandbox-own-deposits"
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
  // Sandbox #24: the Sandbox's market totals are the server's fixed snapshot; the tab's own simulated deposits are
  // added on top, so a deposit moves its row and Hub deposits. A chain's totals already hold the wallet's deposits.
  // The engine's own figure, as the market's page reads it: the two pages state the same numbers.
  // The rates too (X54): the tab's market list, which the visitor's own actions move, as Portfolio and the forms read.
  // Read by a Sandbox-only child: a chain's guest page has no Convex client for these queries.
  const sandbox = useIsSandbox()
  const [figures, setFigures] = useState(NO_SANDBOX_LEND_FIGURES)
  const { own, rates } = sandbox ? figures : NO_SANDBOX_LEND_FIGURES
  const shown = useMemo(() => withLendRates(withOwnDeposits(pageData, own), rates), [own, pageData, rates])
  const { markets, assetGroups, featuredGho } = shown

  // Token prices come from the global TokenPricesProvider in ProductRuntimeProviders (seeded
  // with the live oracle on the server). A local provider here would shadow that seed with an
  // empty context and pin every price to the fixture.
  return (
    <div className="bg-background">
      {sandbox ? <SandboxLendFiguresReader onChange={setFigures} /> : null}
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
