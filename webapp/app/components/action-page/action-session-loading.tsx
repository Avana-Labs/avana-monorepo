"use client"

import { createContext, useContext } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionAmountCard, ActionFooter } from "@/app/components/action-page/action-amount-card"
import { ActionStatusLine } from "@/app/components/action-page/action-status-line"

/**
 * The amount card's label of the action being loaded ("Borrow", "Deposit", "Collateral"), so the placeholder card
 * carries the same name as the card that replaces it instead of flipping from "Amount".
 */
export const ActionLoadingLabelContext = createContext<string | null>(null)

export function shouldShowActionSessionLoading(isHydrated: boolean | undefined) {
  return isHydrated === false
}

/**
 * The card when its market data can't be read (empty-states spec, state 5): the same card, one status line and a
 * "Try again" button that reads again. Reads also retry on their own in the background.
 */
export function ActionSessionUnavailable({ label, onRetry }: { label?: string; onRetry?: () => void }) {
  const { t } = useTranslation()
  const contextLabel = useContext(ActionLoadingLabelContext)
  return (
    <div role="alert" className="space-y-3" data-testid="action-session-unavailable">
      <ActionAmountCard
        label={label ?? contextLabel ?? "Amount"}
        amount=""
        onAmountChange={noop}
        approxUsdLabel=""
        assetLabel="Asset"
        hideAssetSelector
        loading
      />
      <ActionStatusLine>{t("Can't load market data right now.")}</ActionStatusLine>
      <ActionFooter
        primaryLabel="Try again"
        onPrimary={onRetry ?? (() => window.location.reload())}
        secondaryLabel={null}
      />
    </div>
  )
}

/**
 * The action panel before its market and wallet session are ready, drawn as the panel itself
 * (Uniswap-style): the amount card with grey bars for its values and a disabled "Loading…" button
 * (empty-states spec, state 4), so the panel is on screen from the first frame and comes alive when the data lands.
 */
export function ActionSessionLoading() {
  return <ActionLoadingPanel />
}

/** The loading panel with the action's own amount label (falls back to the surrounding action's, then "Amount"). */
export function ActionLoadingPanel({ label }: { label?: string }) {
  const { t } = useTranslation()
  const contextLabel = useContext(ActionLoadingLabelContext)
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-3" data-testid="action-session-loading">
      <span className="sr-only">{t("Loading wallet position")}</span>
      <ActionAmountCard
        label={label ?? contextLabel ?? "Amount"}
        amount=""
        onAmountChange={noop}
        approxUsdLabel=""
        assetLabel="Asset"
        hideAssetSelector
        loading
      />
      <ActionFooter primaryLabel="Loading…" primaryDisabled secondaryLabel={null} />
    </div>
  )
}

function noop() {}
