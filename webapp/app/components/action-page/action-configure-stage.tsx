"use client"

import { useEffect, useState, type ReactNode } from "react"
import type { ActionMetricRow, ActionPreviewUi, ActionStage } from "@/app/lib/action-system/contracts"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { ACTION_INFO_TOOLTIPS } from "@/app/lib/action-system/metric-tooltips"
import { ActionAmountCard, type ActionAssetOption } from "@/app/components/action-page/action-amount-card"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import { actionVerbLabel, mainButtonState, MAIN_BUTTON_LABELS } from "@/app/lib/action-system/main-button"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { parsePositiveActionAmount } from "@/app/lib/action-system/amount-input"
import { ActionLeverageRuler } from "@/app/components/action-page/action-leverage-ruler"
import { ActionOutcomeBanner, ActionWalletToast } from "@/app/components/action-page/action-banners"
import {
  ActionDetailsLine,
  actionSummaryRows,
  claimSummaryRows,
} from "@/app/components/action-page/action-metrics"
import { blockedCtaLabel } from "@/app/lib/action-system/blocked-ui"
import { NETWORK_COST_UNAVAILABLE, useNetworkCostLabel, type NetworkCostAction } from "@/app/lib/action-system/network-cost"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { TRANSACT_ACCESS_HREF, useTransactAccess, useTransactAccessCta } from "@/app/lib/transact-access"
import {
  isConfigureVisibleStage,
  primaryCtaLabel,
  secondaryCtaLabel,
  shouldShowWalletToast,
  walletToastMessage,
} from "@/app/lib/action-system/stage-machine"

/** How long the last preview stays on screen while the next amount is quoted. */
const HELD_PREVIEW_MS = 1200

