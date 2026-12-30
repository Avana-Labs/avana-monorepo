"use client"

import { createContext, useContext, type ReactNode } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import { LOOP_DEFAULT_LEVERAGE } from "@/app/lib/loop-system/leverage-limits"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { ActionLeverageRuler } from "@/app/components/action-page/action-leverage-ruler"
import { useTransactAccess, useTransactAccessCta } from "@/app/lib/transact-access"
import { usePendingAmount, usePendingAmountKey, writePendingAmount } from "@/app/components/action-page/pending-amount"
import { assetPillClass, PillChevron } from "@/app/components/action-page/asset-pill"
import { ACTION_FIELD_SURFACE_CLASS, ACTION_PRIMARY_SURFACE_CLASS } from "@/app/components/action-page/action-surface-tokens"
import { SwapStyleField } from "@/app/components/action-page/swap-style-field"
import { RestingCostLine } from "@/app/components/action-page/action-cost-line"
import { ActionContextSelectorCard } from "@/app/components/action-page/action-context-selector-card"
import type { NetworkCostAction } from "@/app/lib/action-system/network-cost"

export const ActionLoadingLabelContext = createContext<string | null>(null)

export const KeepTokenPillContext = createContext(true)

/** Where a Borrow form's collateral card sits: above the amount (Borrow) or under it (Repay). The waiting form draws the same two boxes in the same order, so the sidebar never shows one card and then two (no flicker). */
export const ActionLoadingCollateralContext = createContext<"above" | "below" | null>(null)

export const ActionLoadingSymbolsContext = createContext<readonly string[] | null>(null)

export const ActionLoadingPoolContext = createContext<{ name: string; symbols: readonly [string, string] } | null>(null)

export const ActionLoadingDebtSymbolContext = createContext<string | null>(null)

/** The gas the waiting form's action costs ("borrow", "loop-open"): the form then draws the fee and gas line under its button as the loaded form does, instead of the line arriving with the form. */
export const ActionLoadingCostContext = createContext<NetworkCostAction | null>(null)

function usePillProps(keepPill: boolean) {
  const symbols = useContext(ActionLoadingSymbolsContext)
  const [first, second] = symbols ?? []
  if (first) {
    return {
      assetLabel: first && second ? `${first} / ${second}` : first,
      assetSymbol: first,
      borrowSymbol: second,
      hideAssetSelector: false,
      unitLabel: undefined,
    }
  }
  return { assetLabel: "Asset", hideAssetSelector: !keepPill, unitLabel: keepPill ? EMPTY_PILL : undefined }
}

/** The verb of the action being loaded ("Leverage", "Pledge"), for the waiting form's button when its card says otherwise. */
export const ActionLoadingVerbContext = createContext<string | null>(null)

export function shouldShowActionSessionLoading(isHydrated: boolean | undefined) {
  return isHydrated === false
}

const EMPTY_PILL = " "

const useZeroUsd = () => useCurrency().exact(0)

function StaticAmountCard({ label, usd }: { label: string; usd?: string }) {
  const zeroUsd = useZeroUsd()
  const keepPill = useContext(KeepTokenPillContext)
  const pill = usePillProps(keepPill)
  return (
    <ActionAmountCard
      label={label}
      amount=""
      onAmountChange={noop}
      approxUsdLabel={usd ?? zeroUsd}
      {...pill}
      readOnly
      variant="raised"
    />
  )
}

function WaitingAmountCard({ label, variant = "raised" }: { label: string; variant?: "raised" | "inset" }) {
  const keepPill = useContext(KeepTokenPillContext)
  const pill = usePillProps(keepPill)
  const key = usePendingAmountKey(label)
  const amount = usePendingAmount(key)
  const zeroUsd = useZeroUsd()
  return (
    <ActionAmountCard
      label={label}
      amount={amount}
      onAmountChange={(value) => writePendingAmount(key, value)}
      approxUsdLabel={zeroUsd}
      {...pill}
      variant={variant}
      pendingSource
    />
  )
}

/** The card when its market data can't be read (empty-states spec, state 5): the same card and a "Try again" button that reads again, the card's only text. Reads also retry on their own in the background. */
export function ActionSessionUnavailable({ label, onRetry }: { label?: string; onRetry?: () => void }) {
  const contextLabel = useContext(ActionLoadingLabelContext)
  return (
    <div role="alert" className="flex flex-col gap-1" data-testid="action-session-unavailable">
      <StaticAmountCard label={label ?? contextLabel ?? "Amount"} />
      <ActionMainButton state={{ kind: "retry", onClick: onRetry ?? (() => window.location.reload()) }} framed />
    </div>
  )
}

