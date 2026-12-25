"use client"

import { preloadedComponent } from "@/app/components/preloaded-component"
import { ResponsiveDetailAction } from "@/app/components/action-page/responsive-detail-action"
import { ActionSessionLoading } from "@/app/components/action-page/action-session-loading"
import type { ActionKind } from "@/app/lib/action-system/contracts"

type BorrowActionKind = Extract<ActionKind, "borrow" | "repay" | "supply" | "remove" | "claim">

const BorrowActionPageClient = preloadedComponent(
  () => import("./borrow-action-page-client").then((mod) => mod.BorrowActionPageClient),
  () => <ActionSessionLoading />,
)

export function ResponsiveBorrowAction({
  kind,
  market,
  asset,
  amount,
  closeHref,
  label,
  sidebar = false,
  lpPairSymbols,
  assetSymbol,
}: {
  kind: BorrowActionKind
  market?: string
  asset?: string
  amount?: string
  closeHref: string
  label?: string
  sidebar?: boolean
  lpPairSymbols?: readonly [string, string]
  /** The page's own asset ("GHO"), so its pill names it before the session has resolved it, never "Select token". */
  assetSymbol?: string
}) {
  return (
    <ResponsiveDetailAction
      product="borrow"
      kind={kind}
      market={market}
      asset={asset}
      amount={amount}
      closeHref={closeHref}
      label={label}
      sidebar={sidebar}
    >
      <BorrowActionPageClient
        kind={kind}
        embedded
        sidebar={sidebar}
        layout="default"
        closeHref={closeHref}
        initialMarketId={market}
        initialAssetId={asset}
        initialAmount={amount}
        lpPairSymbols={lpPairSymbols}
        assetSymbolHint={assetSymbol}
      />
    </ResponsiveDetailAction>
  )
}
