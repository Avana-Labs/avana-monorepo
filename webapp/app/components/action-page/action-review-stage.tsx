"use client"

import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react"
import { actionFailure, reportActionFailure, subscribeActionFailure } from "@/app/lib/routers/wallet-steps"
import { STILL_PENDING } from "@/app/lib/routers/send-messages"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { resolveActionAmountCardProps } from "@/app/lib/action-system/action-amount-display"
import { ActionOutcomeBanner, ActionRiskBanner } from "@/app/components/action-page/action-banners"
import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { SwapStyleFieldStack } from "@/app/components/action-page/swap-style-field"
import {
  ActionInfoRow,
  PositionPreview,
  actionSummaryRows,
  claimSummaryRows,
  splitBeforeAfterRows,
} from "@/app/components/action-page/action-metrics"
import { ActionFooter } from "@/app/components/action-page/action-amount-card"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FIT_ROOT_ATTRIBUTE, overflowPastScreen } from "@/app/components/action-page/use-fits-screen"
import { useNetworkCostLabel, type NetworkCostAction } from "@/app/lib/action-system/network-cost"
import { CLAIM_FEES_TOTAL_LABEL } from "@/app/lib/action-system/adapters/claim-fees-preview-mapper"

const figure = (text: string) => Number(text.replace(/[$,\s]/g, ""))
function amountRepeatsUsd(amount: { amount: string; borrowSymbol?: string }, usdLabel: string): boolean {
  const inDollars = Boolean(amount.borrowSymbol) || amount.amount.startsWith("$")
  return inDollars && Math.abs(figure(amount.amount) - figure(usdLabel)) < 0.005
}

