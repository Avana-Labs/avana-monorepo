"use client"

import { useContext, useState } from "react"
import { BorrowPageHero } from "./borrow-page-hero"
import { BorrowWorkspaceShell } from "./borrow-workspace-shell"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { BorrowCatalogData, BorrowWorkspaceData } from "@/app/lib/data/providers/borrow"

export function BorrowPageClient({
  pageData,
  initialIsDesktop,
}: {
  pageData: BorrowCatalogData
  initialIsDesktop: boolean
}) {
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
      <BorrowPageHero pageData={pageData} chains={chains} />
      <BorrowWorkspaceShell pageData={workspaceData} initialIsDesktop={initialIsDesktop} onChainsChange={setChains} />
    </>
  )
}