/** The card of a viewer who can't transact yet (a guest, a wallet still onboarding) while its data is loading or could not be read: the access button comes first (empty-states spec, section 3: state 1 before 4 and 5), never a loading or "Try again" button in its place. */
export function ActionAccessPanel({ label }: { label?: string }) {
  const contextLabel = useContext(ActionLoadingLabelContext)
  const access = useTransactAccessCta()
  return (
    <div className="flex flex-col gap-1" data-testid="action-access-panel">
      <StaticAmountCard label={label ?? contextLabel ?? "Amount"} />
      <ActionMainButton
        state={{ kind: "step", label: access.label ?? "Get Started", href: access.href, onClick: access.onClick }}
        framed
      />
    </div>
  )
}

export function ActionSessionLoading() {
  return <ActionLoadingPanel />
}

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

/** The form before its data, with the action's amount label (falls back to the surrounding action's, then "Amount") and its button on the words every form opens on ("Enter amount", or `button`): the form starts at 0, so they stay. */
export function ActionLoadingPanel({
  label,
  button,
  page = false,
  readOnly = false,
  children,
}: {
  label?: string
  actionLabel?: string
  readOnly?: boolean
  button?: string
  page?: boolean
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const contextLabel = useContext(ActionLoadingLabelContext)
  const cardLabel = label ?? contextLabel ?? "Amount"
  const collateral = useContext(ActionLoadingCollateralContext)
  const cost = useContext(ActionLoadingCostContext)
  // Without a wallet there is no position to wait for: the form at rest with its connect button, never "Loading wallet position" (the words stayed on a Sepolia page with no wallet).
  const guest = useTransactAccess() === "guest"
  return (
    <div
      {...(guest ? {} : { role: "status", "aria-live": "polite" as const, "aria-busy": true })}
      className="flex flex-col gap-1"
      data-testid="action-session-loading"
    >
      {collateral === "above" ? <WaitingCollateralCard /> : null}
      {readOnly ? (
        <StaticAmountCard label={cardLabel} usd="" />
      ) : (
        <WaitingAmountCard label={cardLabel} variant={collateral === "above" ? "inset" : "raised"} />
      )}
      {collateral === "below" ? <WaitingCollateralCard inset /> : null}
      {children}
      <WaitingButton button={button} page={page} />
      {cost ? <RestingCostLine action={cost} /> : null}
      {guest ? null : <span className="sr-only">{t("Loading wallet position")}</span>}
    </div>
  )
}

export function LoopLoadingPanel({ kind, page = false }: { kind: "loop" | "deleverage" | "close"; page?: boolean }) {
  const typed = useIsSandbox() && kind === "loop"
  const debt = useContext(ActionLoadingDebtSymbolContext)
  const zeroUsd = useZeroUsd()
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
        approxUsdLabel={zeroUsd}
        assetLabel={debt ?? "Asset"}
        assetSymbol={debt ?? undefined}
        unitLabel={debt ? undefined : EMPTY_PILL}
        variant="inset"
        readOnly
      />
      {kind === "close" ? null : (
        <ActionLeverageRuler
          pending
          value={typed ? String(LOOP_DEFAULT_LEVERAGE) : "1"}
          max={2.2}
          onChange={noop}
          label={kind === "deleverage" ? "Target leverage" : "Your leverage"}
        />
      )}
    </ActionLoadingPanel>
  )
}

function noop() {}

export function WaitingCollateralCard({ inset = false }: { inset?: boolean }) {
  const { t } = useTranslation()
  const pool = useContext(ActionLoadingPoolContext)
  if (pool && !inset) {
    return (
      <ActionContextSelectorCard
        label={t("Collateral")}
        value={pool.name}
        approxUsdLabel=""
        collateralSymbol={pool.symbols[0]}
        borrowSymbol={pool.symbols[1]}
        onClick={noop}
      />
    )
  }
  // The card as it stands with no pool picked: "0" and the purple "Select pool" pill, never grey circles and a bare "LP" that fill in later (no skeleton look).
  const row = (
    <div className="mt-1.5 flex items-center justify-between gap-3">
      <div className="min-w-0 flex-1 text-[24px] font-normal leading-none tracking-[-0.02em] text-muted-foreground/60">0</div>
      <div className={assetPillClass({ empty: true, locked: false })} aria-hidden>
        <span>{t("Select pool")}</span>
        <PillChevron onBrand />
      </div>
    </div>
  )
  if (inset) {
    return (
      <SwapStyleField label={t("Collateral")} tone="raised">
        {row}
        <div className="mt-1 min-h-5" />
      </SwapStyleField>
    )
  }
  return (
    <div className={`${ACTION_FIELD_SURFACE_CLASS} ${ACTION_PRIMARY_SURFACE_CLASS}`}>
      <div className="text-[14px] font-normal leading-5 text-muted-foreground">{t("Collateral")}</div>
      {row}
      <div className="mt-1 min-h-5" />
    </div>
  )
}
