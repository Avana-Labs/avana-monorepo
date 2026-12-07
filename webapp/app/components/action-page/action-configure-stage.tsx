"use client"

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import type { ActionPreviewUi, ActionStage } from "@/app/lib/action-system/contracts"
import { ActionAmountCard, ActionFooter, type ActionAssetOption } from "@/app/components/action-page/action-amount-card"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import { cn } from "@/lib/utils"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { parsePositiveActionAmount } from "@/app/lib/action-system/amount-input"
import { ActionLeverageRuler } from "@/app/components/action-page/action-leverage-ruler"
import { ActionOutcomeBanner, ActionRiskBanner, ActionWalletToast } from "@/app/components/action-page/action-banners"
import {
  ActionSummary,
  actionSummaryRows,
  claimSummaryRows,
} from "@/app/components/action-page/action-metrics"
import { useNetworkCostLabel, type NetworkCostAction } from "@/app/lib/action-system/network-cost"
import { ActionHealthFactorCard } from "@/app/components/action-page/action-health-factor-bar"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { TRANSACT_ACCESS_HREF, useTransactAccess, useTransactAccessCta } from "@/app/lib/transact-access"
import { useActionNetworkGuard } from "@/app/lib/web3/use-action-network-guard"
import { ActionStatusLine } from "@/app/components/action-page/action-status-line"
import { isHealthFactorMetric, parseHealthFactorValue } from "@/app/lib/action-system/health-factor-ui"
import {
  isConfigureVisibleStage,
  primaryCtaLabel,
  secondaryCtaLabel,
  shouldDisablePrimaryCta,
  shouldShowWalletToast,
  walletToastMessage,
} from "@/app/lib/action-system/stage-machine"

function formatBlockedOutcomeMessage(blockedReason: string, balanceValue?: string | null) {
  const normalizedBalance = balanceValue?.replace(/[^\d.]/g, "") ?? ""
  const isZeroBalance = normalizedBalance === "" || normalizedBalance === "0" || /^0\.0+$/.test(normalizedBalance)
  const isBalanceBlock = /insufficient/i.test(blockedReason) || /balance/i.test(blockedReason.toLowerCase())
  if (isBalanceBlock && isZeroBalance) {
    return `${blockedReason} Fund your wallet or switch accounts to continue.`
  }
  return blockedReason
}

/**
 * A plain insufficient-balance block is already stated by the button ("Insufficient USDC"): the banner only shows
 * when it adds something, such as how to fund the wallet.
 */
function bannerRepeatsCta(blockedReason: string | null, message: string) {
  return (
    Boolean(blockedReason) && message === blockedReason && /insufficient/i.test(message) && /balance/i.test(message)
  )
}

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
  multiplierValueSuffix?: string
  multiplierSubvalue?: string
  canGoBack?: boolean
  hideAmountInput?: boolean
  amountReadOnly?: boolean
  amountVariant?: "card" | "inset" | "raised"
  amountFooter?: ReactNode
  showBalance?: boolean
  onMax?: () => void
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
  assetPickerHint?: string
  onAssetPickerBlocked?: () => void
  /** Shown under the amount when the wallet holds nothing this card can act on (already translated). */
  assetEmptyHint?: string
  /** Product-specific detail content (Umbrella's risk figures): it opens under the summary's "Show more", after the
   *  longer rows. The key rows and the risk banner render as for every card. */
  detailsSlot?: ReactNode
  /** Progressive disclosure: when true, the risk banner and network-fee row stay
   *  hidden until the user has entered an amount, keeping the empty state clean.
   *  (detailsSlot content is always shown — the slot decides its own reveal.) */
  deferDetailsUntilAmount?: boolean
  /** Fade/slide-in the details block when the preview mounts. Defaults to true;
   *  pass false for a static reveal. */
  animateDetails?: boolean
  /** Keep the asset picker interactive even when the amount is read-only (Claim). */
  allowAssetSwitchWhenReadOnly?: boolean
  /** Reason shown on the CTA when there is no position to act on and the preview is therefore
   *  null (e.g. "Nothing to repay"). Mapped to a short label via blockedCtaLabel. */
  emptyReason?: string | null
  /**
   * Why the action can't run, and the next useful step (empty-states spec): the button does the step ("Swap for USDC",
   * "Deposit USDC"); without a step it stays disabled with `emptyReason`. A status line sits right above the button only
   * when it says what the button doesn't (a pause, a missing price, a failed read): an empty state the button already
   * names has none (C29). Nothing renders under the card.
   */
  nextStep?: ActionNextStep | null
  /** Whether the CTA waits for a typed amount; defaults to an editable, visible amount field. */
  amountRequired?: boolean
  /** A secondary card right under the amount card (e.g. the position an exit acts on). */
  belowAmountSlot?: ReactNode
  /** The action whose network cost the summary states (`useNetworkCostLabel`); none for an action without one. */
  networkCost?: NetworkCostAction
}

