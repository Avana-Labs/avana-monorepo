"use client"

import { createContext, useContext } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionAmountCard, ActionFooter } from "@/app/components/action-page/action-amount-card"
import { ActionStatusLine } from "@/app/components/action-page/action-status-line"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { useTransactAccessCta } from "@/app/lib/transact-access"
import { usePendingAmount, usePendingAmountKey, writePendingAmount } from "@/app/components/action-page/pending-amount"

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

/** The verb of the action being loaded ("Loop", "Pledge"), for the waiting form's button when its card says otherwise. */
export const ActionLoadingVerbContext = createContext<string | null>(null)

export function shouldShowActionSessionLoading(isHydrated: boolean | undefined) {
  return isHydrated === false
}

/** A token pill with no token in it: the loaded pill's box (44px tall) before the token is known. */
const EMPTY_PILL = " "

/** The dollar line before any amount: the loaded card's own text, so nothing moves when values come in. */
const ZERO_USD = "$0.00"

/**
 * The amount card before its market and wallet data are there (A13: no skeletons on action forms): the card itself,
 * with its label, the amount at "0" and "$0.00", read-only until the form takes over. In a detail sidebar it keeps the
 * token pill's box, empty, as the loaded card shows a pill (T3); elsewhere the pill is left out, as before.
 */
function StaticAmountCard({ label }: { label: string }) {
  const keepPill = useContext(KeepTokenPillContext)
  return (
    <ActionAmountCard
      label={label}
      amount=""
      onAmountChange={noop}
      approxUsdLabel={ZERO_USD}
      assetLabel="Asset"
      readOnly
      hideAssetSelector={!keepPill}
      unitLabel={keepPill ? EMPTY_PILL : undefined}
    />
  )
}

/**
 * The waiting form's amount card: a real input from the first paint (A13). What is typed is kept under the action and
 * the card's label, and the real form's card takes it over with the caret where it was (pending-amount.ts).
 */
function WaitingAmountCard({ label }: { label: string }) {
  const keepPill = useContext(KeepTokenPillContext)
  const key = usePendingAmountKey(label)
  const amount = usePendingAmount(key)
  return (
    <ActionAmountCard
      label={label}
      amount={amount}
      onAmountChange={(value) => writePendingAmount(key, value)}
      approxUsdLabel={ZERO_USD}
      assetLabel="Asset"
      hideAssetSelector={!keepPill}
      unitLabel={keepPill ? EMPTY_PILL : undefined}
      pendingSource
    />
  )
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
      <StaticAmountCard label={label ?? contextLabel ?? "Amount"} />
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
 * not be read: the access button comes first (empty-states spec, section 3: state 1 before 4 and 5), never a loading
 * or "Try again" button in its place.
 */
export function ActionAccessPanel({ label }: { label?: string }) {
  const contextLabel = useContext(ActionLoadingLabelContext)
  const access = useTransactAccessCta()
  return (
    <div className="space-y-3" data-testid="action-access-panel">
      <StaticAmountCard label={label ?? contextLabel ?? "Amount"} />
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
 * The action panel before its market and wallet session are ready, drawn as the form itself (A13): an amount input
 * that takes typing from the first paint, "$0.00" and the action's own button, disabled until the data lands. No grey
 * bars, no "Loading…" button.
 */
export function ActionSessionLoading() {
  return <ActionLoadingPanel />
}

/**
 * The form before its data, with the action's amount label (falls back to the surrounding action's, then "Amount") and
 * its button: `actionLabel`, else the surrounding action's verb (ActionLoadingVerbContext), else the label. The card comes first (the spoken line
 * is last, since `space-y-3` put a 12px margin above any box after it), as in the loaded panel and the detail pages'
 * loading shell, and every box is the loaded form's, so nothing moves when the values come in (T3).
 */
export function ActionLoadingPanel({ label, actionLabel }: { label?: string; actionLabel?: string }) {
  const { t } = useTranslation()
  const contextLabel = useContext(ActionLoadingLabelContext)
  const contextVerb = useContext(ActionLoadingVerbContext)
  const cardLabel = label ?? contextLabel ?? "Amount"
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-3" data-testid="action-session-loading">
      <WaitingAmountCard label={cardLabel} />
      <ActionFooter
        primaryLabel={actionLabel ?? contextVerb ?? contextLabel ?? label ?? "Continue"}
        primaryDisabled
        secondaryLabel={null}
      />
      <span className="sr-only">{t("Loading wallet position")}</span>
    </div>
  )
}

function noop() {}
