"use client"

import Link from "next/link"
import type { ActionPreviewUi, ActionStage } from "@/app/lib/action-system/contracts"
import { ActionCard } from "@/app/components/action-page/action-metrics"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { ProcessingNarration } from "@/app/components/action-page/processing-narration"
import { ActionWalletSteps } from "@/app/components/action-page/action-wallet-steps"
import { getProcessingTitle } from "@/app/lib/action-system/action-page-labels"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"

export function ActionProcessingStage({
  verb,
  preview,
  closeHref,
  onClose,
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
  void stage
  // The amount's last word names the token, unless it is not one: Remove's "25%" drew a grey "25%" circle (B1z2).
  const lastWord = preview?.amountLabel.split(" ").slice(-1)[0] ?? ""
  const symbol = /^[A-Za-z][A-Za-z0-9.-]*$/.test(lastWord) ? lastWord : (preview?.assetSymbol ?? "Asset")
  // An LP pair's action (a Loop, a pledge) shows the pair's two icons, as its receipt does. Its amount is in dollars,
  // and the circle drew "$1." from it (M19).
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
            // On a chain the lines follow the real wallet and block (B1m); the Sandbox has no wallet and plays its own.
            waiting={!sandbox}
          />
        </div>
      </ActionCard>

      {/* The wallet's own prompts (approvals, signatures, the transaction), marked as each one happens. */}
      <ActionWalletSteps steps={preview?.walletSteps} actionLabel={verb} live />

      {closeHref ? (
        <Link
          href={closeHref}
          className="flex h-12 w-full items-center justify-center rounded-full border border-border bg-surface-raised text-[15px] font-medium text-foreground transition-colors hover:bg-surface-hover"
        >
          {t("Keep running")}
        </Link>
      ) : (
        <button
          type="button"
          onClick={onClose}
          className="h-12 w-full rounded-full border border-border bg-surface-raised text-[15px] font-medium text-foreground transition-colors hover:bg-surface-hover"
        >
          {t("Keep running")}
        </button>
      )}
    </div>
  )
}
