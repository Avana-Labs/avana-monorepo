import { umbrellaDeployments, type UmbrellaDeployment } from "./deployment"

/** The Umbrella deployments this build is configured with; none when the record is missing or unreadable. */
export function chainUmbrellaDeployments(): UmbrellaDeployment[] {
  try {
    return umbrellaDeployments(process.env.NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS ?? "[]")
  } catch {
    return []
  }
}

/** A wallet's stake in one Umbrella reserve, in the staked asset's own units. */
export type UmbrellaStake = {
  id: string
  symbol: string
  amount: number
  inCooldown: boolean
  /** The cooldown's end and its withdrawal window's end, ms; absent with no cooldown (and on older device copies). */
  cooldownEndsAt?: number
  windowEndsAt?: number
}

/**
 * Whether a stake is in cooldown now: from `cooldown()` until its unstake window closes (the stake token's
 * `_maxWithdrawable`: `endOfCooldown + withdrawalWindow` inclusive). `getStakerCooldown` keeps the snapshot after
 * the window closes, so the amount alone read a long-expired cooldown as running.
 */
export function stakeInCooldown(stake: Pick<UmbrellaStake, "inCooldown" | "windowEndsAt">, now: number): boolean {
  return stake.inCooldown && (stake.windowEndsAt === undefined || now <= stake.windowEndsAt)
}

/**
 * The Sandbox stake's cooldown, from its tranches (the engine's source of truth): the earliest tranche whose unstake
 * window is still open, the one an unstake consumes first. None open: no cooldown.
 */
export function sandboxStakeCooldown(
  tranches: ReadonlyArray<{ endsAt?: number; windowEndsAt?: number; amountUsd?: number }> | undefined,
  now: number,
): Pick<UmbrellaStake, "inCooldown" | "cooldownEndsAt" | "windowEndsAt"> {
  const open = (tranches ?? [])
    .flatMap(({ endsAt, windowEndsAt, amountUsd }) =>
      typeof endsAt === "number" && typeof windowEndsAt === "number" && now < windowEndsAt && (amountUsd ?? 1) > 0
        ? [{ endsAt, windowEndsAt }]
        : [],
    )
    .sort((a, b) => a.endsAt - b.endsAt)[0]
  return open ? { inCooldown: true, cooldownEndsAt: open.endsAt, windowEndsAt: open.windowEndsAt } : { inCooldown: false }
}

/** One stake token per reserve, however many Spokes it covers. */
export function stakeTokens(deployments: readonly UmbrellaDeployment[]): UmbrellaDeployment[] {
  return [...new Map(deployments.map((d) => [`${d.chainId}:${d.stakeToken.toLowerCase()}`, d])).values()]
}