type ActionConfigureStageProps = {
  stage: ActionStage
  verb: string
  amount: string
  onAmountChange: (value: string) => void
  inputLabel?: string
  /** Override the "~ USD" line under the amount. Used where the field shows a quantity the
   *  preview's own amountUsd does not describe (e.g. a field that shows collateral while the
   *  preview's amount is a withdrawal). No current caller passes it. */
  amountUsdLabel?: string
  /** Render this in the amount field INSTEAD of `amount`, without touching validation.
   *  `amount` still drives amountEntered / CTA state, so a read-only informational value
   *  cannot make an empty, invalid form look filled in. No current caller passes it. */
  displayAmount?: string
  preview: ActionPreviewUi | null
  /**
   * The preview answers inputs the user has changed since: it stays on screen while the fresh quote loads, and the
   * primary waits for that quote.
   */
  previewOutdated?: boolean
  assetSymbol?: string
  borrowSymbol?: string
  onPrimary?: () => void
  onSecondary?: () => void
  secondaryHref?: string
  showReceiveWethToggle?: boolean
  receiveWeth?: boolean
  onReceiveWethChange?: (value: boolean) => void
  isPending?: boolean
  outcome?: { tone: "error" | "success"; title: string; message: string } | null
  assetOptions?: ActionAssetOption[]
  selectedAssetId?: string
  onAssetSelect?: (id: string) => void
  multiplier?: string
  onMultiplierChange?: (value: string) => void
  multiplierMin?: number
  multiplierMax?: number
  multiplierStep?: number
  multiplierLabel?: string
  /** "Max N×" at the ruler's end (`ActionLeverageRuler` showMax). */
  multiplierShowMax?: boolean
  /** Phones: the main button sits in the one bar pinned to the screen's bottom, not under the form. */
  pinPhoneButton?: boolean
  multiplierValueSuffix?: string
  multiplierSubvalue?: string
  /** The range is not read yet: the slider holds its place, at rest. */
  multiplierPending?: boolean
  canGoBack?: boolean
  hideAmountInput?: boolean
  amountReadOnly?: boolean
  amountVariant?: "card" | "inset" | "raised"
  amountFooter?: ReactNode
  showBalance?: boolean
  onMax?: () => void
  /** The percent chips' own fill, where the balance's plain share is not a valid amount. */
  onPercent?: (fraction: number) => void
  /** Explicit balance line; falls back to the preview's balance when omitted. */
  balanceLabel?: string
  balanceValue?: string
  assetLabel?: string
  amountUnitLabel?: string
  hideAssetSelector?: boolean
  homeLayout?: boolean
  /** Render a single primary CTA (no Cancel/secondary) without adopting the rest
   *  of the compact home layout. Used by the detail-page sidebar rail, which is a
   *  pre-loaded full-page action and has no select stage to cancel back to. */
  singlePrimaryCta?: boolean
  /** Claim flow: surface the claimable total + market + token breakdown on the
   *  home/sidebar configure screen (which otherwise hides preview detail cards). */
  claimSummary?: boolean
  amountPlacement?: "inline" | "stacked"
  assetPickerVariant?: "menu" | "dialog"
  pickerTokens?: import("@/app/lib/borrow-system/home-contracts").HomeBorrowToken[]
  assetPickerDisabled?: boolean
  onAssetPickerBlocked?: () => void
  /** Product-specific detail content (Umbrella's risk figures): it opens under the summary's "Show more", after the
   *  longer rows. The key rows and the risk banner render as for every card. */
  detailsSlot?: ReactNode
  /** No longer used: the fee and the gas show on every action at every amount (22 Dec). Kept for its callers. */
  deferDetailsUntilAmount?: boolean
  /** Fade/slide-in the details block when the preview mounts. Defaults to true;
   *  pass false for a static reveal. */
  animateDetails?: boolean
  /** Keep the asset picker interactive even when the amount is read-only (Claim). */
  allowAssetSwitchWhenReadOnly?: boolean
  /** An LP pair's pill names the pair ("ETH / USDT LP"), also while it switches pairs (`ActionAmountCard`). */
  showPairName?: boolean
  /** Reason shown on the CTA when there is no position to act on and the preview is therefore
   *  null (e.g. "Nothing to repay"). Mapped to a short label via blockedCtaLabel. */
  emptyReason?: string | null
  /**
   * Why the action can't run, and the next useful step: the main button does the step ("Swap for USDC", "Deposit
   * USDC"), says the reason while disabled ("Deposits paused"), or offers "Try again" after a failed read. The button
   * is the only text: no status line, no hint under the amount (owner's button design, 8 Dec 2026).
   */
  nextStep?: ActionNextStep | null
  /**
   * Why nobody can take this action on the market (a frozen band: "Market frozen"): the main button says it,
   * disabled, before any wallet step. A translation key.
   */
  unavailableReason?: string | null
  /** Whether the market may be unavailable is still loading (`useFrozenMarket`): the button holds, as for a quote. */
  unavailablePending?: boolean
  /** Whether the CTA waits for a typed amount; defaults to an editable, visible amount field. */
  amountRequired?: boolean
  /** A secondary card right under the amount card (e.g. the position an exit acts on). */
  belowAmountSlot?: ReactNode
  /** The action whose network cost the summary states (`useNetworkCostLabel`); none for an action without one. */
  networkCost?: NetworkCostAction
}

/** A link to the next step out of an empty state (already translated). External links open a new tab. */

/** The smallest amount, in dollars, that opens or adds to a position (B1z8). */
const MIN_ACTION_USD = 0.01
const MIN_AMOUNT_VERBS = new Set(["Deposit", "Borrow", "Supply", "Pledge", "Loop", "Swap", "Stake"])

export type ActionEmptyLink = { label: string; href: string; external?: boolean }

/** The main button's next step, the reason it is disabled, or a retry (already translated). */
export type ActionNextStep = {
  /** Why the action can't run, on the disabled button ("Deposits paused", "No ETH price"). */
  reason?: string | null
  /** A read failed and reading again can work: the button reads "Try again". */
  retry?: (() => void) | null
  /** `iconSrc`: a logo before the label (the DEX of "Add on Uniswap", C44); `pending`: the step is running. */
  action?: { label: string; onSelect?: () => void; href?: string; iconSrc?: string; pending?: boolean } | null
}

