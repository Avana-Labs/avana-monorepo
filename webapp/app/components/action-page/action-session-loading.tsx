"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionAmountCard, ActionFooter } from "@/app/components/action-page/action-amount-card"

export function shouldShowActionSessionLoading(isHydrated: boolean | undefined) {
  return isHydrated === false
}

export function ActionSessionUnavailable() {
  const { t } = useTranslation()
  return (
    <div role="alert" className="space-y-3 rounded-radius-md bg-card p-4 text-sm">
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
  const { t } = useTranslation()
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-3" data-testid="action-session-loading">
      <span className="sr-only">{t("Loading wallet position")}</span>
      <ActionAmountCard
        label="Amount"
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
