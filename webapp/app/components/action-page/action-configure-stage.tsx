"use client"

import { useEffect, useState, type ReactNode } from "react"
import type { ActionMetricRow, ActionPreviewUi, ActionStage } from "@/app/lib/action-system/contracts"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { ACTION_INFO_TOOLTIPS } from "@/app/lib/action-system/metric-tooltips"
import { ActionAmountCard, type ActionAssetOption } from "@/app/components/action-page/action-amount-card"
import { COST_LINE_SLOT_CLASS } from "@/app/components/action-page/action-cost-line"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import { actionVerbLabel, mainButtonState, MAIN_BUTTON_LABELS } from "@/app/lib/action-system/main-button"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { parsePositiveActionAmount } from "@/app/lib/action-system/amount-input"
import { tokenDecimalsOf } from "@/app/lib/swap-system/token-decimals"
import { ActionLeverageRuler } from "@/app/components/action-page/action-leverage-ruler"
import { ActionOutcomeBanner, ActionWalletToast } from "@/app/components/action-page/action-banners"
import {
  ActionDetailsLine,
  actionSummaryRows,
  claimSummaryRows,
} from "@/app/components/action-page/action-metrics"
import { blockedCtaLabel } from "@/app/lib/action-system/blocked-ui"
import {
  NETWORK_COST_UNAVAILABLE,
  useEthShortfall,
  useLiveGasUnits,
  useNetworkCostLabel,
  type NetworkCostAction,
} from "@/app/lib/action-system/network-cost"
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
  /** The decimal places the token holds (`ActionAmountCard` amountDecimals). */
  amountDecimals?: number
  inputLabel?: string
  amountUsdLabel?: string
  displayAmount?: string
  preview: ActionPreviewUi | null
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
  outcome?: { tone: "error" | "success" | "pending" | "cancelled"; title: string; message?: string } | null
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
  multiplierValueSuffix?: string
  multiplierSubvalue?: string
  multiplierPending?: boolean
  canGoBack?: boolean
  hideAmountInput?: boolean
  amountReadOnly?: boolean
  /** The amount is not known yet (a whole position still being read): the figure and its value wait as placeholders, and no fee shows. */
  amountPending?: boolean
  amountVariant?: "card" | "inset" | "raised"
  amountFooter?: ReactNode
  showBalance?: boolean
  onMax?: () => void
  /** The percent chips' own fill, where the balance's plain share is not a valid amount. */
  onPercent?: (fraction: number) => void
  balanceLabel?: string
  balanceValue?: string
  assetLabel?: string
  amountUnitLabel?: string
  hideAssetSelector?: boolean
  homeLayout?: boolean
  singlePrimaryCta?: boolean
  /** Claim flow: surface the claimable total + market + token breakdown on the home/sidebar configure screen (which otherwise hides preview detail cards). */
  claimSummary?: boolean
  amountPlacement?: "inline" | "stacked"
  assetPickerVariant?: "menu" | "dialog"
  pickerTokens?: import("@/app/lib/borrow-system/home-contracts").HomeBorrowToken[]
  assetPickerDisabled?: boolean
  onAssetPickerBlocked?: () => void
  detailsSlot?: ReactNode
  /** No longer used: the fee and the gas show on every action at every amount. Kept for its callers. */
  deferDetailsUntilAmount?: boolean
  animateDetails?: boolean
  allowAssetSwitchWhenReadOnly?: boolean
  emptyReason?: string | null
  nextStep?: ActionNextStep | null
  unavailableReason?: string | null
  unavailablePending?: boolean
  amountRequired?: boolean
  belowAmountSlot?: ReactNode
  networkCost?: NetworkCostAction
}

/** The smallest amount, in dollars, that opens or adds to a position (B1z8). */
const MIN_ACTION_USD = 0.01
const MIN_AMOUNT_VERBS = new Set(["Deposit", "Borrow", "Supply", "Pledge", "Leverage", "Swap", "Stake"])

export type ActionEmptyLink = { label: string; href: string; external?: boolean }

/** The main button's next step, the reason it is disabled, or a retry (already translated). */
export type ActionNextStep = {
  reason?: string | null
  retry?: (() => void) | null
  action?: { label: string; onSelect?: () => void; href?: string; iconSrc?: string; pending?: boolean } | null
}

