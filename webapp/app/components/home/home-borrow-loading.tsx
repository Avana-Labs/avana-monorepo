"use client"

import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { RestingCostLine, restingCostAction } from "@/app/components/action-page/action-cost-line"
import { ActionLeverageRuler } from "@/app/components/action-page/action-leverage-ruler"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import { usePendingAmount, usePendingAmountKey, writePendingAmount } from "@/app/components/action-page/pending-amount"
import { SwapStyleFieldStack } from "@/app/components/action-page/swap-style-field"
import { HomeActionContextBar } from "@/app/components/home/home-action-context-bar"
import { getActionDescriptor } from "@/app/lib/action-system/contracts"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess, useTransactAccessCta } from "@/app/lib/transact-access"

export type HomeBorrowLoadingKind = "borrow" | "repay" | "claim" | "remove"

function noop() {}

/** A Trade tab's form before its code or data arrives, drawn as the loaded form stands with no pool picked: Collateral, then the amount (Borrow, Repay), the share slider (Remove) or nothing (Collect), the button and the cost line, so a tab opens at its full height. */
export function HomeBorrowLoadingPanel({ kind }: { kind: HomeBorrowLoadingKind }) {
  const { t } = useTranslation()
  const zeroUsd = useCurrency().exact(0)
  const verb = getActionDescriptor("borrow", kind).primaryVerb
  const key = usePendingAmountKey(verb)
  const amount = usePendingAmount(key)
  const access = useTransactAccessCta()
  const guest = useTransactAccess() === "guest"
  // Borrow, Collect and Remove open with no pool picked; Repay opens on a lone debt, so its wait asks for an amount.
  const reason = kind === "repay" ? null : "Select pool"

  return (
    <div
      {...(guest ? {} : { role: "status", "aria-live": "polite" as const, "aria-busy": true })}
      className="flex flex-col gap-1"
      data-testid="action-session-loading"
      data-kind={kind}
    >
      <SwapStyleFieldStack>
        <HomeActionContextBar pool={null} onOpenPool={noop} variant="inset" workspace />
        {kind === "remove" ? (
          <ActionLeverageRuler value="" onChange={noop} min={0} max={100} step={1} label="Remove" valueSuffix="%" variant="field" />
        ) : kind === "claim" ? null : (
          <ActionAmountCard
            label={verb}
            amount={amount}
            onAmountChange={(value) => writePendingAmount(key, value)}
            approxUsdLabel={zeroUsd}
            assetLabel="Asset"
            variant="inset"
            pendingSource
          />
        )}
      </SwapStyleFieldStack>
      <ActionMainButton
        state={
          access.label
            ? { kind: "step", label: access.label, href: access.href, onClick: access.onClick }
            : reason
              ? { kind: "blocked", reason }
              : { kind: "input" }
        }
      />
      <RestingCostLine action={restingCostAction("borrow", kind)} />
      {guest ? null : <span className="sr-only">{t("Loading wallet position")}</span>}
    </div>
  )
}
