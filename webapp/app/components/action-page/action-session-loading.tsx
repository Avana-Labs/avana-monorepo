"use client"

import { createContext, useContext, type ReactNode } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import { LOOP_DEFAULT_LEVERAGE } from "@/app/lib/loop-system/leverage-limits"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { ActionLeverageRuler } from "@/app/components/action-page/action-leverage-ruler"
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
// Every action form's loaded card shows a token pill, so the loading card keeps its empty box everywhere: the pill
// popping in moved the amount and changed the card when the data landed (B1t, 15 Dec Sepolia run).
export const KeepTokenPillContext = createContext(true)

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
function StaticAmountCard({ label, usd = ZERO_USD }: { label: string; usd?: string }) {
  const keepPill = useContext(KeepTokenPillContext)
  return (
    <ActionAmountCard
      label={label}
      amount=""
      onAmountChange={noop}
      approxUsdLabel={usd}
      assetLabel="Asset"
      readOnly
      hideAssetSelector={!keepPill}
      unitLabel={keepPill ? EMPTY_PILL : undefined}
      variant="raised"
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
      // The loaded form's own card: the flat one was 2px shorter, so the button moved when the data came in (S7-103).
      variant="raised"
      pendingSource
    />
  )
}

/**
 * The card when its market data can't be read (empty-states spec, state 5): the same card and a "Try again" button
 * that reads again, the card's only text. Reads also retry on their own in the background.
 */
export function ActionSessionUnavailable({ label, onRetry }: { label?: string; onRetry?: () => void }) {
  const contextLabel = useContext(ActionLoadingLabelContext)
  return (
    <div role="alert" className="flex flex-col gap-1" data-testid="action-session-unavailable">
      <StaticAmountCard label={label ?? contextLabel ?? "Amount"} />
      <ActionMainButton state={{ kind: "retry", onClick: onRetry ?? (() => window.location.reload()) }} framed />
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
    <div className="flex flex-col gap-1" data-testid="action-access-panel">
      <StaticAmountCard label={label ?? contextLabel ?? "Amount"} />
      <ActionMainButton
        state={{ kind: "step", label: access.label ?? "Enter the testnet", href: access.href, onClick: access.onClick }}
        framed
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

/** The waiting form's button: the words the form opens on, or a guest's own step, so neither changes when data lands. */
function WaitingButton({ button, page }: { button?: string; page: boolean }) {
  const access = useTransactAccessCta()
  return (
    <ActionMainButton
      state={
        access.label
          ? { kind: "step", label: access.label, href: access.href, onClick: access.onClick }
          : button
            ? { kind: "blocked", reason: button }
            : { kind: "input" }
      }
      sticky={page}
    />
  )
}

/**
 * The form before its data, with the action's amount label (falls back to the surrounding action's, then "Amount") and
 * its button on the words every form opens on ("Enter amount", or `button`): the form starts at 0, so they stay. The
 * boxes and the gaps between them are the loaded form's, so nothing moves when the values come in (T3, S7-103).
 */
export function ActionLoadingPanel({
  label,
  button,
  page = false,
  readOnly = false,
  children,
}: {
  label?: string
  actionLabel?: string
  /** The form's first card states what the wallet holds, with no line under it, and takes no typing (Close). */
  readOnly?: boolean
  /** The form's opening button when it asks for no amount ("Adjust leverage"). */
  button?: string
  /** On an action's own page, whose button sticks to the bottom of a phone. */
  page?: boolean
  /** The form's other cards, between the amount and the button. */
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const contextLabel = useContext(ActionLoadingLabelContext)
  const cardLabel = label ?? contextLabel ?? "Amount"
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="flex flex-col gap-1" data-testid="action-session-loading">
      {readOnly ? <StaticAmountCard label={cardLabel} usd="" /> : <WaitingAmountCard label={cardLabel} />}
      {children}
      <WaitingButton button={button} page={page} />
      <span className="sr-only">{t("Loading wallet position")}</span>
    </div>
  )
}

/** A Loop page's form before its markets are read: the pledged pair, its debt and the leverage, all at rest. */
export function LoopLoadingPanel({ kind, page = false }: { kind: "loop" | "deleverage" | "close"; page?: boolean }) {
  // A Sandbox loop is opened with a typed amount, at the default leverage; a real one moves the leverage of pledged LP.
  const typed = useIsSandbox() && kind === "loop"
  return (
    <ActionLoadingPanel
      label="Collateral"
      button={typed ? undefined : kind === "loop" ? "Adjust leverage" : kind === "close" ? "Close" : undefined}
      page={page}
      readOnly={kind === "close"}
    >
      <ActionAmountCard
        label={kind === "deleverage" ? "Debt to repay" : "Debt"}
        amount=""
        onAmountChange={noop}
        approxUsdLabel={ZERO_USD}
        assetLabel="Asset"
        unitLabel={EMPTY_PILL}
        variant="inset"
        readOnly
      />
      {kind === "close" ? null : (
        <ActionLeverageRuler
          pending
          value={typed ? String(LOOP_DEFAULT_LEVERAGE) : "1"}
          max={2.2}
          onChange={noop}
          label={kind === "deleverage" ? "Target leverage" : "Leverage"}
        />
      )}
    </ActionLoadingPanel>
  )
}

function noop() {}
