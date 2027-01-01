"use client"

import { PHONE_PAGE_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { useMemo } from "react"
import { useRouter } from "next/navigation"
import { withLendRates, withOwnDeposits } from "@/app/lib/lend-system/own-deposits"
import { emptyLendSystemState, lendSnapshotsFromRows, mergeConvexLendSnapshots, type LendSnapshotRow } from "@/app/lib/lend-system/market-hydration"
import { withLiveLendMarkets } from "@/app/lib/lend-system/read-model"
import { usePublicRead } from "@/app/lib/convex/public-reads"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { NO_SANDBOX_LEND_FIGURES, SandboxLendFiguresReader, useSandboxLendFigures } from "@/app/lib/sandbox-mode/sandbox-own-deposits"
import type { LendPageData } from "@/app/lib/data/providers/lend"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { LendHero } from "./components/lend-hero"
import { FeaturedGhoCard } from "./components/featured-gho-card"
import { LendAssetSpokes } from "./components/lend-asset-spokes"

/** The served page until the markets' live copy is in, then that copy, so the list never shows older rates than a market's own page. */
function useLiveLendPage(served: LendPageData, sandbox: boolean): LendPageData {
  // The published copies the page's market hydrator reads too (public-reads.ts): no Convex client, no extra request.
  const rowsRead = usePublicRead("markets:listMarketSnapshots", sandbox ? null : {})
  const pricesRead = usePublicRead("prices:getPriceSnapshot", sandbox ? null : {})
  const rows = rowsRead?.status === "ready" ? (rowsRead.value as FunctionReturnType<typeof api.markets.listMarketSnapshots> | null) : null
  const prices = pricesRead?.status === "ready" ? (pricesRead.value as FunctionReturnType<typeof api.prices.getPriceSnapshot> | null) : null
  return useMemo(() => {
    const lend = rows?.filter((row) => row.scope === "lend") as LendSnapshotRow[] | undefined
    if (!lend?.length || !prices) return served
    return withLiveLendMarkets(served, mergeConvexLendSnapshots(emptyLendSystemState("guest-wallet"), lendSnapshotsFromRows(lend, prices)))
  }, [prices, rows, served])
}

export function LendClient({ pageData: served }: { pageData: LendPageData }) {
  const router = useRouter()
  const { t } = useTranslation()
  const sandbox = useIsSandbox()
  const pageData = useLiveLendPage(served, sandbox)
  const [figures, setFigures] = useSandboxLendFigures(sandbox)
  const { own, rates } = sandbox ? figures : NO_SANDBOX_LEND_FIGURES
  const shown = useMemo(() => withLendRates(withOwnDeposits(pageData, own), rates), [own, pageData, rates])
  const { markets, assetGroups, featuredGho } = shown

  // Token prices come from the global TokenPricesProvider in ProductRuntimeProviders (seeded with the live oracle on the server).
  return (
    <div className="bg-background">
      {sandbox ? <SandboxLendFiguresReader onChange={setFigures} /> : null}
      {/* Below lg the pinned Deposit bar covers the page's foot: room for it. */}
      <main className="pb-28 pt-6 md:pt-10 lg:pb-8">
        <div className="container mx-auto px-4">
          <div className="mx-auto max-w-[1120px]">
            {/* The page's name: a phone shows it above the figures, as Umbrella and Rewards do. */}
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