export function ActionConfigureAmountSection({
  verb,
  amount,
  onAmountChange,
  amountDecimals,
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
  amountUsdLoading = false,
  amountLoading = false,
  displayAmount,
  allowAssetSwitchWhenReadOnly,
}: { amountUsdLoading?: boolean; amountLoading?: boolean } & Pick<
  ActionConfigureStageProps,
  | "verb"
  | "amount"
  | "onAmountChange"
  | "amountDecimals"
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
>) {
  const { exact } = useCurrency()
  const pillLabel = assetLabel ?? assetSymbol ?? preview?.amountLabel.split(" ").slice(-1)[0] ?? "Asset"
  // A token's field stops at the places the token holds (USDC 6, WBTC 8); a pool's or a unit's figure keeps the default.
  const fieldDecimals = amountDecimals ?? (borrowSymbol || amountUnitLabel ? undefined : tokenDecimalsOf(assetSymbol ?? pillLabel))

  return (
    <ActionAmountCard
      label={inputLabel ?? verb}
      amount={displayAmount ?? amount}
      onAmountChange={onAmountChange}
      amountDecimals={fieldDecimals}
      approxUsdLabel={amountUsdLabel ?? preview?.amountUsdLabel ?? exact(0)}
      usdLoading={amountUsdLoading}
      loading={amountLoading}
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
    />
  )
}

