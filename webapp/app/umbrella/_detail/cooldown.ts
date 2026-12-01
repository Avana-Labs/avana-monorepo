import type { UmbrellaEntry } from "@/app/lib/umbrella/session"
import { duration } from "./format"

type Market = NonNullable<UmbrellaEntry["market"]>
type Position = NonNullable<UmbrellaEntry["position"]>
export type CooldownStatus = "idle" | "cooling" | "ready" | "expired"

/** Derives cooldown state from the chain clock and the upstream share snapshot. */
export function cooldownStatus(position?: Position): CooldownStatus {
  if (!position?.cooldownAssets) return "idle"
  const end = BigInt(position.cooldown.endOfCooldown)
  if (position.chainTime < end) return "cooling"
  return position.chainTime <= end + BigInt(position.cooldown.withdrawalWindow) ? "ready" : "expired"
}

/** The cooldown state shown by the cooldown card and the sidebar: both timers on the chain clock and the next action. */
export function cooldownView(
  t: (key: string) => string,
  market: Pick<Market, "cooldown" | "window">,
  position?: Position,
) {
  const status = cooldownStatus(position)
  const end = BigInt(position?.cooldown.endOfCooldown ?? 0)
  const window = status === "idle" ? market.window : BigInt(position!.cooldown.withdrawalWindow)
  const left = (until: bigint) => duration(until - position!.chainTime)
  return {
    status,
    label: {
      idle: t("Not started"),
      cooling: t("In cooldown"),
      ready: t("Withdrawal ready"),
      expired: t("Cooldown expired"),
    }[status],
    cooldown:
      status === "cooling"
        ? left(end)
        : status === "ready"
          ? t("Ready")
          : status === "expired"
            ? t("Expired")
            : duration(market.cooldown),
    window: status === "ready" ? left(end + window) : status === "expired" ? t("Closed") : duration(window),
    action: status === "ready" ? ("unstake" as const) : ("cooldown" as const),
    actionLabel: status === "expired" ? t("Restart cooldown") : status === "idle" ? t("Start cooldown") : t("Unstake"),
  }
}
