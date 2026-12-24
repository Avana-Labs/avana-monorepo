import type { UmbrellaEntry } from "@/app/lib/umbrella/session"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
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
    // Two words at most: while cooling the button is a disabled "Unstake", the time left is the row's own figure.
    actionLabel: status === "expired" ? t("Restart cooldown") : status === "idle" ? t("Start cooldown") : t("Unstake"),
  }
}

/**
 * What the Cooldown tab can start, by the stake token's rule (aave-umbrella StakeToken `_cooldown`, kept by Avana's
 * fork): `cooldown()` snapshots the whole staked balance and restarts the timer. Stake added during a cooldown is not
 * covered and leaves the timer as it is; covering it takes a new cooldown, which restarts the clock for all of it. The
 * Sandbox follows the same rule. A cooldown that is ready to unstake is not restarted from here: that would close
 * the open window.
 */
export function cooldownPlan(position?: Position) {
  const status = cooldownStatus(position)
  const staked = position?.staked ?? 0n
  const covered = status === "idle" || status === "expired" ? 0n : (position?.cooldownAssets ?? 0n)
  return {
    partial: false,
    status,
    limit: staked,
    /** The stake the running cooldown covers (its snapshot). */
    cooling: covered,
    /** Stake the running cooldown does not cover: added after it started. */
    uncovered: staked > covered ? staked - covered : 0n,
    canStart: !!position?.shares && status !== "ready",
  }
}

/**
 * The review of a cooldown as its receipt states it: the cooldown it started runs, and until when. The review's own row
 * is the state before it ("Cooldown started", then "Cooldown status Not started").
 */
export function cooldownStartedPreview<P extends Pick<ActionPreviewUi, "metrics">>(
  preview: P,
  t: (key: string) => string,
  endsOn: string,
): P {
  return {
    ...preview,
    metrics: preview.metrics.flatMap((row) =>
      row.id === "cooldown-status"
        ? [{ ...row, value: t("In cooldown") }]
        : row.id === "active-cooldown"
          ? []
          : row.id === "cooldown"
            ? [{ id: "cooldown", label: "Cooldown ends", value: endsOn }]
            : [row],
    ),
  }
}
