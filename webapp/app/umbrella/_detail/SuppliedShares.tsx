"use client"

import { ActionIcon } from "@/app/components/action-icon"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useUmbrella, type UmbrellaEntry } from "@/app/lib/umbrella/session"
import { Button } from "@/components/ui/button"
import { tokenAmount } from "./format"

/**
 * Aave V4 supply sitting in the wallet unstaked, with its Withdraw and Stake actions. It lives in the page body next to
 * the stake summary, not in the action column: the action card stands alone (Josue, 2 Dec 2026).
 */
export function UmbrellaSuppliedShares({ entries }: { entries: readonly UmbrellaEntry[] }) {
  const idle = entries.filter((entry) => entry.market && (entry.position?.idle ?? 0n) > 0n)
  if (idle.length === 0) return null
  return (
    <div className="space-y-3" data-testid="umbrella-supplied-shares-list">
      {idle.map((entry) => (
        <SuppliedShares key={entry.id} entry={entry} />
      ))}
    </div>
  )
}

export function SuppliedShares({ entry }: { entry: UmbrellaEntry }) {
  const { t } = useTranslation()
  const session = useUmbrella()
  const market = entry.market!
  const idle = entry.position?.idle ?? 0n
  if (!idle) return null
  const disabled = !session.account || session.busy
  return (
    <div className="rounded-radius-xl bg-field-bottom px-4 py-4" data-testid="umbrella-supplied-shares">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-[14px] text-muted-foreground">
          {t("Supplied, not staked")}
          <ActionMetricHelp
            text={t("Aave V4 supply in your wallet that is not staked. Stake it or withdraw it to your wallet.")}
            topic={t("Supplied, not staked")}
          />
        </span>
        <span className="text-[15px] font-semibold tabular-nums">
          {tokenAmount(idle, market.decimals, market.symbol)}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button
          size="sm"
          variant="brand-secondary"
          className="gap-2"
          disabled={disabled}
          onClick={() => void session.act(entry, "withdrawSupply", idle)}
        >
          <ActionIcon label="withdraw" />
          {t("Withdraw")}
        </Button>
        <Button
          size="sm"
          variant="brand"
          className="gap-2"
          disabled={disabled || !market.active || idle > (entry.position?.maxDeposit ?? 0n)}
          onClick={() => void session.act(entry, "stakeSupply", idle)}
        >
          <ActionIcon label="stake" />
          {t("Stake")}
        </Button>
      </div>
    </div>
  )
}