export function ActionReviewStage({
  title,
  preview,
  primaryLabel = "Confirm",
  onPrimary,
  secondaryLabel = "Back",
  onSecondary,
  secondaryHref,
  hideHeader = true,
  primaryPending = false,
  blockedReason = null,
  confirmationGate,
  amountVariant = "raised",
  amountLabel,
  networkCost,
  buy,
  leadRows: leadRowsProp,
  leadBeforeAfter = false,
  contextCard,
  previewTitle,
}: {
  title: string
  preview: ActionPreviewUi
  primaryLabel?: string
  onPrimary?: () => void
  secondaryLabel?: string
  onSecondary?: () => void
  secondaryHref?: string
  hideHeader?: boolean
  primaryPending?: boolean
  blockedReason?: string | null
  confirmationGate?: {
    checked: boolean
    onCheckedChange: (checked: boolean) => void
    label: string
  }
  amountVariant?: "card" | "inset" | "raised"
  amountLabel?: string
  networkCost?: NetworkCostAction
  buy?: { label: string; amount: string; assetSymbol: string; approxUsdLabel: string }
  /** What the form showed under its amount card (Loop's Debt and Leverage), as rows above the health factor. */
  leadRows?: ActionMetricRow[]
  leadBeforeAfter?: boolean
  contextCard?: ReactNode
  /** The line over the rows; "Summary" for an action that leaves no position (a swap, a claim, a redemption). */
  previewTitle?: string
}) {
  const { t } = useTranslation()
  const failure = useSyncExternalStore(subscribeActionFailure, actionFailure, () => null)
  useEffect(() => () => reportActionFailure(null), [])
  // The title never moves when Next opens the review: the preview folds a long list under "Show more", so the buttons show where they are.
  const stageRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (typeof window.matchMedia !== "function" || !window.matchMedia("(min-width: 768px)").matches) return undefined
    const frame = window.requestAnimationFrame(() => {
      const stage = stageRef.current
      if (!stage || stage.closest('[data-testid="action-page-shell"][data-mode="page"]')) return
      const footer = stage.querySelector<HTMLElement>('[data-testid="action-footer"]')
      if (footer && overflowPastScreen(footer) > 0.5) footer.scrollIntoView?.({ block: "nearest" })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [])
  const networkCostLabel = useNetworkCostLabel(networkCost, { gasUnits: preview.gasUnits, walletSteps: preview.walletSteps })
  const costed =
    networkCostLabel !== undefined && preview.networkCostLabel === undefined ? { ...preview, networkCostLabel } : preview
  const split = leadBeforeAfter && !leadRowsProp ? splitBeforeAfterRows(costed.metrics) : null
  const leadRows = split ? split.lead : leadRowsProp
  const rateInLead = split?.lead.some((row) => row.after?.trim() === costed.rateValue?.trim()) ?? false
  const summaryPreview = split
    ? { ...costed, metrics: split.rest, ...(rateInLead ? { rateLabel: "", rateValue: "" } : {}) }
    : costed
  const apyInCard = !buy && !rateInLead && /^(Deposit|Borrow) APY$/.test(costed.rateLabel ?? "") && Boolean(costed.rateValue)
  const premium = costed.metrics.find((row) => row.id === "risk-premium")
  const previewRows = apyInCard
    ? {
        ...summaryPreview,
        rateLabel: "",
        rateValue: "",
        metrics: summaryPreview.metrics.filter((row) => row.id !== "risk-premium"),
      }
    : summaryPreview
  const amountDisplay = resolveActionAmountCardProps(preview)
  const isClaimReview = preview.rateLabel === "Claim total" || preview.rateLabel === CLAIM_FEES_TOTAL_LABEL
  const riskShown = (!isClaimReview || preview.risk?.about === "cost") && Boolean(preview.risk?.title && preview.risk.message)
  const inDollars = amountRepeatsUsd(amountDisplay, preview.amountUsdLabel)
  const sellCard = (
    <ActionAmountCard
      label={amountLabel ?? preview.amountTitle ?? "Amount"}
      amount={inDollars ? preview.amountUsdLabel : amountDisplay.amount}
      onAmountChange={() => undefined}
      approxUsdLabel={inDollars ? "" : preview.amountUsdLabel}
      assetLabel={amountDisplay.assetLabel}
      assetSymbol={amountDisplay.assetSymbol}
      borrowSymbol={amountDisplay.borrowSymbol}
      unitLabel={preview.amountUnitLabel}
      readOnly
      variant={amountVariant}
      footer={
        apyInCard ? (
          <ActionInfoRow
            label={costed.rateLabel}
            tooltip="rate"
            className="px-0 py-0"
            value={
              <span className="inline-flex items-center gap-1.5">
                {costed.rateValue}
                {premium ? <span className="text-emerald-500">{premium.value}</span> : null}
              </span>
            }
          />
        ) : undefined
      }
    />
  )
  const amountCards = isClaimReview && contextCard ? null : buy ? (
    <SwapStyleFieldStack>
      {sellCard}
      <div data-testid="action-review-buy">
        <ActionAmountCard
          label={buy.label}
          amount={buy.amount}
          onAmountChange={() => undefined}
          approxUsdLabel={buy.approxUsdLabel}
          assetLabel={buy.assetSymbol}
          assetSymbol={buy.assetSymbol}
          readOnly
          variant="inset"
        />
      </div>
    </SwapStyleFieldStack>
  ) : (
    sellCard
  )

  return (
    <div ref={stageRef} className="space-y-4" data-testid="action-review-stage" {...{ [FIT_ROOT_ATTRIBUTE]: "" }}>
      {/* The heading alone: no description line under it (C24). */}
      {!hideHeader ? (
        <div className="pb-1">
          <h2 className="text-ui-heading font-semibold tracking-[-0.03em] text-foreground sm:font-medium">{t(title)}</h2>
        </div>
      ) : null}

      {contextCard ? (
        <div className="flex flex-col gap-1" data-testid="action-review-context">
          {contextCard}
          {amountCards}
        </div>
      ) : (
        amountCards
      )}

      {/* One list, the changed facts first: two lists left a gap between them that read as something missing. */}
      <PositionPreview
        title={previewTitle ?? (buy || isClaimReview ? "Summary" : "Position preview")}
        rows={[
          ...(leadRows ?? []),
          ...(!isClaimReview
            ? actionSummaryRows(previewRows)
            : contextCard
              ? claimSummaryRows({ ...summaryPreview, marketValue: "" })
              : // The amount's card above already states the total.
                claimSummaryRows(summaryPreview).filter((row) => row.id !== "summary-claim-total")),
        ]}
      />

      {riskShown ? (
        <ActionRiskBanner level={preview.risk!.level} title={preview.risk!.title!} message={preview.risk!.message!} />
      ) : null}

      {/* No "Note" box (#18, #32): the review states figures; a sentence of caveats is not shown as a card. */}

      {/* No "Wallet steps / Confirm in wallet" block: every action is one confirmation, and the button says what it does (B1y). */}

      {blockedReason ? <ActionOutcomeBanner tone="error" title="Action unavailable" message={blockedReason} /> : null}

      {confirmationGate ? (
        <label className="flex cursor-pointer items-start gap-3 rounded-radius-xl border border-danger/30 bg-danger/10 p-4 text-[13px] leading-relaxed text-foreground">
          <input
            type="checkbox"
            checked={confirmationGate.checked}
            onChange={(event) => confirmationGate.onCheckedChange(event.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-[hsl(var(--brand))]"
          />
          <span>{t(confirmationGate.label)}</span>
        </label>
      ) : null}

      <ActionFooter
        primaryLabel={primaryLabel}
        secondaryLabel={secondaryLabel}
        onPrimary={onPrimary}
        onSecondary={onSecondary}
        secondaryHref={secondaryHref}
        primaryDisabled={
          (!preview.allowed && Boolean(preview.blockedReason)) ||
          Boolean(blockedReason) ||
          Boolean(confirmationGate && !confirmationGate.checked)
        }
        primaryPending={primaryPending}
        sticky
        hold
      />

      {/* The one failure notice, under the buttons: a cancel in the wallet, a revert or an error, amounts kept. */}
      {failure ? (
        <div role="alert" data-testid="action-failure-notice" ref={(node) => node?.scrollIntoView?.({ block: "nearest" })}>
          {failure === STILL_PENDING ? (
            <ActionOutcomeBanner tone="pending" title="Still pending" message={failure} />
          ) : (
            <ActionOutcomeBanner tone="error" title="Something went wrong" message={failure} />
          )}
        </div>
      ) : null}
    </div>
  )
}
