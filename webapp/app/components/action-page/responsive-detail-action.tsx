"use client"

import { useEffect, useState, type ReactNode } from "react"
import { useMediaQuery } from "@/app/lib/use-media-query"
import { ActionPageLaunchCta } from "@/app/components/action-page/action-page-launch-cta"
import { DetailSidebarActionCard } from "@/app/components/action-page/detail-sidebar-action-card"
import { ActionSessionLoading } from "@/app/components/action-page/action-session-loading"
import { useOptionalAvanaSessions } from "@/app/lib/avana-session/avana-sessions-context"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"

/** Embeds desktop actions in the sidebar and opens full-screen actions on mobile. */
export function ResponsiveDetailAction({
  product,
  kind,
  market,
  asset,
  amount,
  closeHref,
  label,
  sidebar = false,
  children,
}: {
  product: ActionProduct
  kind: ActionKind
  market?: string
  asset?: string
  amount?: string
  closeHref: string
  label?: string
  sidebar?: boolean
  children: ReactNode
}) {
  // Match the session provider's hydration default before enabling embedded actions.
  const isDesktop = useMediaQuery(sidebar ? "(min-width: 1024px)" : "(min-width: 768px)", false, true)
  const [viewportKnown, setViewportKnown] = useState(false)
  useEffect(() => setViewportKnown(true), [])
  const session = useOptionalAvanaSessions()

  if (sidebar && (!viewportKnown || (isDesktop && !session))) {
    return (
      <DetailSidebarActionCard>
        <ActionSessionLoading />
      </DetailSidebarActionCard>
    )
  }

  if (!isDesktop) {
    return (
      <ActionPageLaunchCta
        product={product}
        kind={kind}
        market={market}
        asset={asset}
        amount={amount}
        returnTo={closeHref}
        label={label}
      />
    )
  }

  return sidebar ? <DetailSidebarActionCard>{children}</DetailSidebarActionCard> : <>{children}</>
}
