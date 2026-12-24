"use client"

import { type ReactNode } from "react"
import { FuelStation } from "@/app/components/icons"
import { ACTION_INSET_CLASS } from "@/app/components/action-page/action-surface-tokens"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { NETWORK_COST_UNAVAILABLE, useNetworkCostLabel, type NetworkCostAction } from "@/app/lib/action-system/network-cost"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/**
 * The one line under every action's button, on its page and in its sidebar (Josue, 22 Dec): ONE line, and only what
 * it costs. A swap-like action with a conversion leads with it ("1 ETH = 1,464.26 USDC"), then the Avana fee and
 * a gas pump before the network cost; every other action is the Avana fee and the gas. Where the three do not fit (a
 * phone, a sidebar), the fee and the gas go under the conversion: cut to "1 U…" it told nobody the rate (24 Dec). Only
 * a conversion longer than the whole line truncates. The chevron opens what the action changes (the health
 * factor's bar, the product's rows), never the fee or gas again.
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
  // The line states the fee in dollars only ("0.000999 USDC (<$0.01)" → "<$0.01"), so it fits a phone on one line.
  const shownFee = fee && fee !== "—" ? (fee.match(/\(([^()]*\$[^()]*)\)\s*$/)?.[1] ?? fee) : null
  const shownCost = cost && cost !== "—" && cost !== NETWORK_COST_UNAVAILABLE ? cost : null
  if (!conversion && !shownFee && !shownCost) return null
  const parts: ReactNode[] = []
  if (conversion) parts.push(<span key="rate" className="min-w-0 truncate">{conversion}</span>)
  if (shownFee) {
    parts.push(
      <span key="fee" className="shrink-0 whitespace-nowrap">
        <span className="text-muted-foreground">{t("Avana fee")}</span> {shownFee}
      </span>,
    )
  }
  if (shownCost) {
    parts.push(
      <span key="cost" className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-muted-foreground" title={t("Network cost")}>
        <FuelStation aria-hidden className="size-3.5" />
        {shownCost}
      </span>,
    )
  }
  return (
    <span className="block min-w-0 overflow-hidden" data-testid="action-details-closed">
      {/* Each part brings its own dot, drawn in the gap before it; the pull to the start hides a new line's first one. */}
      <span className={cn("-ms-4 flex min-w-0 items-center", conversion ? "flex-wrap" : "flex-nowrap")}>
        {parts.map((part, index) => (
          <span key={index} className="relative flex min-w-0 max-w-full ps-4">
            {index > 0 ? <span aria-hidden className="absolute start-0 w-4 text-center text-muted-foreground">·</span> : null}
            {part}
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

/**
 * The cost line as a form shows it under its button before any amount (ActionConfigureStage): the fee at $0.00 and the
 * action's gas, in the same 20px slot, so a waiting form has the line from its first paint and nothing moves when the
 * form takes over. Without an action (the page's loading shell) it states the fee only; the gas fills in later.
 */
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
