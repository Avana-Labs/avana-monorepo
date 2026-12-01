"use client"

import dynamic from "next/dynamic"
import { ResponsiveDetailAction } from "@/app/components/action-page/responsive-detail-action"
import { ActionSessionLoading } from "@/app/components/action-page/action-session-loading"

const LendActionPageClient = dynamic(() => import("./lend-action-page-client").then((mod) => mod.LendActionPageClient), {
  ssr: false,
  loading: () => <ActionSessionLoading />,
})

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