/** A link to the next step out of an empty state (already translated). External links open a new tab. */
export type ActionEmptyLink = { label: string; href: string; external?: boolean }

/** A card's status line, if it says more than the button, and the main button's next step (already translated). */
export type ActionNextStep = {
  status?: string | null
  /** `iconSrc`: a logo before the label (the DEX of "Add on Uniswap", C44); `pending`: the step is running. */
  action?: { label: string; onSelect?: () => void; href?: string; iconSrc?: string; pending?: boolean } | null
}

export { ActionStatusLine }

/** A next step's logo before its label: the DEX's mark on a white disc, so it reads on the cyan button. */
function NextStepIcon({ src }: { src?: string }) {
  if (!src) return null
  return (
    <span aria-hidden className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-white">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={sizedLocalIconSrc(src, 20)} alt="" width={18} height={18} className="size-[18px] object-contain" />
    </span>
  )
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
  assetPickerHint,
  onAssetPickerBlocked,
  assetEmptyHint,
  amountFooter,
  showBalance = false,
  onMax,
  balanceLabel,
  balanceValue,
  assetLabel,
  amountUnitLabel,
  inputLabel,
  amountUsdLabel,
  displayAmount,
  allowAssetSwitchWhenReadOnly,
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
  | "assetPickerHint"
  | "onAssetPickerBlocked"
  | "assetEmptyHint"
  | "amountFooter"
  | "showBalance"
  | "onMax"
  | "balanceLabel"
  | "balanceValue"
  | "assetLabel"
  | "amountUnitLabel"
  | "allowAssetSwitchWhenReadOnly"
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
      assetPickerHint={assetPickerHint}
      onAssetPickerBlocked={onAssetPickerBlocked}
      assetEmptyHint={assetEmptyHint}
      allowAssetSwitchWhenReadOnly={allowAssetSwitchWhenReadOnly}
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
  multiplierValueSuffix,
  multiplierSubvalue,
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
  balanceLabel,
  balanceValue,
  assetLabel,
  amountUnitLabel,
  inputLabel,
  amountUsdLabel,
  displayAmount,
  detailsSlot,
  deferDetailsUntilAmount = false,
  animateDetails = true,
  allowAssetSwitchWhenReadOnly = false,
  emptyReason,
  nextStep,
  amountRequired,
  assetEmptyHint,
  belowAmountSlot,
  networkCost,
}: ActionConfigureStageProps) {
  const { t } = useTranslation()
  const networkCostLabel = useNetworkCostLabel(networkCost)
  const configureStage = stage === "error" ? "configure" : stage
  const amountEntered = parsePositiveActionAmount(amount) != null
  // The summary's rule (A14): before an amount is typed it shows its first key lines only, with no "Show more". An
  // action with no amount to type (a claim, a read-only amount driven by a ruler) always has its full summary.
  const summaryHasAmount = amountEntered || hideAmountInput || amountReadOnly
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
  const quotePending = (amountEntered && !preview && Boolean(heldPreview)) || (previewOutdated && Boolean(preview))
  // Progressive disclosure (opt-in): keep the risk banner + network-fee row hidden
  // until an amount is entered, so the empty state stays clean.
  const showDeferredDetails = !deferDetailsUntilAmount || parsePositiveActionAmount(amount) != null
  // When there is no position to reduce (e.g. repay with no debt, withdraw with nothing
  // supplied), the preview is null — surface the caller's reason ("Nothing to repay") on the
  // CTA instead of the generic "Enter a valid amount", which reads like a bug.
  const blockedReason = shownPreview?.blockedReason ?? emptyReason ?? null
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
  const primaryDisabled =
    quotePending ||
    shouldDisablePrimaryCta({
      stage: configureStage,
      isValid,
      isPending,
      blockedReason,
    })
  const handlePrimary = () => {
    onPrimary?.()
  }
  // A guest (or a wallet still onboarding) keeps the form to explore quotes, but the CTA sends
  // them to the dashboard onboarding instead of submitting.
  const accessCta = useTransactAccessCta()
  // A guest has no wallet: no balance line at all, never "Balance: 0" (empty-states spec, section 5).
  const guest = useTransactAccess() === "guest"
  const accessLabel = accessCta.label
  // A wallet on another chain sees that first (spec section 3, state 2), on every card from the first screen: the
  // button asks the wallet to switch, and stays if the prompt is rejected. "Switch to {chain}" says it all, so no
  // status line repeats it (C29).
  const network = useActionNetworkGuard()
  const wrongNetwork = network.isWrongNetwork && !accessLabel
  const statusLine = wrongNetwork ? null : (nextStep?.status ?? null)
  // Nothing eligible comes before the amount (spec section 3): the next step holds whatever is typed.
  const nextAction = wrongNetwork
    ? {
        label: t("Switch to {chain}").replace("{chain}", network.targetShortName),
        onSelect: () => void network.switchToTarget(),
      }
    : (nextStep?.action ?? null)
  // The full page is the sidebar's panel at a larger size: one primary button. "Cancel" only repeated the page's
  // close button, so the footer keeps a second button only for a real step back (to the picker).
  const secondaryLabel = canGoBack ? secondaryCtaLabel(stage, { canGoBack }) : null
  const walletStage = stage === "approve_allowance" || stage === "wallet_sign" ? stage : null
  const showStackedAmount = amountPlacement === "stacked"
  const showInlineAmount = !hideAmountInput && !showStackedAmount
  const showHomeDetails = !homeLayout
  const showStandaloneLeverage = Boolean(onMultiplierChange) && !(homeLayout && showStackedAmount)
  // A blocked/invalid action has no valid projection — the engine returns
  // after === before, so showing the metrics would misrepresent a SAFE, unchanged
  // position. Hide the projected metrics and let the block reason speak instead.
  const previewBlocked = Boolean(shownPreview && !shownPreview.allowed && shownPreview.blockedReason)
  // Match reference UX: keep the amount card clean until the user types, then
  // surface the inline Action unavailable banner (also show for amount-less actions).
  const showBlockedBanner = previewBlocked && Boolean(blockedReason) && (hideAmountInput || amountEntered)
  const blockedMessage = blockedReason
    ? formatBlockedOutcomeMessage(blockedReason, balanceValue ?? shownPreview?.balanceLabel)
    : null
  const healthFactorRow = previewBlocked
    ? undefined
    : shownPreview?.metrics.find((row) => isHealthFactorMetric(row.label, row.id))
  const healthFactorValue = parseHealthFactorValue(healthFactorRow?.after ?? healthFactorRow?.value)
  const showConfigureHealthFactor = homeLayout && isConfigureVisibleStage(configureStage) && healthFactorRow != null
  const [previewMounted, setPreviewMounted] = useState(false)

  useEffect(() => {
    if (!shownPreview) {
      setPreviewMounted(false)
      return undefined
    }
    if (previewMounted) return undefined

    const frame = window.requestAnimationFrame(() => {
      setPreviewMounted(true)
    })

    return () => window.cancelAnimationFrame(frame)
  }, [shownPreview, previewMounted])

  // The details slide in only as the answer to a typed amount. A preview that is there without typing (a tab just
  // opened, a claim, a ruler) shows at once, so switching tabs never flashes the panel.
  const previewMotionClassName = cn(
    "transition-all duration-200 ease-out",
    previewMounted || !amountEntered ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
  )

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
          balanceLabel={balanceLabel}
          balanceValue={balanceValue}
          assetLabel={assetLabel}
          amountUnitLabel={amountUnitLabel}
          inputLabel={inputLabel}
          amountUsdLabel={amountUsdLabel}
          displayAmount={displayAmount}
          allowAssetSwitchWhenReadOnly={allowAssetSwitchWhenReadOnly}
          assetEmptyHint={assetEmptyHint}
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
            valueSuffix={multiplierValueSuffix}
            subvalue={multiplierSubvalue}
          />
        </div>
      ) : null}

      {showConfigureHealthFactor ? (
        <div className={previewMotionClassName}>
          <ActionHealthFactorCard value={healthFactorValue} label={healthFactorRow?.label ?? "Health factor"} />
        </div>
      ) : null}

      {/* Claim: the compact home/sidebar layout hides the generic preview cards, so
          surface the claim total + market + per-token breakdown here directly. */}
      {homeLayout && claimSummary && summaryPreview ? (
        <div className={previewMotionClassName} data-testid="action-claim-summary">
          <ActionSummary rows={claimSummaryRows(summaryPreview)} />
        </div>
      ) : null}

      {summaryPreview && showHomeDetails ? (
        <div className={cn(animateDetails ? previewMotionClassName : undefined, "space-y-3")}>
          {previewBlocked ? (
            // A blocked action has no projection to show: the rate and the fees only, no metrics.
            <ActionSummary
              rows={actionSummaryRows(summaryPreview, { showMetrics: false, showFee: showDeferredDetails })}
              hasAmount={summaryHasAmount}
            />
          ) : (
            // A product's own detail content (Umbrella's risk figures) opens under "Show more" with the longer rows.
            <ActionSummary
              rows={actionSummaryRows(summaryPreview, { showFee: showDeferredDetails })}
              more={detailsSlot}
              hasAmount={summaryHasAmount}
            />
          )}

          {showDeferredDetails && summaryPreview.risk?.title && summaryPreview.risk.message ? (
            <ActionRiskBanner
              level={summaryPreview.risk.level}
              title={summaryPreview.risk.title}
              message={summaryPreview.risk.message}
            />
          ) : null}
        </div>
      ) : null}

      {outcome ? <ActionOutcomeBanner tone={outcome.tone} title={outcome.title} message={outcome.message} /> : null}

      {!outcome && !nextAction && !nextStep && showBlockedBanner && blockedMessage && !bannerRepeatsCta(blockedReason, blockedMessage) ? (
        <ActionOutcomeBanner tone="error" title="Action unavailable" message={blockedMessage} />
      ) : null}

      {statusLine && !accessLabel && isConfigureVisibleStage(stage) ? <ActionStatusLine>{statusLine}</ActionStatusLine> : null}

      {isConfigureVisibleStage(stage) ? (
        accessLabel && (homeLayout || singlePrimaryCta) ? (
          <Link
            href={TRANSACT_ACCESS_HREF}
            onClick={accessCta.onClick}
            className={primaryCtaClass({ className: "mt-1" })}
            data-testid="action-footer-primary"
          >
            {t(accessLabel)}
          </Link>
        ) : accessLabel ? (
          <ActionFooter
            primaryLabel={accessLabel}
            primaryHref={TRANSACT_ACCESS_HREF}
            onPrimary={accessCta.onClick}
            secondaryLabel={secondaryLabel}
            onSecondary={onSecondary}
            secondaryHref={secondaryHref}
            sticky
          />
        ) : nextAction && (homeLayout || singlePrimaryCta) ? (
          nextAction.href ? (
            <Link
              href={nextAction.href}
              onClick={nextAction.onSelect}
              className={primaryCtaClass({ className: "mt-1 gap-2" })}
              data-testid="action-footer-primary"
            >
              <NextStepIcon src={nextAction.iconSrc} />
              {nextAction.label}
            </Link>
          ) : (
            <button
              type="button"
              onClick={nextAction.onSelect}
              disabled={nextAction.pending}
              className={primaryCtaClass({ pending: nextAction.pending, className: "mt-1 gap-2" })}
              data-testid="action-footer-primary"
            >
              <NextStepIcon src={nextAction.iconSrc} />
              {nextAction.pending ? t("Processing…") : nextAction.label}
            </button>
          )
        ) : nextAction ? (
          <ActionFooter
            primaryLabel={nextAction.label}
            primaryHref={nextAction.href}
            onPrimary={nextAction.onSelect}
            secondaryLabel={secondaryLabel}
            onSecondary={onSecondary}
            secondaryHref={secondaryHref}
            sticky
          />
        ) : homeLayout || singlePrimaryCta ? (
          <button
            type="button"
            onClick={handlePrimary}
            disabled={primaryDisabled}
            className={primaryCtaClass({
              disabled: primaryDisabled,
              pending: isPending,
              className: "mt-1",
            })}
            data-testid="action-footer-primary"
          >
            {isPending ? t("Processing…") : t(primaryLabel).replace("{symbol}", assetSymbol ?? "")}
          </button>
        ) : (
          <ActionFooter
            primaryLabel={primaryLabel}
            primaryLabelSymbol={assetSymbol}
            secondaryLabel={secondaryLabel}
            onPrimary={handlePrimary}
            onSecondary={onSecondary}
            secondaryHref={secondaryHref}
            primaryDisabled={primaryDisabled}
            primaryPending={isPending}
            sticky
          />
        )
      ) : null}

      {preview && walletStage && shouldShowWalletToast(walletStage) ? (
        <ActionWalletToast message={walletToastMessage(walletStage, preview.amountLabel)} />
      ) : null}
    </>
  )
}
