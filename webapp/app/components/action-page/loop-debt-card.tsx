"use client"

import { formatMultiple } from "@/app/lib/format"
import type { ReactNode } from "react"
import { ActionConfigureAmountSection } from "@/app/components/action-page/action-configure-stage"
import { groupDecimalInput, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import { formatActionInputAmount, formatActionUsd } from "@/app/lib/action-system/formatters"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { isStableSymbol } from "@/app/lib/tokens/stable-symbols"

/**
 * The debt in its token at the amount fields' precision (M17): two decimals for a stablecoin, about a cent's worth for
 * any other token (six for ETH). It read "99.989495 USDT". Null without the token's price. The card and Review use it.
 */
export function loopDebtTokenAmount(debtUsd: number, debtPriceUsd: number | null, debtSymbol: string): string | null {
  if (debtPriceUsd == null || !(debtPriceUsd > 0)) return null
  return formatActionInputAmount(
    Math.max(0, debtUsd / debtPriceUsd),
    isStableSymbol(debtSymbol) ? 2 : tokenInputDecimals(debtPriceUsd),
  )
}

/** Deleverage's input on the debt card: the debt to repay, in the debt token (USD when it has no price). */
export type LoopDebtRepayInput = {
  amount: string
  /** The typed amount in USD. */
  amountUsd: number
  onAmountChange: (value: string) => void
  onMax: () => void
  /** No position to repay yet (still loading, or none): the same card, read-only, so the tab keeps its shape. */
  readOnly?: boolean
}

/**
 * The second card of every Loop tab, under the pledged pair: the debt the loop carries in the market's
 * debt token, as the Borrow asset sidebar shows its borrow under the collateral. Loop shows the debt
 * after the quoted loop, Close the current debt; the line under it states the position's current
 * leverage. Deleverage makes the card its input (`repay`): the debt to repay, with the current debt as
 * the Max shortcut. On a Loop market page the debt token is the market's own, so the pill is fixed;
 * `footer` carries the debt-asset choice where there is one.
 */
export function LoopDebtCard({
  debtSymbol,
  debtUsd,
  debtPriceUsd,
  leverage,
  leverageBefore,
  currentDebt = false,
  footer,
  repay,
  empty = false,
  debtBeforeUsd,
}: {
  debtSymbol: string
  debtUsd: number
  debtPriceUsd: number | null
  /** The position's current leverage; omitted without a position. */
  leverage?: number
  /** The leverage before the action: when it differs, the card reads "before → after". */
  leverageBefore?: number
  /** The card shows the debt the position carries now (not a projection). */
  currentDebt?: boolean
  footer?: ReactNode
  repay?: LoopDebtRepayInput
  /** The neutral state: nothing picked yet, so the field is empty (placeholder 0) like every other amount. */
  empty?: boolean
  /** The debt the position carries now, for a "now → after" line under a quoted change. */
  debtBeforeUsd?: number
}) {
  const { t } = useTranslation()
  const tokenAmount = loopDebtTokenAmount(debtUsd, debtPriceUsd, debtSymbol)
  const priced = tokenAmount != null
  const showLeverage = leverage != null && Number.isFinite(leverage)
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
          amountUsdLabel={formatActionUsd(repay.amountUsd, { exact: true })}
          preview={null}
          assetSymbol={debtSymbol}
          assetLabel={debtSymbol}
          amountUnitLabel={priced ? undefined : "USD"}
          amountVariant="inset"
          amountReadOnly={repay.readOnly}
          showBalance
          balanceLabel="Current debt"
          // Grouped as every amount in the app: it read "Current debt: 59747.93" (SQ25).
          balanceValue={groupDecimalInput(owed)}
          onMax={repay.readOnly ? undefined : repay.onMax}
          amountFooter={footer}
        />
      </div>
    )
  }

  // Without the token's price the quantity is unknown: the field says so instead of a misleading "0", and the
  // line under it names the USD figure it states.
  const fieldAmount = empty ? "" : (tokenAmount ?? (debtUsd > 0 ? "—" : "0"))
  const before = debtBeforeUsd != null && debtBeforeUsd > 0 ? formatActionUsd(debtBeforeUsd, { exact: true }) : null
  const usdLabel = empty
    ? formatActionUsd(0, { exact: true })
    : !priced && currentDebt && debtUsd > 0
      ? `${t("Current debt")}: ${usd}`
      : before && before !== usd
        ? `${before} → ${usd}`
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
        showBalance={showLeverage}
        balanceLabel={showLeverage ? "Leverage" : undefined}
        balanceValue={
          showLeverage
            ? leverageBefore != null &&
              Number.isFinite(leverageBefore) &&
              leverageBefore.toFixed(2) !== leverage.toFixed(2)
              ? `${formatMultiple(leverageBefore)} → ${formatMultiple(leverage)}`
              : formatMultiple(leverage)
            : undefined
        }
        amountFooter={footer}
      />
    </div>
  )
}
