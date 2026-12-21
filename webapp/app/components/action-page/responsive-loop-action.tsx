"use client"

import { preloadedComponent } from "@/app/components/preloaded-component"
import { LoopLoadingPanel } from "@/app/components/action-page/action-session-loading"
import { ResponsiveDetailAction } from "@/app/components/action-page/responsive-detail-action"
import type { LoopActionKind } from "@/app/lib/action-system/contracts"
import type { LoopMarket } from "@/app/lib/loop-system/types"

// Downloaded once the page is idle, so a tab switch opens on the form, not a stand-in (preloaded-component.tsx).
const LoopActionPageClient = preloadedComponent(
  () => import("@/app/components/action-page/loop-action-page-client").then((mod) => mod.LoopActionPageClient),
  ({ kind }) => <LoopLoadingPanel kind={kind} />,
)

export function ResponsiveLoopAction({
  kind,
  market,
  initialMarket,
  closeHref,
  label,
  sidebar = false,
  initialLeverage,
  onRequestClose,
}: {
  kind: LoopActionKind
  market: string
  initialMarket?: LoopMarket
  closeHref: string
  label?: string
  sidebar?: boolean
  initialLeverage?: string
  onRequestClose?: () => void
}) {
  return (
    <ResponsiveDetailAction
      product="loop"
      kind={kind}
      market={market}
      closeHref={closeHref}
      label={label}
      sidebar={sidebar}
      loadingLabel="Collateral"
    >
      <LoopActionPageClient
        kind={kind}
        embedded
        sidebar={sidebar}
        layout="default"
        closeHref={closeHref}
        initialMarketId={market}
        initialMarket={initialMarket}
        initialLeverage={initialLeverage}
        onRequestClose={onRequestClose}
      />
    </ResponsiveDetailAction>
  )
}
