"use client"

import type { ActionPreviewUi, ActionStage } from "@/app/lib/action-system/contracts"
import { ActionCard } from "@/app/components/action-page/action-metrics"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { ProcessingNarration, useProcessingSteps } from "@/app/components/action-page/processing-narration"
import { processingButtonLabel } from "@/app/components/action-page/processing-steps"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import { getProcessingTitle } from "@/app/lib/action-system/action-page-labels"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"

export function ActionProcessingStage({
  verb,
  preview,
  stage = "processing",
}: {
  verb: string
  preview: ActionPreviewUi | null
  closeHref?: string
  onClose?: () => void
  stage?: ActionStage
}) {
  const { t } = useTranslation()
  const sandbox = useNetworkMode() === "sandbox"
  // The Sandbox has no wallet: one step, the action itself.
  const steps = useProcessingSteps(sandbox ? undefined : preview?.walletSteps, sandbox)
  void stage
  const lastWord = preview?.amountLabel.split(" ").slice(-1)[0] ?? ""
  const symbol = /^[A-Za-z][A-Za-z0-9.-]*$/.test(lastWord) ? lastWord : (preview?.assetSymbol ?? "Asset")
  const pair =
    preview?.assetSymbol && preview.borrowSymbol ? { first: preview.assetSymbol, second: preview.borrowSymbol } : null

  return (
    <div className="space-y-4" data-testid="action-processing-stage">
      <ActionCard className="overflow-hidden">
        <div className="relative px-4 pb-4 pt-4">
          <div className="flex flex-col items-center py-6 text-center">
            {pair ? (
              <ActionTokenPairIcon collateralSymbol={pair.first} borrowSymbol={pair.second} size="md" />
            ) : (
              <ActionTokenIcon symbol={symbol} className="size-14" />
            )}
            <h2 className="sr-only">{t(getProcessingTitle(verb, lastWord || symbol))}</h2>
          </div>
          {/* Every step of the action, listed from the start; each follows the wallet and the chain. */}
          <ProcessingNarration verb={verb} amountLabel={preview?.amountLabel} steps={steps} />
        </div>
      </ActionCard>

      {/* The button says whose turn it is: the wallet's, the chain's, then the balances. */}
      <ActionMainButton state={{ kind: "working", label: processingButtonLabel(steps) }} />
    </div>
  )
}
