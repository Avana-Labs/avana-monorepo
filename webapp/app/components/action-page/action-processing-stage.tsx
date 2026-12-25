"use client"

import type { ActionPreviewUi, ActionStage } from "@/app/lib/action-system/contracts"
import { ActionCard } from "@/app/components/action-page/action-metrics"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { ProcessingNarration, useActionSigned } from "@/app/components/action-page/processing-narration"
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
  const signed = useActionSigned()
  void stage
  const lastWord = preview?.amountLabel.split(" ").slice(-1)[0] ?? ""
  const symbol = /^[A-Za-z][A-Za-z0-9.-]*$/.test(lastWord) ? lastWord : (preview?.assetSymbol ?? "Asset")
  const pair =
    preview?.assetSymbol && preview.borrowSymbol ? { first: preview.assetSymbol, second: preview.borrowSymbol } : null

  return (
    <div className="space-y-4" data-testid="action-processing-stage">
      <ActionCard className="overflow-hidden">
        <div className="relative px-4 pb-2 pt-4">
          {/* No status badge or visible title in the card: the narration below says what is happening. */}
          <div className="flex flex-col items-center py-6 text-center">
            {pair ? (
              <ActionTokenPairIcon collateralSymbol={pair.first} borrowSymbol={pair.second} size="md" />
            ) : (
              <ActionTokenIcon symbol={symbol} className="size-14" />
            )}
            <h2 className="sr-only">
              {t(getProcessingTitle(verb, lastWord || symbol))}
            </h2>
          </div>

          {/* The ProcessingNarration animation above already narrates each step per verb;
              a second executionSteps list here (e.g. "Confirm in wallet" / "Submit") was
              redundant across every action, so it's intentionally not rendered. */}
          <ProcessingNarration
            verb={verb}
            waiting={!sandbox}
          />
        </div>
      </ActionCard>

      {/* One pending screen for every action, the swap's (#14, #23): no second "Wallet steps" list, and the button
          says what is happening instead of "Keep running". The page's close button still leaves it running. */}
      {/* Once the wallet has signed, the button says what is running ("Depositing…"), no longer "Confirm in wallet". */}
      <ActionMainButton
        state={{
          kind: "working",
          label: sandbox ? undefined : signed ? `${t(getProcessingTitle(verb, "").trim())}…` : "Confirm in wallet",
        }}
      />
    </div>
  )
}
