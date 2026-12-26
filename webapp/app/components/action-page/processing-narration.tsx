"use client"

import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react"
import { ExternalLink, LoaderCircle } from "@/app/components/icons"
import { chainExplorerBase, explorerTxUrl } from "@/app/lib/activity/explorer"
import { actionTransactionHashes, subscribeActionTransactions } from "@/app/lib/action-system/action-transactions"
import { actionVerbLabel } from "@/app/lib/action-system/main-button"
import {
  type ChainProgress,
  chainProgress,
  resetChainProgress,
  subscribeChainProgress,
  subscribeWalletStepProgress,
  walletStepProgress,
  type WalletStep,
} from "@/app/lib/routers/wallet-steps"
import { processingSteps, type ProcessingStep } from "@/app/components/action-page/processing-steps"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { DrawnCheck } from "@/app/components/motion/drawn-check"

function useChainProgress(): ChainProgress {
  return useSyncExternalStore(subscribeChainProgress, chainProgress, chainProgress)
}

/** The action's steps and where each stands, from the review's plan, the wallet's reports and the chain. */
export function useProcessingSteps(planned: readonly WalletStep[] | undefined, simulated: boolean): ProcessingStep[] {
  // The plan the card opened with stays: a preview read again mid-action never drops or adds a row.
  const [kept, setKept] = useState(planned)
  if (!kept?.length && planned?.length) setKept(planned)
  const steps = kept?.length ? kept : planned
  const all = useSyncExternalStore(subscribeWalletStepProgress, walletStepProgress, walletStepProgress)
  // Reports left from an earlier action that nothing cleared are not this action's.
  const [earlier] = useState(() => walletStepProgress())
  const log = earlier.length > 0 && all[0] === earlier[0] ? all.slice(earlier.length) : all
  const hashes = useSyncExternalStore(subscribeActionTransactions, actionTransactionHashes, actionTransactionHashes)
  const progress = useChainProgress()
  const mined = progress.block != null ? (progress.hash ?? null) : null
  return useMemo(
    () => processingSteps({ planned: steps, log: simulated ? [] : log, hashes: simulated ? [] : hashes, mined, simulated }),
    [steps, log, hashes, mined, simulated],
  )
}

const STATE_LABEL: Record<ProcessingStep["state"], string> = {
  waiting: "Waiting",
  wallet: "Confirm in wallet",
  confirming: "Confirming",
  done: "Done",
}

function stepLabel(step: ProcessingStep, actionLabel: string, t: (key: string) => string): string {
  const named = (key: string, fallback: string) => (step.symbol ? t(key).replace("{symbol}", step.symbol) : t(fallback))
  switch (step.kind) {
    case "reset":
      return named("Reset {symbol}", "Reset approval")
    case "approve":
      return step.purpose === "nft" ? t("Approve LP") : step.purpose === "manager" ? t("Allow Avana") : named("Approve {symbol}", "Approve token")
    case "permit":
      return named("Approve {symbol}", "Approve token")
    case "signature":
      return step.purpose === "manager" ? t("Allow Avana") : step.purpose === "nft" ? t("Approve LP") : t("Sign transfer")
    case "transaction":
      if (step.purpose === "pledge") return t("Pledge")
      if (step.purpose === "wrap") return t("Wrap ETH")
      return step.extra ? t("Next transaction") : actionLabel
  }
}

function StepIcon({ state }: { state: ProcessingStep["state"] }) {
  if (state === "done") {
    return (
      <span className="check-pop inline-flex" data-checked="true">
        <DrawnCheck drawn drawIn className="size-4 shrink-0 text-brand" />
      </span>
    )
  }
  if (state === "waiting") return <span aria-hidden className="mx-[3px] size-2.5 shrink-0 rounded-full border border-border" />
  return <LoaderCircle className="size-4 shrink-0 animate-spin text-brand motion-reduce:animate-none" aria-hidden />
}

/**
 * The processing card's step list: every step of the action from the start (Approve USDC, Pledge…), one line each,
 * so the card keeps its height while each step moves from Waiting to Confirm in wallet, Confirming and Done.
 */
export function ProcessingNarration({
  verb,
  amountLabel,
  steps,
}: {
  verb: string
  amountLabel?: string | null
  steps: readonly ProcessingStep[]
}) {
  const { t } = useTranslation()
  useLayoutEffect(() => resetChainProgress(), [])
  const progress = useChainProgress()
  const explorerBase = progress.chainId ? chainExplorerBase(progress.chainId, undefined) : null
  const actionLabel = actionVerbLabel(t(verb), amountLabel)

  return (
    <ol data-testid="processing-narration" aria-live="polite" className="space-y-3 border-t border-border pt-4">
      {steps.map((step, index) => {
        const href = explorerBase && step.hash ? explorerTxUrl(explorerBase, step.hash) : null
        const active = step.state === "wallet" || step.state === "confirming"
        return (
          <li
            key={index}
            data-testid="processing-step"
            data-state={step.state}
            className={cn(
              "flex h-5 min-w-0 items-center gap-2.5 text-[14px]",
              active ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            <StepIcon state={step.state} />
            <span className="min-w-0 flex-1 truncate">{stepLabel(step, actionLabel, t)}</span>
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 text-[12px] font-normal text-muted-foreground hover:text-foreground"
              >
                {t(STATE_LABEL[step.state])}
                <ExternalLink className="size-3" />
              </a>
            ) : (
              <span className="shrink-0 text-[12px] font-normal text-muted-foreground">{t(STATE_LABEL[step.state])}</span>
            )}
          </li>
        )
      })}
    </ol>
  )
}
