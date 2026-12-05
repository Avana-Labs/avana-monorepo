"use client"

import { preloadedComponent } from "@/app/components/preloaded-component"
import { ResponsiveDetailAction } from "@/app/components/action-page/responsive-detail-action"
import { ActionSessionLoading } from "@/app/components/action-page/action-session-loading"

// Downloaded once the page is idle, so a tab switch opens on the form, not a stand-in (preloaded-component.tsx).
const LendActionPageClient = preloadedComponent(
  () => import("./lend-action-page-client").then((mod) => mod.LendActionPageClient),
  () => <ActionSessionLoading />,
)

export function ResponsiveLendAction({
  kind,
  market,
  closeHref,
  label,
  sidebar = false,
}: {
  kind: "deposit" | "withdraw"
  market: string
  closeHref: string
  label?: string
  sidebar?: boolean
}) {
  return (
    <ResponsiveDetailAction
      product="lend"
      kind={kind}
      market={market}
      closeHref={closeHref}
      label={label}
      sidebar={sidebar}
    >
      <LendActionPageClient
        kind={kind}
        embedded
        sidebar={sidebar}
        layout="default"
        closeHref={closeHref}
        initialMarketId={market}
      />
    </ResponsiveDetailAction>
  )
}
