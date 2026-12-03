"use client"

import { useContext } from "react"
import { BorrowPageHero } from "./borrow-page-hero"
import { BorrowWorkspaceShell } from "./borrow-workspace-shell"
import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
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
      <BorrowPageHero pageData={pageData} />
      {/* The top markets by APY across every product (Loop, Borrow pools, Umbrella, Lend). */}
      <HotMarketsCard layout="grid" className="mb-4 mt-7" />
      <BorrowWorkspaceShell pageData={workspaceData} initialIsDesktop={initialIsDesktop} />
    </>
  )
}
