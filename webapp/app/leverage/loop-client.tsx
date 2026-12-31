"use client"

import { PHONE_PAGE_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import type { LoopPageData } from "@/app/lib/loop-system/types"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { LoopHero } from "./components/loop-hero"
import { ExploreLoopsMarketsTable } from "./components/explore-loops-markets-table"
import { LoopFeatured } from "./components/loop-featured"
import { ListPhoneBar } from "@/app/components/list-phone-bar"
import { PortfolioPhoneBarSpace } from "@/app/portfolio-2/phone-bar"

export function LoopClient({ pageData }: { pageData: LoopPageData }) {
  const { t } = useTranslation()
  return (
    <main className="container mx-auto px-4 pb-8 pt-6 md:pt-10">
      <div className="mx-auto max-w-[1120px]">
        {/* The page's name: a phone shows it above the figures, as Umbrella and Rewards do. */}
        <h1 className={PHONE_PAGE_TITLE_CLASS}>{t("Leverage")}</h1>
        <LoopHero metrics={pageData.heroMetrics} />
        <LoopFeatured markets={pageData.featured} />
        <ExploreLoopsMarketsTable
          rows={pageData.rows}
          pageSize={pageData.pageSize}
        />
        {/* A phone's one bar, pinned: Loop and Manage. */}
        <PortfolioPhoneBarSpace />
      </div>
      <ListPhoneBar page="loop" />
    </main>
  )
}
