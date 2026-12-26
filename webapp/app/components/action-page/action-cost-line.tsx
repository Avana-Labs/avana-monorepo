"use client"

import { type ReactNode } from "react"
import { FuelStation } from "@/app/components/icons"
import { ACTION_INSET_CLASS } from "@/app/components/action-page/action-surface-tokens"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { NETWORK_COST_UNAVAILABLE, useNetworkCostLabel, type NetworkCostAction } from "@/app/lib/action-system/network-cost"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/** A cost label's dollar part and the ETH beside it ("~ $0.42 · 0.0003 ETH"). */
export function splitCostLabel(cost: string): { usd: string; eth: string | null } {
  const at = cost.indexOf(" · ")
  return at < 0 ? { usd: cost, eth: null } : { usd: cost.slice(0, at), eth: cost.slice(at + 3) }
}

/**
 * The one line under an action's button: a swap-like action's conversion ("1 ETH = 1,464.26 USDC") first, then the
 * Avana fee and the gas. It never wraps: the ETH beside the gas drops when the line is narrow, and the conversion
 * truncates last, so the fee and the gas always show.
 */
export function ActionCostLine({
  conversion,
  fee,
  cost,
}: {
  conversion?: string | null
  fee?: string | null
  cost?: string | null
}) {
  const { t } = useTranslation()
  const shownFee = fee && fee !== "—" ? (fee.match(/\(([^()]*\$[^()]*)\)\s*$/)?.[1] ?? fee) : null
  const shownCost = cost && cost !== "—" && cost !== NETWORK_COST_UNAVAILABLE ? splitCostLabel(cost) : null
  if (!conversion && !shownFee && !shownCost) return null
  const parts: { key: string; node: ReactNode; shrinks: boolean }[] = []
  if (conversion) parts.push({ key: "rate", node: <span className="min-w-0 truncate">{conversion}</span>, shrinks: true })
  if (shownFee) {
    parts.push({
      key: "fee",
      node: (
        <span className="whitespace-nowrap">
          <span className="text-muted-foreground">{t("Avana fee")}</span> {shownFee}
        </span>
      ),
      shrinks: false,
    })
  }
  if (shownCost) {
    parts.push({
      key: "cost",
      node: (
        <span className="inline-flex min-w-0 items-center gap-1 whitespace-nowrap text-muted-foreground" title={t("Network cost")}>
          <FuelStation aria-hidden className="size-3.5 shrink-0" />
          <span className="shrink-0">{shownCost.usd}</span>
          {shownCost.eth ? (
            <span
              className={cn(
                "min-w-0 truncate",
                conversion ? "[@container(max-width:439.9px)]:hidden" : "[@container(max-width:299.9px)]:hidden",
              )}
            >
              · {shownCost.eth}
            </span>
          ) : null}
        </span>
      ),
      shrinks: false,
    })
  }
  return (
    <span className="block min-w-0 overflow-hidden" style={{ containerType: "inline-size" }} data-testid="action-details-closed">
      {/* Each part brings its own dot, drawn in the gap before it. */}
      <span className="-ms-4 flex min-w-0 flex-nowrap items-center">
        {parts.map((part, index) => (
          <span key={part.key} className={cn("relative flex min-w-0 ps-4", part.shrinks ? "shrink" : "shrink-0")}>
            {index > 0 ? <span aria-hidden className="absolute start-0 w-4 text-center text-muted-foreground">·</span> : null}
            {part.node}
          </span>
        ))}
      </span>
    </span>
  )
}

/** The gas each action's form states before an amount, as the forms pass it to their configure step. */
const RESTING_COST: Partial<Record<ActionProduct, Partial<Record<ActionKind, NetworkCostAction>>>> = {
  borrow: { borrow: "borrow", repay: "borrow-repay", supply: "borrow-pledge", remove: "borrow-remove", claim: "borrow-claim" },
  loop: { loop: "loop-open", deleverage: "loop-deleverage", close: "loop-close" },
  lend: { deposit: "lend-deposit", withdraw: "lend-withdraw" },
}

export function restingCostAction(product: ActionProduct, kind: ActionKind): NetworkCostAction | null {
  return RESTING_COST[product]?.[kind] ?? null
}

/** The cost line as a form shows it under its button before any amount (ActionConfigureStage): the fee at $0.00 and the action's gas, in the same 20px slot, so a waiting form has the line from its first paint and nothing moves when the form takes over. */
export function RestingCostLine({ action }: { action?: NetworkCostAction | null }) {
  const cost = useNetworkCostLabel(action ?? undefined)
  return (
    <div className="min-h-5">
      <div className={ACTION_INSET_CLASS}>
        <div className="py-1.5 text-[13px] leading-5 tabular-nums text-foreground">
          <ActionCostLine fee={formatActionUsd(0, { exact: true })} cost={cost} />
        </div>
      </div>
    </div>
  )
}
