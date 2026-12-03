"use client"

import { createContext, useContext } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionAmountCard, ActionFooter } from "@/app/components/action-page/action-amount-card"

/**
 * The amount card's label of the action being loaded ("Borrow", "Deposit", "Collateral"), so the placeholder card
 * carries the same name as the card that replaces it instead of flipping from "Amount".
 */
export const ActionLoadingLabelContext = createContext<string | null>(null)

export function shouldShowActionSessionLoading(isHydrated: boolean | undefined) {
  return isHydrated === false
}

export function ActionSessionUnavailable() {
  const { t } = useTranslation()
  return (
    <div role="alert" className="space-y-3 rounded-radius-xl bg-field-bottom p-4 text-sm">
      <p>{t("Market data is unavailable. Retrying automatically.")}</p>
      <button type="button" className="text-brand" onClick={() => window.location.reload()}>
        {t("Try again")}
      </button>
    </div>
  )
}

/**
 * The action panel before its market and wallet session are ready, drawn as the panel itself
 * (Uniswap-style): an empty amount card and a disabled "Enter an amount" button, so the panel is
 * on screen from the first frame and simply comes alive when the data lands.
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
        approxUsdLabel="$0.00"
        assetLabel="Asset"
        readOnly
        hideAssetSelector
      />
      <ActionFooter primaryLabel="Enter an amount" primaryDisabled secondaryLabel={null} />
    </div>
  )
}

function noop() {}
