"use client"

import { PHONE_PAGE_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { useContext, useState } from "react"
import { BorrowPageHero } from "./borrow-page-hero"
import { BorrowWorkspaceShell } from "./borrow-workspace-shell"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { BorrowCatalogData, BorrowWorkspaceData } from "@/app/lib/data/providers/borrow"
import { useTranslation } from "@/app/lib/i18n/use-translation"

export function BorrowPageClient({
  pageData,
  initialIsDesktop,
}: {
  pageData: BorrowCatalogData
  initialIsDesktop: boolean
}) {
  const { t } = useTranslation()
  const walletId = useContext(AvanaIdentityContext)?.walletId ?? pageData.walletId
  // The markets list's chain filter, shared with the Trending carousel so one chain shows one chain's cards.
  const [chains, setChains] = useState<readonly string[]>([])

  // Render the server-provided (live Convex) page data directly — no client-side
  // re-derivation that swaps it after mount (that was the flicker). The workspace
  // reads the wallet's own live positions from the borrow session internally.
  const workspaceData: BorrowWorkspaceData = {
    walletId,
    poolCatalog: pageData.poolCatalog,
    borrowableAssets: pageData.borrowableAssets,
    pendingRows: pageData.pendingRows,
  }

  return (
    <>
      {/* The page's name in the reader's language (P7): a phone shows it above the figures, as Umbrella and Rewards do
          (Josue, 23 Dec 2026); from md it is for screen readers. */}
      <h1 className={PHONE_PAGE_TITLE_CLASS}>{t("Borrow")}</h1>
      <BorrowPageHero pageData={pageData} chains={chains} />
      <BorrowWorkspaceShell pageData={workspaceData} initialIsDesktop={initialIsDesktop} onChainsChange={setChains} />
    </>
  )
}
