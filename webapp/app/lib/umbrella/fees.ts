import type { FeeAction } from "@/app/lib/fees/front-end-fee"

export type UmbrellaAction = "stake" | "cooldown" | "unstake" | "claim" | "stakeSupply" | "withdrawSupply"

/**
 * The Q-409 front-end fee of each Umbrella action (services/convex/convex/lib/fees.ts), paid in the hub asset: a stake
 * on the amount staked (fee first), an unstake on the assets redeemed and a reward claim on the rewards paid in the hub
 * asset (fee last). Staking or redeeming supply shares left in the wallet counts as the stake or unstake it completes.
 * The cooldown moves no tokens and pays none; a reward in another token has no price here and pays none.
 */
export const UMBRELLA_FEE_ACTIONS: Readonly<Record<UmbrellaAction, FeeAction | null>> = {
  stake: "stake",
  stakeSupply: "stake",
  unstake: "unstake",
  withdrawSupply: "unstake",
  claim: "claimRewards",
  cooldown: null,
}
