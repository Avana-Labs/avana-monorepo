"use client"

import { PHONE_PAGE_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { useContext, useState } from "react"
import { BorrowPageHero } from "./borrow-page-hero"
import { BorrowWorkspaceShell } from "./borrow-workspace-shell"
import { ListPhoneBar } from "@/app/components/list-phone-bar"
import { PortfolioPhoneBarSpace } from "@/app/portfolio-2/phone-bar"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { BorrowCatalogData, BorrowWorkspaceData } from "@/app/lib/data/providers/borrow"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { EMPTY_MARKET_FILTERS } from "@/app/lib/markets/filters"

export function BorrowPageClient({
  pageData,
  initialIsDesktop,
}: {
  pageData: BorrowCatalogData
  initialIsDesktop: boolean
}) {
  const { t } = useTranslation()
  const walletId = useContext(AvanaIdentityContext)?.walletId ?? pageData.walletId
  const [chains, setChains] = useState<readonly string[]>(EMPTY_MARKET_FILTERS.chains)

  const workspaceData: BorrowWorkspaceData = {
    walletId,
    poolCatalog: pageData.poolCatalog,
    borrowableAssets: pageData.borrowableAssets,
    pendingRows: pageData.pendingRows,
  }

  return (
    <>
      {/* The page's name in the reader's language: a phone shows it above the figures, as Umbrella and Rewards do; from md it is for screen readers. */}
      <h1 className={PHONE_PAGE_TITLE_CLASS}>{t("Borrow")}</h1>
      <BorrowPageHero pageData={pageData} chains={chains} />
      <BorrowWorkspaceShell pageData={workspaceData} initialIsDesktop={initialIsDesktop} onChainsChange={setChains} />
      {/* A phone's one bar, pinned: Pledge and Manage. */}
      <PortfolioPhoneBarSpace />
      <ListPhoneBar page="borrow" />
    </>
  )
}
