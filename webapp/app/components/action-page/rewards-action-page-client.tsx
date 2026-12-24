"use client"

import { useActionStage } from "@/app/lib/action-system/use-action-stage"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import type { ActionPreviewUi, ActionStage, ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { getActionDescriptor } from "@/app/lib/action-system/contracts"
import { mapRewardsRedeemPreviewToActionUi } from "@/app/lib/action-system/adapters/rewards-preview-mapper"
import { mapBorrowSuccessToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { useActionClose } from "@/app/components/action-page/action-close"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { runActionSubmitFlow } from "@/app/lib/action-system/action-submit-runtime"
import { isSandboxPage, useIsSandbox } from "@/app/lib/network-mode/client"
import { dashboardHrefForProduct, successDashboardCtaLabel } from "@/app/lib/action-system/dashboard-routing"
import { isConfigureVisibleStage, isSubmittingStage } from "@/app/lib/action-system/stage-machine"
import { maxRedeemSteps, redeemPoints } from "@/app/lib/rewards/redeem-points"
import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatBpsValue, formatDisplayDate, formatPointsValue } from "@/app/lib/format"
import { reportActionFailure } from "@/app/lib/routers/wallet-steps"
import { parsePositiveActionAmount } from "@/app/lib/action-system/amount-input"
// A rate in the fee's own unit, a tenth of a bps: three 0.2 bps blocks are 0.6, not 0.6000000000000001.
import { roundBps } from "@/convex/lib/fees"

const DAY_MS = 86_400_000
const NO_USD = "\u00a0"
/** How long the Redeem field waits after the last key before it settles on whole blocks. */
const REDEEM_SNAP_MS = 800

/**
 * The page where points are spent on the temporary fee discount (`/actions/rewards/claim`), on the same stages as every
 * other action: configure, review, processing and the receipt. The amount is typed, in whole blocks of AVA, within the
 * wallet's points and the cap on the discount it may hold at once; Convex checks both again (S7-73).
 */
export function RewardsActionPageClient({ closeHref = "/rewards" }: { closeHref?: string }) {
  const descriptor = getActionDescriptor("rewards", "claim")
  const { t } = useTranslation()
  const router = useRouter()
  const closeAction = useActionClose(closeHref)
  const avana = useAvanaSessions()
  const { walletId } = avana
  const sandbox = useIsSandbox()
  // A Sandbox wallet's points follow its history: read before the session has restored it, the balance showed an
  // older figure and then moved (1,624, then 1,639 AVA, 23 Dec review), so it stays a skeleton until the session is in.
  const sessionReady = !sandbox || (avana.lend.positionsLoaded && avana.borrow.positionsLoaded)
  const loadedRewards = useWalletRewards(walletId)
  const rewards = sessionReady ? loadedRewards : undefined
  const [stage, setStage] = useActionStage<ActionStage>("configure")
  const [successUi, setSuccessUi] = useState<ActionSuccessUi | null>(null)
  const [reviewQuote, setReviewQuote] = useState<{ preview: ActionPreviewUi; steps: number } | null>(null)
  const [outcome, setOutcome] = useState<{ tone: "error" | "success"; title: string; message: string } | null>(null)
  const [isPending, setIsPending] = useState(false)
  const [amount, setAmount] = useState("")
  // The figure the field was settled from (150 typed, 100 kept): the note stays until the next key, or the change read
  // as silent once the field snapped (QA #57).
  const [snappedFrom, setSnappedFrom] = useState<number | null>(null)
  const typeAmount = useCallback((value: string) => {
    setSnappedFrom(null)
    setAmount(value)
  }, [])

  // What the wallet may redeem now: whole blocks, within its points and the cap on the discount it may hold at once.
  const limits = useMemo(() => {
    if (!rewards) return null
    const { redemption: rules, availablePoints } = rewards
    const heldBps = rewards.activeRedemptions.reduce((sum, r) => sum + r.bps, 0)
    const maxSteps = maxRedeemSteps(availablePoints, heldBps, rules)
    return { rules, availablePoints, maxSteps, atCap: maxRedeemSteps(Number.MAX_SAFE_INTEGER, heldBps, rules) }
  }, [rewards])

  const quote = useMemo(() => {
    const typed = parsePositiveActionAmount(amount)
    if (!limits || typed == null) return null
    const { rules, availablePoints, atCap } = limits
    // A typed amount between two blocks buys the lower one; the field takes that figure once it is left.
    const steps = Math.floor(typed / rules.pointsPerStep)
    const points = steps * rules.pointsPerStep
    const reason =
      atCap === 0
        ? "You already hold the largest discount allowed."
        : typed > availablePoints
          ? t("Not enough AVA")
          : steps < 1
            ? t("Min {n} AVA").replace("{n}", formatPointsValue(rules.pointsPerStep))
            : steps > atCap
              ? t("Max {value}").replace("{value}", `${formatPointsValue(atCap * rules.pointsPerStep)} AVA`)
              : null
    return {
      steps,
      points,
      bps: roundBps(steps * rules.bpsPerStep),
      endsAt: Date.now() + rules.days * DAY_MS,
      pointsLeft: Math.max(0, availablePoints - points),
      availablePoints,
      reason,
      // Between two blocks: said, not done silently ("150.5" became 100 with no word, 23 Dec review).
      rounded: reason == null && typed !== points,
    }
  }, [amount, limits, t])

  const fillSteps = useCallback(
    (steps: number) => typeAmount(limits && steps > 0 ? String(steps * limits.rules.pointsPerStep) : ""),
    [limits, typeAmount],
  )
  const snapToBlocks = useCallback(() => {
    if (!quote || quote.reason) return
    const typed = parsePositiveActionAmount(amount)
    if (typed == null || typed === quote.points) return
    setSnappedFrom(typed)
    setAmount(String(quote.points))
  }, [amount, quote])
  // Leaving the field settles it on the whole blocks the button redeems.
  const settleAmount = snapToBlocks
  // A pause in typing settles it too, so the field never reads 250 while the button redeems 200 (run 7): leaving the
  // field was the only trigger, and Enter or a click on the button kept the typed figure.
  useEffect(() => {
    if (!quote || quote.reason || parsePositiveActionAmount(amount) === quote.points) return
    const timer = setTimeout(snapToBlocks, REDEEM_SNAP_MS)
    return () => clearTimeout(timer)
  }, [amount, quote, snapToBlocks])

  const formatPoints = useCallback((n: number) => `${formatPointsValue(n)} AVA`, [])
  const formatBps = useCallback((n: number) => t("{bps} bps off").replace("{bps}", formatBpsValue(roundBps(n))), [t])
  // The app's one date format, as the receipt and the Rewards page show dates.
  const formatDate = formatDisplayDate

  // Said under the field, at its full width: the preview's warning is not drawn on the form, so 150 became 100 with no
  // word at all (QA #57). The dollar line beside the balance cut it off on a phone.
  const blocksNote =
    quote && limits && (quote.rounded || (quote.reason == null && snappedFrom != null))
      ? t("AVA redeems in blocks of {n}: {points} AVA")
          .replace("{n}", formatPointsValue(limits.rules.pointsPerStep))
          .replace("{points}", formatPointsValue(quote.points))
      : null

  const previewUi: ActionPreviewUi | null = useMemo(() => {
    if (!quote) return null
    return mapRewardsRedeemPreviewToActionUi({
      allowed: quote.reason == null,
      points: quote.points,
      labels: {
        points: formatPoints(quote.availablePoints),
        discount: formatBps(quote.bps),
        validUntil: formatDate(quote.endsAt),
        pointsLeft: formatPoints(quote.pointsLeft),
      },
      blockedReason: quote.reason,
      ...(blocksNote ? { warning: blocksNote } : {}),
    })
  }, [quote, formatPoints, formatBps, formatDate, blocksNote])

  const handleBack = useCallback(() => {
    if (stage === "review") {
      setStage("configure")
      setReviewQuote(null)
      setOutcome(null)
      return
    }
    closeAction()
  }, [closeAction, stage])

  const handlePrimary = useCallback(async () => {
    if (stage === "success") {
      router.push(successUi?.primaryCtaHref ?? dashboardHrefForProduct("rewards"))
      return
    }
    if (!quote || !previewUi) return
    if (stage === "configure") {
      if (!previewUi.allowed) return
      setReviewQuote({ preview: previewUi, steps: quote.steps })
      setStage("review")
      return
    }
    if (stage !== "review" || !reviewQuote?.preview.allowed) return

    setIsPending(true)
    setOutcome(null)
    try {
      const done = await runActionSubmitFlow({
        // A redemption moves nothing on chain: no wallet signature, so none of the simulated pacing.
        simulated: isSandboxPage(),
        onStage: setStage,
        execute: async () => {
          const result = await redeemPoints(reviewQuote.steps)
          if (!result.ok) throw new Error("redeem failed")
          return { receipt: { status: "success" as const, hash: null }, result }
        },
      })
      setSuccessUi({
        receiptRows: [{ id: "valid-until", label: "Valid until", value: formatDate(done.result.endsAt) }],
        ...mapBorrowSuccessToActionUi({
          title: `${descriptor.primaryVerb} successful`,
          receiptHash: null,
          metrics: reviewQuote.preview.metrics,
          href: dashboardHrefForProduct("rewards"),
          primaryCtaLabel: successDashboardCtaLabel("rewards"),
          // The discount as it was granted, which may differ from the quote's.
          preview: {
            ...reviewQuote.preview,
            rateValue: t("{bps} bps off").replace("{bps}", formatBpsValue(roundBps(done.result.bps))),
          },
          verb: descriptor.primaryVerb,
        }),
      })
      setStage("success")
    } catch {
      reportActionFailure("Could not redeem. Try again.")
      setStage("review")
    } finally {
      setIsPending(false)
    }
  }, [descriptor.primaryVerb, formatDate, previewUi, quote, reviewQuote, router, stage, successUi, t])

  const hideTitle = false

  return (
    <ActionPageShell
      title={descriptor.title}
      hideTitle={hideTitle}
      closeHref={closeHref}
      flowHeaderStage={stage}
    >
      {isSubmittingStage(stage) && reviewQuote ? (
        <ActionProcessingStage
          verb={descriptor.primaryVerb}
          preview={reviewQuote.preview}
          closeHref={closeHref}
          stage={stage}
        />
      ) : null}

      {stage === "review" && reviewQuote ? (
        <ActionReviewStage
          title="Review redemption"
          amountLabel={descriptor.primaryVerb}
          preview={reviewQuote.preview}
          primaryLabel={descriptor.primaryVerb}
          onPrimary={() => void handlePrimary()}
          onSecondary={handleBack}
        />
      ) : null}

      {stage === "success" && successUi ? <ActionSuccessStage success={successUi} closeHref={closeHref} /> : null}

      {isConfigureVisibleStage(stage) ? (
        // The form itself from the first paint, at 0: the points only bring the balance (S7-103).
        <div className="contents" onBlur={settleAmount}>
          <ActionConfigureStage
            stage={stage === "error" ? "configure" : stage}
            verb={descriptor.primaryVerb}
            amount={amount}
            onAmountChange={typeAmount}
            preview={previewUi}
            assetSymbol="AVA"
            // Points have no dollar value; the line keeps its height for the balance.
            amountUsdLabel={NO_USD}
            belowAmountSlot={
              blocksNote ? (
                <p data-testid="redeem-blocks-note" className="px-1 text-[13px] text-muted-foreground">
                  {blocksNote}
                </p>
              ) : undefined
            }
            showBalance
            balanceLabel="Redeemable"
            balanceValue={limits ? formatPointsValue(limits.availablePoints) : undefined}
            onMax={limits && limits.maxSteps > 0 ? () => fillSteps(limits.maxSteps) : undefined}
            onPercent={(fraction) => fillSteps(Math.floor((limits?.maxSteps ?? 0) * fraction))}
            onPrimary={() => void handlePrimary()}
            onSecondary={handleBack}
            secondaryHref={closeHref}
            isPending={isPending}
            outcome={outcome}
          />
        </div>
      ) : null}
    </ActionPageShell>
  )
}