export function ActionConfigureAmountSection({
  verb,
  amount,
  onAmountChange,
  preview,
  assetSymbol,
  borrowSymbol,
  showReceiveWethToggle = false,
  receiveWeth = false,
  onReceiveWethChange,
  assetOptions,
  selectedAssetId,
  onAssetSelect,
  amountReadOnly = false,
  amountVariant = "raised",
  hideAssetSelector = false,
  assetPickerVariant = "menu",
  pickerTokens,
  assetPickerDisabled,
  onAssetPickerBlocked,
  amountFooter,
  showBalance = false,
  onMax,
  onPercent,
  balanceLabel,
  balanceValue,
  assetLabel,
  amountUnitLabel,
  inputLabel,
  amountUsdLabel,
  displayAmount,
  allowAssetSwitchWhenReadOnly,
  showPairName,
}: Pick<
  ActionConfigureStageProps,
  | "verb"
  | "amount"
  | "onAmountChange"
  | "inputLabel"
  | "amountUsdLabel"
  | "displayAmount"
  | "preview"
  | "assetSymbol"
  | "borrowSymbol"
  | "showReceiveWethToggle"
  | "receiveWeth"
  | "onReceiveWethChange"
  | "assetOptions"
  | "selectedAssetId"
  | "onAssetSelect"
  | "amountReadOnly"
  | "amountVariant"
  | "hideAssetSelector"
  | "assetPickerVariant"
  | "pickerTokens"
  | "assetPickerDisabled"
  | "onAssetPickerBlocked"
  | "amountFooter"
  | "showBalance"
  | "onMax"
  | "onPercent"
  | "balanceLabel"
  | "balanceValue"
  | "assetLabel"
  | "amountUnitLabel"
  | "allowAssetSwitchWhenReadOnly"
  | "showPairName"
>) {
  const { exact } = useCurrency()
  const pillLabel = assetLabel ?? assetSymbol ?? preview?.amountLabel.split(" ").slice(-1)[0] ?? "Asset"

  return (
    <ActionAmountCard
      label={inputLabel ?? verb}
      amount={displayAmount ?? amount}
      onAmountChange={onAmountChange}
      approxUsdLabel={amountUsdLabel ?? preview?.amountUsdLabel ?? exact(0)}
      assetLabel={pillLabel}
      unitLabel={amountUnitLabel}
      footer={amountFooter}
      balanceLabel={showBalance ? (balanceLabel ?? preview?.balanceLabel) : undefined}
      balanceValue={showBalance ? (balanceValue ?? preview?.balanceValue) : undefined}
      onMax={showBalance ? onMax : undefined}
      onPercent={onPercent}
      assetSymbol={assetSymbol ?? pillLabel}
      borrowSymbol={borrowSymbol}
      readOnly={amountReadOnly}
      variant={amountVariant}
      hideAssetSelector={hideAssetSelector}
      showReceiveWethToggle={showReceiveWethToggle}
      receiveWeth={receiveWeth}
      onReceiveWethChange={onReceiveWethChange}
      assetOptions={assetOptions}
      selectedAssetId={selectedAssetId}
      onAssetSelect={onAssetSelect}
      assetPickerVariant={assetPickerVariant}
      pickerTokens={pickerTokens}
      assetPickerDisabled={assetPickerDisabled}
      onAssetPickerBlocked={onAssetPickerBlocked}
      allowAssetSwitchWhenReadOnly={allowAssetSwitchWhenReadOnly}
      showPairName={showPairName}
    />
  )
}

