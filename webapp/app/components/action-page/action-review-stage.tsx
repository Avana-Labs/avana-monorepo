"use client"

import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react"
import { CANCELLED_REASON, actionFailure, actionFailurePending, reportActionFailure, subscribeActionFailure } from "@/app/lib/routers/wallet-steps"
import { useHeldSendHere } from "@/app/lib/routers/use-held-send"
import { STILL_PENDING, STILL_PENDING_UNTRACKED } from "@/app/lib/routers/send-messages"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { resolveActionAmountCardProps } from "@/app/lib/action-system/action-amount-display"
import { ActionOutcomeBanner, ActionRiskBanner } from "@/app/components/action-page/action-banners"
import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { ActionReceiveCard } from "@/app/components/action-page/action-receive-card"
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
import { useEthShortfall, useLiveGasUnits, useNetworkCostLabel, type LiveGasEstimate, type NetworkCostAction } from "@/app/lib/action-system/network-cost"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { CLAIM_FEES_TOTAL_LABEL } from "@/app/lib/action-system/adapters/claim-fees-preview-mapper"
import { ACTIVITY_HREF } from "@/app/lib/activity/activity-href"

/** Where a send still in flight can be followed. */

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
  liveGas,
  ethValue,
  buy,
  leadRows: leadRowsProp,
  leadBeforeAfter = false,
  contextCard,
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
  /** Reads the gas of the calls this review sends, live; the preview's own (`ActionPreviewUi.liveGas`) when not given. */
  liveGas?: LiveGasEstimate
  /** ETH the action sends with its call (a swap of ETH), on top of its gas. */
  ethValue?: number
  buy?: { label: string; amount: string; assetSymbol: string; approxUsdLabel: string }
  /** What the form showed under its amount card (Loop's Debt and Leverage), as rows above the health factor. */
  leadRows?: ActionMetricRow[]
  leadBeforeAfter?: boolean
  contextCard?: ReactNode
}) {
  const { t } = useTranslation()
  const failure = useSyncExternalStore(subscribeActionFailure, actionFailure, () => null)
  const failurePending = useSyncExternalStore(subscribeActionFailure, actionFailurePending, () => false)
  useEffect(() => () => reportActionFailure(null), [])
  // A send of this page still in flight (this tab's, or one a reload or another tab left): Confirm stays locked until
  // it lands, so it is never sent twice. The page's own held send shows while its submit runs, wherever the path went.
  const held = useHeldSendHere(primaryPending)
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
  // The gas of the exact calls the wallet will be sent, read from the chain; the action's usual gas shows until then.
  const liveGasUnits = useLiveGasUnits(networkCost ? (liveGas ?? preview.liveGas) : undefined)
  const costOptions = { gasUnits: preview.gasUnits, walletSteps: preview.walletSteps, liveGasUnits }
  const networkCostLabel = useNetworkCostLabel(networkCost, costOptions)
  // Too little ETH for the gas: the wallet would refuse, so Confirm reads as the Swap form does and opens nothing.
  const gasShort = useEthShortfall(preview.allowed ? networkCost : undefined, { ...costOptions, ethValue })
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
  const receiveCard = preview.receiveCard
  const amountCards = isClaimReview && contextCard ? null : receiveCard ? (
    <ActionReceiveCard
      tokens={receiveCard.tokens}
      sharePct={receiveCard.sharePct}
      usdLabel={preview.amountUsd != null && Number.isFinite(preview.amountUsd) ? preview.amountUsdLabel : undefined}
      tone={amountVariant === "inset" ? "inset" : "raised"}
    />
  ) : buy ? (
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
      {/* The heading alone: no description line under it. */}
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
        rows={[
          ...(leadRows ?? []),
          ...(!isClaimReview
            ? // The receive box above is the "You receive" line.
              actionSummaryRows(previewRows).filter((row) => !(receiveCard && row.id === "wallet-receives"))
            : contextCard
              ? claimSummaryRows({ ...summaryPreview, marketValue: "" })
              : // The amount's card above already states the total.
                claimSummaryRows(summaryPreview).filter((row) => row.id !== "summary-claim-total")),
        ]}
      />

      {riskShown ? (
        <ActionRiskBanner level={preview.risk!.level} title={preview.risk!.title!} message={preview.risk!.message!} />
      ) : null}

      {/* No "Note" box: the review states figures; a sentence of caveats is not shown as a card. */}

      {/* No "Wallet steps / Confirm in wallet" block: every action is one confirmation, and the button says what it does. */}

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
        primaryLabel={gasShort ? STATUS_LINES.insufficient : primaryLabel}
        {...(gasShort ? { primaryLabelSymbol: "ETH" } : {})}
        secondaryLabel={secondaryLabel}
        onPrimary={onPrimary}
        onSecondary={onSecondary}
        secondaryHref={secondaryHref}
        primaryDisabled={
          (!preview.allowed && Boolean(preview.blockedReason)) ||
          Boolean(blockedReason) ||
          Boolean(confirmationGate && !confirmationGate.checked) ||
          Boolean(held) ||
          gasShort
        }
        primaryPending={primaryPending && !held}
        sticky
        hold
      />

      {/* The one notice under the buttons, amounts kept: a cancel in the wallet (calm), a revert or an error. */}
      {held ? (
        <div role="status" data-testid="action-pending-notice" ref={(node) => node?.scrollIntoView?.({ block: "nearest" })}>
          <ActionOutcomeBanner
            tone="pending"
            title="Still pending"
            message={held.hash ? STILL_PENDING : STILL_PENDING_UNTRACKED}
            {...(held.hash ? { href: ACTIVITY_HREF } : {})}
          />
        </div>
      ) : failure === CANCELLED_REASON ? (
        <div role="status" data-testid="action-cancelled-notice" ref={(node) => node?.scrollIntoView?.({ block: "nearest" })}>
          <ActionOutcomeBanner tone="cancelled" title={CANCELLED_REASON} />
        </div>
      ) : failure ? (
        <div role="alert" data-testid="action-failure-notice" ref={(node) => node?.scrollIntoView?.({ block: "nearest" })}>
          {failurePending ? (
            <ActionOutcomeBanner tone="pending" title="Still pending" message={failure} {...(failure === STILL_PENDING ? { href: ACTIVITY_HREF } : {})} />
          ) : (
            <ActionOutcomeBanner tone="error" title="Something went wrong" message={failure} />
          )}
        </div>
      ) : null}
    </div>
  )
}
