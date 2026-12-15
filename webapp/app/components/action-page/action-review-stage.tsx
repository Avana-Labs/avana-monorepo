"use client"

import { type ReactNode, useEffect, useSyncExternalStore } from "react"
import { reportWalletCancelled, subscribeWalletCancelled, walletCancelled } from "@/app/lib/routers/wallet-steps"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { resolveActionAmountCardProps } from "@/app/lib/action-system/action-amount-display"
import { ActionOutcomeBanner, ActionRiskBanner } from "@/app/components/action-page/action-banners"
import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { SwapStyleFieldStack } from "@/app/components/action-page/swap-style-field"
import {
  ActionCard,
  ActionInfoRow,
  ActionSummary,
  actionSummaryRows,
  claimSummaryRows,
} from "@/app/components/action-page/action-metrics"
import { ActionFooter } from "@/app/components/action-page/action-amount-card"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkCostLabel, type NetworkCostAction } from "@/app/lib/action-system/network-cost"
import { CLAIM_FEES_TOTAL_LABEL } from "@/app/lib/action-system/adapters/claim-fees-preview-mapper"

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
  leadRows,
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
  /** When set (e.g. wrong network), hard-disable the confirm CTA and show the reason. */
  blockedReason?: string | null
  confirmationGate?: {
    checked: boolean
    onCheckedChange: (checked: boolean) => void
    label: string
  }
  amountVariant?: "card" | "inset" | "raised"
  /** The amount card's label on the configure screen ("Borrow", "Deposit"), so the card keeps its name on Review. */
  amountLabel?: string
  /** The action whose network cost the summary states (`useNetworkCostLabel`); none for an action without one. */
  networkCost?: NetworkCostAction
  /** A swap's other side: what it buys, shown under the amount it sells with the arrow between. */
  buy?: { label: string; amount: string; assetSymbol: string; approxUsdLabel: string }
  /** What the form showed under its amount card (Loop's Debt and Leverage), as rows above the health factor. */
  leadRows?: ActionMetricRow[]
  /**
   * The card between the title and the amount card (Borrow's collateral), at the configure screen's gap from it, so
   * Review reads title, collateral, amount, as Deposit and Loop read title, amount (M21).
   */
  contextCard?: ReactNode
}) {
  const { t } = useTranslation()
  const cancelledInWallet = useSyncExternalStore(subscribeWalletCancelled, walletCancelled, () => false)
  // The note belongs to this review only: leaving it clears it.
  useEffect(() => () => reportWalletCancelled(false), [])
  const networkCostLabel = useNetworkCostLabel(networkCost)
  // A preview that carries its own network cost (a swap quote's) keeps it.
  const summaryPreview =
    networkCostLabel !== undefined && preview.networkCostLabel === undefined ? { ...preview, networkCostLabel } : preview
  const amountDisplay = resolveActionAmountCardProps(preview)
  // A claim's total: Borrow's "Total fees" or Umbrella's "Claim total".
  const isClaimReview = preview.rateLabel === "Claim total" || preview.rateLabel === CLAIM_FEES_TOTAL_LABEL
  const riskShown = !isClaimReview && Boolean(preview.risk?.title && preview.risk.message)
  // The risk banner already surfaces warnings[0] for leveraged actions, so suppress the
  // duplicate "Note" row when it repeats the message the banner is showing.
  const noteWarning =
    preview.warnings[0] && !(riskShown && preview.warnings[0] === preview.risk?.message) ? preview.warnings[0] : null
  const sellCard = (
    <ActionAmountCard
      label={amountLabel ?? preview.amountTitle ?? "Amount"}
      amount={amountDisplay.amount}
      onAmountChange={() => undefined}
      approxUsdLabel={preview.amountUsdLabel}
      assetLabel={amountDisplay.assetLabel}
      assetSymbol={amountDisplay.assetSymbol}
      borrowSymbol={amountDisplay.borrowSymbol}
      unitLabel={preview.amountUnitLabel}
      readOnly
      variant={amountVariant}
    />
  )
  const amountCards = isClaimReview ? null : buy ? (
    // A swap's two sides, Sell then Buy with the arrow between, as Uniswap's "You're swapping" (C14).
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
    <div className="space-y-4" data-testid="action-review-stage">
      {/* The heading alone: no description line under it (C24). */}
      {!hideHeader ? (
        <div className="pb-1">
          <h2 className="text-ui-heading font-semibold tracking-[-0.03em] text-foreground sm:font-medium">{t(title)}</h2>
        </div>
      ) : null}

      {contextCard ? (
        // The configure screen's card stack gap (ActionPageShell's gap-2) between the collateral and the amount.
        <div className="flex flex-col gap-2" data-testid="action-review-context">
          {contextCard}
          {amountCards}
        </div>
      ) : (
        amountCards
      )}

      {leadRows && leadRows.length > 0 ? <ActionSummary rows={leadRows} /> : null}

      {/* The same summary as on the configure screen: the key rows and the fees, the rest under "Show more". */}
      <ActionSummary rows={isClaimReview ? claimSummaryRows(summaryPreview) : actionSummaryRows(summaryPreview)} />

      {riskShown ? (
        <ActionRiskBanner level={preview.risk!.level} title={preview.risk!.title!} message={preview.risk!.message!} />
      ) : null}

      {noteWarning ? (
        // A note is a sentence, not a figure: it sits under its label at the card's full width and wraps, where a
        // label-and-value row squeezed it beside "Note" and let it run past the card (SQ17).
        <ActionCard data-testid="action-review-note">
          <ActionInfoRow
            label="Note"
            // Plain text, not the animated figure: its inline-block span and the value cell never wrap, so the sentence ran past the card.
            value={<span className="block whitespace-normal">{noteWarning}</span>}
            className="flex-col items-start gap-1 [&>div:last-child]:w-full [&>div:last-child]:font-normal [&>div:last-child]:[overflow-wrap:anywhere]"
          />
        </ActionCard>
      ) : null}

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

      {cancelledInWallet ? (
        <p className="text-center text-[13px] text-muted-foreground" data-testid="action-review-cancelled">
          {t("Cancelled in wallet")}
        </p>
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
      />
    </div>
  )
}