export function ActionConfigureStage({
  stage,
  verb,
  amount,
  onAmountChange,
  preview,
  previewOutdated = false,
  assetSymbol,
  borrowSymbol,
  onPrimary,
  onSecondary,
  secondaryHref,
  showReceiveWethToggle = false,
  receiveWeth = false,
  onReceiveWethChange,
  isPending = false,
  outcome = null,
  assetOptions,
  selectedAssetId,
  onAssetSelect,
  multiplier,
  onMultiplierChange,
  multiplierMin = 1,
  multiplierMax = 20,
  multiplierStep = 0.1,
  multiplierLabel = "Multiplier",
  multiplierShowMax = false,
  pinPhoneButton = false,
  multiplierValueSuffix,
  multiplierSubvalue,
  multiplierPending = false,
  canGoBack = false,
  hideAmountInput = false,
  amountReadOnly = false,
  amountVariant = "raised",
  hideAssetSelector = false,
  homeLayout = false,
  singlePrimaryCta = false,
  claimSummary = false,
  amountPlacement = "inline",
  assetPickerVariant = "menu",
  pickerTokens,
  amountFooter,
  showBalance = false,
  onMax,
  onPercent,
  balanceLabel,
  balanceValue,
  assetLabel,
  amountUnitLabel,
  inputLabel,
  amountUsdLabel,
  displayAmount,
  detailsSlot,
  allowAssetSwitchWhenReadOnly = false,
  showPairName = false,
  emptyReason,
  nextStep,
  unavailableReason,
  unavailablePending,
  amountRequired,
  belowAmountSlot,
  networkCost,
}: ActionConfigureStageProps) {
  const { t } = useTranslation()
  const networkCostLabel = useNetworkCostLabel(networkCost, { gasUnits: preview?.gasUnits })
  const configureStage = stage === "error" ? "configure" : stage
  const amountEntered = parsePositiveActionAmount(amount) != null
  // While a new amount is being quoted the preview is briefly empty. Every block below (the USD line, the health
  // factor, the summary, the button's label) reads the last preview until the new one lands, so a keystroke never
  // unmounts and remounts them and the health-factor bar moves from its last value instead of jumping.
  // An amount that never gets a preview drops the held one after a moment, so stale figures never linger.
  const [heldPreview, setHeldPreview] = useState(preview)
  useEffect(() => {
    if (preview || !amountEntered) {
      setHeldPreview(preview)
      return undefined
    }
    const timer = window.setTimeout(() => setHeldPreview(null), HELD_PREVIEW_MS)
    return () => window.clearTimeout(timer)
  }, [amount, amountEntered, preview])
  // A blocked preview is not held: its "Action unavailable" stayed up after the amount was corrected (SQ20).
  const shownPreview = preview ?? (amountEntered && heldPreview?.allowed ? heldPreview : null)
  // The summary states the action's network cost; a preview that carries its own (a swap quote's) keeps it.
  const summaryPreview =
    shownPreview && networkCostLabel !== undefined && shownPreview.networkCostLabel === undefined
      ? { ...shownPreview, networkCostLabel }
      : shownPreview
  // The label follows the held preview; the button stays disabled until the quote for the typed amount lands.
  const isValid = Boolean(shownPreview?.allowed)
  // A valid number whose first preview has not landed yet is quoting too: the button flashed "Invalid amount" for a
  // frame on every first keystroke (B1t, 15 Dec Sepolia run).
  const firstPreviewPending = amountEntered && !preview && !heldPreview && parsePositiveActionAmount(amount) != null
  const quotePending = (amountEntered && !preview && Boolean(heldPreview)) || (previewOutdated && Boolean(preview))
  // When there is no position to reduce (e.g. repay with no debt, withdraw with nothing
  // supplied), the preview is null — surface the caller's reason ("Nothing to repay") on the
  // CTA instead of the generic "Enter a valid amount", which reads like a bug.
  // A new position or deposit under a cent skips the platform fee (it rounds to $0) and wastes gas (B1z8, 15 Dec
  // Sepolia run): those actions need at least $0.01. Repaying or withdrawing dust stays allowed, to close it out.
  const dustAmount =
    MIN_AMOUNT_VERBS.has(verb) &&
    typeof shownPreview?.amountUsd === "number" &&
    shownPreview.amountUsd > 0 &&
    shownPreview.amountUsd < MIN_ACTION_USD
  const blockedReason =
    shownPreview?.blockedReason ??
    emptyReason ??
    (dustAmount ? STATUS_LINES.belowMinimum.replace("{amount}", "$0.01") : null)
  // The caller's empty reason is already a short, button-sized label ("Nothing to deposit", "Nothing to repay"):
  // the CTA states it as is, so it says what is missing instead of a mapped guess.
  const primaryLabel = primaryCtaLabel({
    stage: configureStage,
    verb,
    blockedReason,
    blockedCta: shownPreview?.blockedReason ? shownPreview.blockedCta : (emptyReason ?? null),
    isValid,
    amountEntered,
    amountExpected: amountRequired ?? (!hideAmountInput && !amountReadOnly),
    blockedSymbol: assetSymbol,
  })
  // A guest (or a wallet still onboarding) keeps the form to explore quotes, but the CTA sends
  // them to the dashboard onboarding instead of submitting.
  const accessCta = useTransactAccessCta()
  // A guest has no wallet: no balance line at all, never "Balance: 0" (empty-states spec, section 5).
  const guest = useTransactAccess() === "guest"
  const accessLabel = accessCta.label
  // A wallet on another chain keeps the action's own label: the click asks the wallet to switch, then runs.
  // Nothing eligible comes before the amount (spec section 3): the next step holds whatever is typed.
  const nextAction = nextStep?.action ?? null
  // The full page is the sidebar's panel at a larger size: one primary button. "Cancel" only repeated the page's
  // close button, so the footer keeps a second button only for a real step back (to the picker).
  const secondaryLabel = canGoBack ? secondaryCtaLabel(stage, { canGoBack }) : null
  // A risk that does not block (a low health factor, high leverage) turns the button amber: "Borrow · Risky".
  const risky = Boolean(shownPreview?.allowed && !shownPreview.risk?.about && (shownPreview.risk?.level === "warning" || shownPreview.risk?.level === "danger"))
  // The main button, the card's only text (`lib/action-system/main-button.ts`), first match wins.
  const buttonState = mainButtonState({
    unavailable: unavailableReason ?? null,
    access: accessLabel ? { label: accessLabel, href: TRANSACT_ACCESS_HREF, onClick: accessCta.onClick } : null,
    wrongNetwork: null,
    working: isPending,
    step: nextAction ? { label: nextAction.label, onClick: nextAction.onSelect, href: nextAction.href, iconSrc: nextAction.iconSrc, pending: nextAction.pending } : null,
    retry: nextStep?.retry ?? null,
    reason:
      nextStep?.reason ??
      (blockedReason && primaryLabel !== "Enter an amount"
        ? primaryLabel
        : firstPreviewPending && !blockedReason
          ? // Held, not clickable, on the action's own words until its first preview lands (B1t).
            t(verb)
          : !blockedReason && !isValid && amountEntered && !quotePending
            ? STATUS_LINES.invalidAmount
            : null),
    needsAmount: !isValid && !amountEntered,
    quoting: quotePending || Boolean(unavailablePending),
    risk: risky ? MAIN_BUTTON_LABELS.risky : null,
    action: {
      label: configureStage === "configure" ? actionVerbLabel(t(verb), shownPreview?.amountLabel) : primaryLabel,
      onClick: () => onPrimary?.(),
    },
  })
  const walletStage = stage === "approve_allowance" || stage === "wallet_sign" ? stage : null
  const showStackedAmount = amountPlacement === "stacked"
  const showInlineAmount = !hideAmountInput && !showStackedAmount
  const showStandaloneLeverage = Boolean(onMultiplierChange) && !(homeLayout && showStackedAmount)
  // A blocked/invalid action has no valid projection — the engine returns
  // after === before, so showing the metrics would misrepresent a SAFE, unchanged
  // position. Hide the projected metrics and let the block reason speak instead.
  const previewBlocked = Boolean(shownPreview && !shownPreview.allowed && shownPreview.blockedReason)
  // Rows for the details line: a claim's own rows, a blocked action's rate and fee only (no projection), or the
  // action's summary rows. A product's detail content (Umbrella's risk figures) opens with them.
  // Before any amount or wallet the line still states the fee and the gas, so every action shows both, always (Josue,
  // 22 Dec): the fee is $0.00 until there is an amount to take it from.
  const restingCostRows: ActionMetricRow[] = [
    { id: "summary-fee", label: "Avana fee", value: formatActionUsd(0, { exact: true }), tooltip: ACTION_INFO_TOOLTIPS.fee },
    ...(networkCostLabel && networkCostLabel !== NETWORK_COST_UNAVAILABLE
      ? [{ id: "summary-network-cost", label: "Network cost", value: networkCostLabel, tooltip: ACTION_INFO_TOOLTIPS.networkCost }]
      : []),
  ]
  const detailRows = !summaryPreview
    ? networkCost === undefined
      ? []
      : restingCostRows
    : claimSummary
      ? claimSummaryRows(summaryPreview)
      : // A blocked action sends nothing, so it charges nothing: its line reads the resting $0.00 fee, never the fee of
        // an amount it refuses (Sandbox run 23 Dec, item 32: "Repay debt first" over "Avana fee $8.08"). Both networks.
        withCostRows(actionSummaryRows(summaryPreview, previewBlocked ? { showMetrics: false, showFee: false } : {}), restingCostRows)
  const detailsMore = previewBlocked ? undefined : detailsSlot

  return (
    <>
      {showInlineAmount ? (
        <ActionConfigureAmountSection
          verb={verb}
          amount={amount}
          onAmountChange={onAmountChange}
          preview={shownPreview}
          assetSymbol={assetSymbol}
          borrowSymbol={borrowSymbol}
          showReceiveWethToggle={showReceiveWethToggle}
          receiveWeth={receiveWeth}
          onReceiveWethChange={onReceiveWethChange}
          assetOptions={assetOptions}
          selectedAssetId={selectedAssetId}
          onAssetSelect={onAssetSelect}
          amountReadOnly={amountReadOnly}
          amountVariant={amountVariant}
          hideAssetSelector={hideAssetSelector}
          assetPickerVariant={assetPickerVariant}
          pickerTokens={pickerTokens}
          amountFooter={amountFooter}
          showBalance={showBalance && !guest}
          onMax={onMax}
          onPercent={onPercent}
          balanceLabel={balanceLabel}
          balanceValue={balanceValue}
          assetLabel={assetLabel}
          amountUnitLabel={amountUnitLabel}
          inputLabel={inputLabel}
          amountUsdLabel={amountUsdLabel}
          displayAmount={displayAmount}
          allowAssetSwitchWhenReadOnly={allowAssetSwitchWhenReadOnly}
          showPairName={showPairName}
            />
      ) : null}

      {belowAmountSlot}

      {showStandaloneLeverage ? (
        <div>
          <ActionLeverageRuler
            value={multiplier ?? "3"}
            onChange={onMultiplierChange!}
            min={multiplierMin}
            max={multiplierMax}
            step={multiplierStep}
            label={multiplierLabel}
            showMax={multiplierShowMax}
            valueSuffix={multiplierValueSuffix}
            subvalue={multiplierSubvalue}
            pending={multiplierPending}
          />
        </div>
      ) : null}

      {outcome ? <ActionOutcomeBanner tone={outcome.tone} title={outcome.title} message={outcome.message} /> : null}

      {isConfigureVisibleStage(stage) ? (
        <ActionMainButton
          state={buttonState}
          vars={{ symbol: (blockedReason && blockedCtaLabel(blockedReason).symbol) || assetSymbol }}
          secondary={
            secondaryLabel && !(homeLayout || singlePrimaryCta) ? { label: secondaryLabel, onClick: onSecondary, href: secondaryHref } : null
          }
          sticky={!(homeLayout || singlePrimaryCta)}
          pinPhone={pinPhoneButton && !(homeLayout || singlePrimaryCta)}
        />
      ) : null}

      {/* Everything read-only, as one line under the button (Swap's pattern): the chevron opens the rows. */}
      {/* The line's 20px is held from the first render, so nothing below moves when the gas estimate lands. */}
      {isConfigureVisibleStage(stage) ? (
        <div className="min-h-5">
          {detailRows.length + (detailsMore ? 1 : 0) > 0 ? <ActionDetailsLine rows={detailRows} more={detailsMore} /> : null}
        </div>
      ) : null}
      {/* The phone's pinned bar covers the screen's last strip: the form ends above it. */}
      {pinPhoneButton && !(homeLayout || singlePrimaryCta) && isConfigureVisibleStage(stage) ? (
        <div aria-hidden className="h-[calc(4.5rem+env(safe-area-inset-bottom))] md:hidden" />
      ) : null}

      {preview && walletStage && shouldShowWalletToast(walletStage) ? (
        <ActionWalletToast message={walletToastMessage(walletStage, preview.amountLabel)} />
      ) : null}
    </>
  )
}

/** An action's rows with the fee and the gas always among them: a preview without its own keeps the resting ones. */
function withCostRows(rows: ActionMetricRow[], resting: ActionMetricRow[]): ActionMetricRow[] {
  const missing = resting.filter((entry) => !rows.some((row) => row.id === entry.id))
  return missing.length > 0 ? [...rows, ...missing] : rows
}
