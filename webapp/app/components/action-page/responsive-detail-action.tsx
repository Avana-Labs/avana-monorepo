"use client"

import { useEffect, useState, type ReactNode } from "react"
import { useMediaQuery } from "@/app/lib/use-media-query"
import { ActionPageLaunchCta } from "@/app/components/action-page/action-page-launch-cta"
import { DetailSidebarActionCard } from "@/app/components/action-page/detail-sidebar-action-card"
import { FreshOnEachVisit } from "@/app/components/action-page/fresh-on-each-visit"
import {
  ActionLoadingCollateralContext,
  ActionLoadingCostContext,
  ActionLoadingLabelContext,
  ActionLoadingPanel,
  ActionLoadingVerbContext,
  LoopLoadingPanel,
} from "@/app/components/action-page/action-session-loading"
import { PendingAmountScopeContext } from "@/app/components/action-page/pending-amount"
import { restingCostAction } from "@/app/components/action-page/action-cost-line"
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
  const verb = getActionDescriptor(product, kind).primaryVerb
  const placeholderLabel = loadingLabel ?? verb

  // The amount typed while the form waits is kept per action (A13): a sidebar's tabs share the page's route.
  const scope = `${product}:${kind}:${asset ?? market ?? ""}`
  // Borrow's collateral card leads its amount; Repay's sits under it. The waiting form keeps the same boxes (no flicker).
  const collateralPlace = product === "borrow" && kind === "borrow" ? "above" : product === "borrow" && kind === "repay" ? "below" : null
  // The waiting form's fee and gas line, as the loaded form draws it under its button.
  const cost = restingCostAction(product, kind)

  if (sidebar && (!viewportKnown || (isDesktop && !session))) {
    return (
      <PendingAmountScopeContext.Provider value={scope}>
        <ActionLoadingCollateralContext.Provider value={collateralPlace}>
        <ActionLoadingCostContext.Provider value={cost}>
        <DetailSidebarActionCard>
          {/* Loop's form has three boxes: one card here moved its button 250px up and back (S7-110). */}
          {product === "loop" && (kind === "loop" || kind === "deleverage" || kind === "close") ? (
            <LoopLoadingPanel kind={kind} />
          ) : (
            <ActionLoadingPanel label={placeholderLabel} actionLabel={verb} />
          )}
        </DetailSidebarActionCard>
        </ActionLoadingCostContext.Provider>
        </ActionLoadingCollateralContext.Provider>
      </PendingAmountScopeContext.Provider>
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
    <PendingAmountScopeContext.Provider value={scope}>
      <ActionLoadingLabelContext.Provider value={placeholderLabel}>
        <ActionLoadingVerbContext.Provider value={verb}>
          <ActionLoadingCollateralContext.Provider value={collateralPlace}>
            <ActionLoadingCostContext.Provider value={cost}>
              {/* A new visit to the detail page starts the panel fresh, never on the last receipt. */}
              <FreshOnEachVisit>
                {sidebar ? <DetailSidebarActionCard>{children}</DetailSidebarActionCard> : children}
              </FreshOnEachVisit>
            </ActionLoadingCostContext.Provider>
          </ActionLoadingCollateralContext.Provider>
        </ActionLoadingVerbContext.Provider>
      </ActionLoadingLabelContext.Provider>
    </PendingAmountScopeContext.Provider>
  )
}
