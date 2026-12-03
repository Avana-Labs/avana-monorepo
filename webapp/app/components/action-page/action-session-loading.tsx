"use client"

import { createContext, useContext } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionAmountCard, ActionFooter } from "@/app/components/action-page/action-amount-card"
import { ActionStatusLine } from "@/app/components/action-page/action-status-line"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { useTransactAccessCta } from "@/app/lib/transact-access"

/**
 * The amount card's label of the action being loaded ("Borrow", "Deposit", "Collateral"), so the placeholder card
 * carries the same name as the card that replaces it instead of flipping from "Amount".
 */
export const ActionLoadingLabelContext = createContext<string | null>(null)

/**
 * Set inside a detail page's sidebar card (DetailSidebarActionCard), whose loaded card always shows the token pill:
 * the loading card there keeps the pill's box, empty (T3).
 */
export const KeepTokenPillContext = createContext(false)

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
      <ActionStatusLine>{t(STATUS_LINES.cantLoad)}</ActionStatusLine>
      <ActionFooter
        primaryLabel="Try again"
        onPrimary={onRetry ?? (() => window.location.reload())}
        secondaryLabel={null}
      />
    </div>
  )
}

/**
 * The card of a viewer who can't transact yet (a guest, a wallet still onboarding) while its data is loading or could
 * not be read: the access button comes first (empty-states spec, section 3: state 1 before 4 and 5), never "Loading…"
 * or "Try again" in its place.
 */
export function ActionAccessPanel({ label }: { label?: string }) {
  const contextLabel = useContext(ActionLoadingLabelContext)
  const access = useTransactAccessCta()
  return (
    <div className="space-y-3" data-testid="action-access-panel">
      <ActionAmountCard
        label={label ?? contextLabel ?? "Amount"}
        amount=""
        onAmountChange={noop}
        approxUsdLabel=""
        assetLabel="Asset"
        hideAssetSelector
        loading
      />
      <ActionFooter
        primaryLabel={access.label ?? "Enter the testnet"}
        primaryHref={access.href}
        onPrimary={access.onClick}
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

/** A token pill with no token in it: the loaded pill's box (44px tall) before the token is known. */
const EMPTY_PILL = " "

/**
 * The loading panel with the action's own amount label (falls back to the surrounding action's, then "Amount"). The
 * card comes first (the spoken line is last, since `space-y-3` put a 12px margin above any box after it), as in the
 * loaded panel and the detail pages' loading shell; in a detail sidebar the card also keeps the token pill's box,
 * empty, so it is the loaded card's height (T3: the card dropped 12px and was 16px shorter while loading, and the
 * button jumped when the panel loaded).
 */
export function ActionLoadingPanel({ label }: { label?: string }) {
  const { t } = useTranslation()
  const contextLabel = useContext(ActionLoadingLabelContext)
  const keepPill = useContext(KeepTokenPillContext)
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-3" data-testid="action-session-loading">
      <ActionAmountCard
        label={label ?? contextLabel ?? "Amount"}
        amount=""
        onAmountChange={noop}
        approxUsdLabel=""
        assetLabel="Asset"
        hideAssetSelector={!keepPill}
        unitLabel={keepPill ? EMPTY_PILL : undefined}
        loading
      />
      <ActionFooter primaryLabel="Loading…" primaryDisabled secondaryLabel={null} />
      <span className="sr-only">{t("Loading wallet position")}</span>
    </div>
  )
}

function noop() {}
