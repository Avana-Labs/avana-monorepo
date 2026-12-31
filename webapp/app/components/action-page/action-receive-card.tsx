"use client"

import { ActionTokenAmountRow } from "@/app/components/action-page/action-amount-card"
import { SwapStyleField } from "@/app/components/action-page/swap-style-field"
import { smallTokenFigure } from "@/app/lib/action-system/wallet-flow"
import { formatNumber } from "@/app/lib/currency/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/** The figure alone, as the token lines read it ("494.99", dust kept). */
const amountText = (amount: number) => smallTokenFigure(amount, "").trim()

/** Remove's review box: each pool token paid out, then its dollar value and the share of the position. */
export function ActionReceiveCard({
  tokens,
  sharePct,
  usdLabel,
  tone = "raised",
}: {
  tokens: ReadonlyArray<{ symbol: string; amount: number }>
  sharePct: number
  /** Left out when the value is unknown. */
  usdLabel?: string
  tone?: "raised" | "inset"
}) {
  const { t } = useTranslation()
  const shown = tokens.filter((token) => token.symbol && Number.isFinite(token.amount) && token.amount > 0)
  const share =
    sharePct >= 100
      ? t("all of your position")
      : t("{pct}% of your position").replace("{pct}", formatNumber(sharePct, { maximumFractionDigits: 2 }))
  return (
    <SwapStyleField label={t("You receive")} tone={tone} data-testid="action-receive-card">
      {shown.map((token, index) => (
        <ActionTokenAmountRow
          key={token.symbol}
          amount={amountText(token.amount)}
          symbol={token.symbol}
          className={index === 0 ? "mt-1.5" : "mt-1"}
        />
      ))}
      <div className="mt-1 truncate text-[13px] text-muted-foreground" data-testid="action-receive-share">
        {usdLabel ? `${usdLabel} · ${share}` : share}
      </div>
    </SwapStyleField>
  )
}
