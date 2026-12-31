"use client"

import type { ReactNode } from "react"
import { ActionConfigureAmountSection } from "@/app/components/action-page/action-configure-stage"
import { groupDecimalInput, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import { formatActionInputAmount, formatActionUsd } from "@/app/lib/action-system/formatters"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatTokenAmount } from "@/app/lib/format"
import { isStableSymbol } from "@/app/lib/tokens/stable-symbols"

/** The debt in its token at the amount fields' precision: two decimals for a stablecoin, about a cent's worth for any other token (six for ETH). */
export function loopDebtTokenAmount(debtUsd: number, debtPriceUsd: number | null, debtSymbol: string): string | null {
  if (debtPriceUsd == null || !(debtPriceUsd > 0)) return null
  return formatActionInputAmount(
    Math.max(0, debtUsd / debtPriceUsd),
    isStableSymbol(debtSymbol) ? 2 : tokenInputDecimals(debtPriceUsd),
  )
}

export type LoopDebtRepayInput = {
  amount: string
  amountUsd: number
  onAmountChange: (value: string) => void
  onMax: () => void
  readOnly?: boolean
  /** The line under the field: what the chain's quote repays, in place of the typed amount's value. */
  usdLabel?: string
  /** That quote is still being read. */
  usdPending?: boolean
}

/** Deleverage makes the card its input (`repay`): the debt to repay, with the current debt as the Max shortcut. */
export function LoopDebtCard({
  debtSymbol,
  debtUsd,
  debtPriceUsd,
  leverage: _leverage,
  currentDebt = false,
  footer,
  repay,
  empty = false,
}: {
  debtSymbol: string
  debtUsd: number
  debtPriceUsd: number | null
  leverage?: number
  leverageBefore?: number
  currentDebt?: boolean
  footer?: ReactNode
  repay?: LoopDebtRepayInput
  empty?: boolean
}) {
  const { t } = useTranslation()
  const tokenAmount = loopDebtTokenAmount(debtUsd, debtPriceUsd, debtSymbol)
  const priced = tokenAmount != null
  const usd = formatActionUsd(Math.max(0, debtUsd), { exact: true })

  if (repay) {
    // The field takes the debt token; without its price it takes USD, so the unit always matches the figure.
    const owed = tokenAmount ?? formatActionInputAmount(Math.max(0, debtUsd), 2)
    return (
      <div data-testid="loop-debt-card">
        <ActionConfigureAmountSection
          verb="Debt"
          inputLabel={t("Debt to repay")}
          amount={repay.amount}
          onAmountChange={repay.onAmountChange}
          amountUsdLabel={repay.usdLabel ?? formatActionUsd(repay.amountUsd, { exact: true })}
          amountUsdLoading={repay.usdPending}
          preview={null}
          assetSymbol={debtSymbol}
          assetLabel={debtSymbol}
          amountUnitLabel={priced ? undefined : "USD"}
          amountVariant="inset"
          amountReadOnly={repay.readOnly}
          showBalance
          balanceLabel="Current debt"
          balanceValue={groupDecimalInput(owed)}
          onMax={repay.readOnly ? undefined : repay.onMax}
          amountFooter={footer}
        />
      </div>
    )
  }

  // The figure in the app's token format ("9.66", "10,025.80"), as every other screen shows a token amount. No debt
  // yet is the empty box, the same "0" as the Collateral field beside it, never "0.00".
  const blank = empty || !(debtUsd > 0)
  const fieldAmount = blank ? "" : priced ? formatTokenAmount(debtUsd / debtPriceUsd!) : "—"
  const usdLabel = blank
    ? formatActionUsd(0, { exact: true })
    : !priced && currentDebt
      ? `${t("Current debt")}: ${usd}`
      : usd
  return (
    <div data-testid="loop-debt-card">
      <ActionConfigureAmountSection
        verb="Debt"
        inputLabel="Debt"
        amount={fieldAmount}
        displayAmount={fieldAmount}
        onAmountChange={() => undefined}
        amountUsdLabel={usdLabel}
        preview={null}
        assetSymbol={debtSymbol}
        assetLabel={debtSymbol}
        amountReadOnly
        amountVariant="inset"
        showBalance={false}
        amountFooter={footer}
      />
    </div>
  )
}
