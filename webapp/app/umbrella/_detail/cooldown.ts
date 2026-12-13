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

/** Stake the wallet can unstake now: only stake inside an open unstake window, capped by the contract's limit. */
export function withdrawableAssets(position?: Position): bigint {
  if (!position || cooldownStatus(position) !== "ready") return 0n
  return position.maxWithdraw < position.cooldownAssets ? position.maxWithdraw : position.cooldownAssets
}

/**
 * The cooldown state shown by the cooldown card and the sidebar: the time left in the current phase on the chain
 * clock, the configured periods otherwise, and the next action.
 */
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
      ready: t("Ready to unstake"),
      expired: t("Cooldown expired"),
    }[status],
    cooldownLabel: status === "cooling" ? t("Cooldown ends in") : t("Cooldown period"),
    cooldown:
      status === "cooling"
        ? left(end)
        : status === "ready"
          ? t("Ready")
          : status === "expired"
            ? t("Expired")
            : duration(market.cooldown),
    windowLabel: status === "ready" ? t("Window closes in") : t("Unstake window"),
    window: status === "ready" ? left(end + window) : status === "expired" ? t("Closed") : duration(window),
    action: status === "ready" ? ("unstake" as const) : ("cooldown" as const),
    actionLabel:
      status === "expired"
        ? t("Restart cooldown")
        : status === "idle"
          ? t("Start cooldown")
          : status === "cooling"
            ? t("Unstake in {time}").replace("{time}", left(end))
            : t("Unstake"),
  }
}

/**
 * What the Cooldown tab can start. The Sandbox runs concurrent cooldowns and says how much stake is not already cooling
 * (`coolableAssets`): a new cooldown takes any of it, typed in, defaulting to all of it. On chain `cooldown()` covers
 * the full staked balance, so the amount is that balance and a new one starts only once the last window has closed.
 */
export function cooldownPlan(position?: Position & { coolableAssets?: bigint }) {
  const status = cooldownStatus(position)
  const staked = position?.staked ?? 0n
  if (position?.coolableAssets !== undefined) {
    const limit = position.coolableAssets < staked ? position.coolableAssets : staked
    return { partial: true, status, limit, cooling: staked - limit, canStart: !!position.shares && limit > 0n }
  }
  return {
    partial: false,
    status,
    limit: staked,
    cooling: position?.cooldownAssets ?? 0n,
    canStart: !!position?.shares && (status === "idle" || status === "expired"),
  }
}