export function ActionConfigureStage({
  stage,
  verb,
  amount,
  onAmountChange,
  amountDecimals,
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
  multiplierValueSuffix,
  multiplierSubvalue,
  multiplierPending = false,
  canGoBack = false,
  hideAmountInput = false,
  amountReadOnly = false,
  amountPending = false,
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
  emptyReason,
  nextStep,
  unavailableReason,
  unavailablePending,
  amountRequired,
  belowAmountSlot,
  networkCost,
}: ActionConfigureStageProps) {
  const { t } = useTranslation()
  // The gas the review reads for this preview's calls, live and shared with it, so the form and the review show one estimate.
  const liveGasUnits = useLiveGasUnits(networkCost ? preview?.liveGas : undefined)
  const networkCostLabel = useNetworkCostLabel(networkCost, { gasUnits: preview?.gasUnits, walletSteps: preview?.walletSteps, liveGasUnits })
  const configureStage = stage === "error" ? "configure" : stage
  const amountEntered = parsePositiveActionAmount(amount) != null
  // Every block below (the USD line, the health factor, the summary, the button's label) reads the last preview until the new one lands, so a keystroke never unmounts and remounts them and the health-factor bar moves from its last value instead of jumping.
  const [heldPreview, setHeldPreview] = useState(preview)
  useEffect(() => {
    if (preview || !amountEntered) {
      setHeldPreview(preview)
      return undefined
    }
    const timer = window.setTimeout(() => setHeldPreview(null), HELD_PREVIEW_MS)
    return () => window.clearTimeout(timer)
  }, [amount, amountEntered, preview])
  const shownPreview = preview ?? (amountEntered && heldPreview?.allowed ? heldPreview : null)
  const summaryPreview =
    shownPreview && networkCostLabel !== undefined && shownPreview.networkCostLabel === undefined
      ? { ...shownPreview, networkCostLabel }
      : shownPreview
  const isValid = Boolean(shownPreview?.allowed)
  // Too little ETH for the gas: the button reads as the Swap form's ("Insufficient ETH") and opens no wallet.
  const gasShort = useEthShortfall(isValid ? networkCost : undefined, { gasUnits: shownPreview?.gasUnits, walletSteps: shownPreview?.walletSteps, liveGasUnits })
  const firstPreviewPending = amountEntered && !preview && !heldPreview && parsePositiveActionAmount(amount) != null
  const quotePending = (amountEntered && !preview && Boolean(heldPreview)) || (previewOutdated && Boolean(preview))
  // A new position or deposit under a cent skips the platform fee (it rounds to $0) and wastes gas (B1z8): those actions need at least $0.01.
  const dustAmount =
    MIN_AMOUNT_VERBS.has(verb) &&
    typeof shownPreview?.amountUsd === "number" &&
    shownPreview.amountUsd > 0 &&
    shownPreview.amountUsd < MIN_ACTION_USD
  const blockedReason =
    shownPreview?.blockedReason ??
    emptyReason ??
    (dustAmount ? STATUS_LINES.belowMinimum.replace("{amount}", "$0.01") : null)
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
  const accessCta = useTransactAccessCta()
  // A guest has no wallet: no balance line at all, never "Balance: 0" (empty-states spec, section 5).
  const guest = useTransactAccess() === "guest"
  const accessLabel = accessCta.label
  const nextAction = nextStep?.action ?? null
  const secondaryLabel = canGoBack ? secondaryCtaLabel(stage, { canGoBack }) : null
  // A risk that does not block (a low health factor, high leverage) turns the button amber: "Borrow · Risky".
  const risky = Boolean(shownPreview?.allowed && !shownPreview.risk?.about && (shownPreview.risk?.level === "warning" || shownPreview.risk?.level === "danger"))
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
        : gasShort && !blockedReason
          ? STATUS_LINES.insufficient
          : (firstPreviewPending || amountPending) && !blockedReason
            ? // Held, not clickable, on the action's own words until its first preview (or its amount) lands.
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
  // A blocked/invalid action has no valid projection — the engine returns after === before, so showing the metrics would misrepresent a SAFE, unchanged position.
  const previewBlocked = Boolean(shownPreview && !shownPreview.allowed && shownPreview.blockedReason)
  // The fee and the gas an action's own rows may leave out: a quoted action always states both.
  const restingCostRows: ActionMetricRow[] = [
    { id: "summary-fee", label: "Avana fee", value: formatActionUsd(0, { exact: true }), tooltip: ACTION_INFO_TOOLTIPS.fee },
    ...(networkCostLabel && networkCostLabel !== NETWORK_COST_UNAVAILABLE
      ? [{ id: "summary-network-cost", label: "Network cost", value: networkCostLabel, tooltip: ACTION_INFO_TOOLTIPS.networkCost }]
      : []),
  ]
  // Before an entered amount's first quote, no figure is known yet: the line waits empty (its height is held below) rather
  // than reading a fee of $0.00 that turns into the real one a moment later.
  // Before an amount (a form that takes one, even one quoted at rest), or with nothing to send ("No fees yet", "Adjust
  // leverage"), there is no fee or gas line: it lands with the amount's quote, in the slot held below.
  const awaitingAmount = !amountEntered && (amountRequired ?? (!hideAmountInput && !amountReadOnly))
  const detailRows = firstPreviewPending || amountPending || !summaryPreview || emptyReason || nextStep?.reason || awaitingAmount
    ? []
    : claimSummary
      ? claimSummaryRows(summaryPreview)
      : // A blocked action sends nothing: its line states no fee, neither the refused amount's ("Repay debt first" over
        // "Avana fee $8.08") nor a $0.00 beside "Insufficient ETH"; the gas stays.
        withCostRows(
          actionSummaryRows(summaryPreview, previewBlocked ? { showMetrics: false, showFee: guest } : {}),
          previewBlocked && !guest ? restingCostRows.filter((row) => row.id !== "summary-fee") : restingCostRows,
        )
  const detailsMore = previewBlocked ? undefined : detailsSlot

  return (
    <>
      {showInlineAmount ? (
        <ActionConfigureAmountSection
          verb={verb}
          amount={amount}
          onAmountChange={onAmountChange}
          amountDecimals={amountDecimals}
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
          // An entered amount's value waits for its first quote as a placeholder, never "$0.00" first.
          amountUsdLoading={firstPreviewPending && amountUsdLabel === undefined}
          amountLoading={amountPending}
          displayAmount={displayAmount}
          allowAssetSwitchWhenReadOnly={allowAssetSwitchWhenReadOnly}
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
          vars={{ symbol: gasShort && !blockedReason && !nextStep?.reason ? "ETH" : (blockedReason && blockedCtaLabel(blockedReason).symbol) || assetSymbol }}
          secondary={
            secondaryLabel && !(homeLayout || singlePrimaryCta) ? { label: secondaryLabel, onClick: onSecondary, href: secondaryHref } : null
          }
          sticky={!(homeLayout || singlePrimaryCta)}
        />
      ) : null}

      {/* Everything read-only, as one line under the button (Swap's pattern): the chevron opens the rows. */}
      {/* The line's height is held from the first render, so nothing below moves when it lands with an amount. */}
      {isConfigureVisibleStage(stage) ? (
        <div className={COST_LINE_SLOT_CLASS}>
          {detailRows.length + (detailsMore ? 1 : 0) > 0 ? <ActionDetailsLine rows={detailRows} more={detailsMore} /> : null}
        </div>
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
