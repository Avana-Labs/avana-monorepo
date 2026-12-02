"use client"

import { useEffect, useState, type ReactNode } from "react"
import { useMediaQuery } from "@/app/lib/use-media-query"
import { ActionPageLaunchCta } from "@/app/components/action-page/action-page-launch-cta"
import { DetailSidebarActionCard } from "@/app/components/action-page/detail-sidebar-action-card"
import { ActionLoadingLabelContext, ActionLoadingPanel } from "@/app/components/action-page/action-session-loading"
import { useOptionalAvanaSessions } from "@/app/lib/avana-session/avana-sessions-context"
import { getActionDescriptor, type ActionKind, type ActionProduct } from "@/app/lib/action-system/contracts"

/** Set once this page has hydrated; later mounts no longer need the server-matching first render. */
let clientHydrated = false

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
  loadingLabel,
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
  /** The amount card's label while the action loads; the action's verb when omitted. */
  loadingLabel?: string
  children: ReactNode
}) {
  // The first mount after page load matches the server render (viewport unknown); every later mount,
  // such as switching sidebar tabs, reads the viewport at once, so the panel never flashes its
  // loading card between tabs.
  const isDesktop = useMediaQuery(sidebar ? "(min-width: 1024px)" : "(min-width: 768px)", false, !clientHydrated)
  const [viewportKnown, setViewportKnown] = useState(clientHydrated)
  useEffect(() => {
    clientHydrated = true
    setViewportKnown(true)
  }, [])
  const session = useOptionalAvanaSessions()
  const placeholderLabel = loadingLabel ?? getActionDescriptor(product, kind).primaryVerb

  if (sidebar && (!viewportKnown || (isDesktop && !session))) {
    return (
      <DetailSidebarActionCard>
        <ActionLoadingPanel label={placeholderLabel} />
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

  return (
    <ActionLoadingLabelContext.Provider value={placeholderLabel}>
      {sidebar ? <DetailSidebarActionCard>{children}</DetailSidebarActionCard> : children}
    </ActionLoadingLabelContext.Provider>
  )
}
