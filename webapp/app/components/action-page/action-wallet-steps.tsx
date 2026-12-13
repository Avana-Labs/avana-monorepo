"use client"

import { useEffect, useSyncExternalStore } from "react"
import { Check, LoaderCircle } from "@/app/components/icons"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { atomicBatching, refreshAtomicBatching, subscribeAtomicBatching } from "@/app/lib/routers/atomic-batch"
import {
  batchedWalletSteps,
  hasExtraWalletSteps,
  subscribeWalletStepProgress,
  walletStepProgress,
  walletStepStatuses,
  type WalletStep,
  type WalletStepStatus,
} from "@/app/lib/routers/wallet-steps"
import { cn } from "@/lib/utils"
import { ACTION_INSET_CLASS } from "@/app/components/action-page/action-surface-tokens"

type Translate = (key: string) => string

export const ONE_TIME_TOOLTIP = "Tokens need this once per wallet. Later actions skip it."

/** The prefix and text of one wallet prompt, e.g. "One-time setup" · "Reset USDT allowance". */
export function walletStepLabel(step: WalletStep, actionLabel: string, t: Translate): { prefix: string; text: string } {
  // A token without a known symbol is named by its short address.
  const symbol = step.symbol ?? (step.token ? `${step.token.slice(0, 6)}…${step.token.slice(-4)}` : "")
  switch (step.kind) {
    case "reset":
      return { prefix: t("One-time setup"), text: t("Reset {symbol} allowance").replace("{symbol}", symbol) }
    case "approve":
      if (step.oneTime) return { prefix: t("One-time setup"), text: t("Allow {symbol} for Permit2").replace("{symbol}", symbol) }
      return {
        prefix: t("Approve"),
        text: step.purpose === "nft" ? t("Your LP position") : t("{symbol} for this action").replace("{symbol}", symbol),
      }
    case "permit":
      return { prefix: t("Sign"), text: t("Authorise this transfer (no gas)") }
    case "signature":
      return {
        prefix: t("Sign"),
        text:
          step.purpose === "manager"
            ? t("Authorise Avana on this market (no gas)")
            : step.purpose === "nft"
              ? t("Authorise moving your LP position (no gas)")
              : t("Authorise this transfer (no gas)"),
      }
    case "transaction":
      if (step.batched) return { prefix: "", text: t("Confirm in wallet") }
      return { prefix: t("Confirm"), text: t(actionLabel) }
  }
}

const NO_PROGRESS: readonly never[] = []

function useWalletStepProgress(live: boolean) {
  return useSyncExternalStore(
    subscribeWalletStepProgress,
    () => (live ? walletStepProgress() : NO_PROGRESS),
    () => NO_PROGRESS,
  )
}

/** Whether the connected wallet sends atomic batches, asked again whenever a plan has setup steps to fold. */
function useAtomicBatching(hasSetup: boolean) {
  useEffect(() => {
    if (hasSetup) void refreshAtomicBatching()
  }, [hasSetup])
  return useSyncExternalStore(subscribeAtomicBatching, atomicBatching, () => false)
}

function StatusIcon({ status }: { status: WalletStepStatus }) {
  if (status === "done") return <Check className="size-4 shrink-0 text-emerald-500" aria-hidden />
  if (status === "waiting")
    return <LoaderCircle className="size-4 shrink-0 animate-spin text-violet-400 motion-reduce:animate-none" aria-hidden />
  return <span className="size-4 shrink-0 rounded-full border border-border" aria-hidden />
}

const STATUS_LABEL: Record<WalletStepStatus, string> = {
  pending: "Pending",
  waiting: "Waiting for wallet",
  done: "Done",
}

/**
 * The wallet prompts of a router action, one line each in order. On the review it lists what the wallet will ask
 * for; with `live`, during execution, it marks each prompt pending, waiting for the wallet, or done. A wallet that
 * sends atomic batches gets one line, "Confirm in wallet", for the whole plan. Renders nothing when the plan is only
 * the router transaction.
 */
export function ActionWalletSteps({
  steps,
  actionLabel,
  live = false,
}: {
  steps: readonly WalletStep[] | null | undefined
  actionLabel: string
  live?: boolean
}) {
  const { t } = useTranslation()
  const progress = useWalletStepProgress(live)
  const hasSetup = hasExtraWalletSteps(steps)
  const batches = useAtomicBatching(hasSetup)
  if (!steps || !hasSetup) return null
  const shown = batches ? batchedWalletSteps(steps) : steps
  const statuses = live ? walletStepStatuses(shown, progress) : null

  return (
    // Plain lines under a thin divider, as the summary above them (A12): no filled box on the review.
    <div className="border-t border-border/70 pt-1" data-testid="action-wallet-steps">
      <div className={cn(ACTION_INSET_CLASS, "pb-1 pt-3.5 text-[14px] text-muted-foreground")}>{t("Wallet steps")}</div>
      {/* The number is drawn once, by the span: no list marker as well ("1. 1Confirm in wallet", B2). */}
      <ol className="list-none pb-2 pl-0">
        {shown.map((step, index) => {
          const { prefix, text } = walletStepLabel(step, actionLabel, t)
          const status = statuses?.[index]
          return (
            <li
              key={`${step.kind}-${step.token ?? ""}-${index}`}
              data-testid="action-wallet-step"
              data-status={status ?? "planned"}
              className={cn(
                "flex items-center gap-2.5 py-2 text-[14px]",
                ACTION_INSET_CLASS,
                status === "done" ? "text-muted-foreground" : "text-foreground",
                status === "waiting" && "font-medium",
              )}
            >
              {status ? (
                <StatusIcon status={status} />
              ) : shown.length > 1 ? (
                <span className="w-4 shrink-0 text-center text-[12px] tabular-nums text-muted-foreground">{index + 1}</span>
              ) : null}
              <span className="min-w-0 flex-1">
                {prefix ? (
                  <>
                    <span className="text-muted-foreground">{prefix}</span>
                    <span className="text-muted-foreground"> · </span>
                  </>
                ) : null}
                <span>{text}</span>
              </span>
              {step.oneTime ? (
                <span className="flex shrink-0 items-center gap-1">
                  <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {t("One-time")}
                  </span>
                  <ActionMetricHelp text={ONE_TIME_TOOLTIP} topic="One-time" />
                </span>
              ) : null}
              {status === "waiting" ? (
                <span className="shrink-0 text-[12px] text-brand">{t(STATUS_LABEL.waiting)}</span>
              ) : status ? (
                <span className="sr-only">{t(STATUS_LABEL[status])}</span>
              ) : null}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
