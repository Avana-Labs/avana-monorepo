"use client"

import type { BorrowWorkspaceData } from "@/app/lib/data/providers/borrow"
import { BorrowWorkspace } from "./components/borrow-workspace"

export function BorrowWorkspaceShell({
  pageData,
  initialIsDesktop,
  onChainsChange,
}: {
  pageData: BorrowWorkspaceData
  initialIsDesktop: boolean
  onChainsChange?: (chains: readonly string[]) => void
}) {
  return (
    <div className="borrow-workspace-shell min-h-[320px]">
      <BorrowWorkspace pageData={pageData} initialIsDesktop={initialIsDesktop} onChainsChange={onChainsChange} />
    </div>
  )
}
