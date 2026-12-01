import type { FeeAction } from "@/app/lib/fees/front-end-fee"

export type UmbrellaAction = "stake" | "cooldown" | "unstake" | "claim" | "stakeSupply" | "withdrawSupply"

/**
 * The Q-409 front-end fee of each Umbrella action (services/convex/convex/lib/fees.ts), charged inside the action's one
 * `AvanaActionRouter` call: a stake on the amount staked (staking supply shares left in the wallet counts as the stake
 * it completes), an unstake on the hub asset redeemed, a reward claim on each reward in that reward's token. The
 * cooldown moves no tokens and pays none; redeeming supply shares an earlier unstake left in the wallet is a direct
 * call with no router function, and pays none.
 */
export const UMBRELLA_FEE_ACTIONS: Readonly<Record<UmbrellaAction, FeeAction | null>> = {
  stake: "stake",
  stakeSupply: "stake",
  unstake: "unstake",
  withdrawSupply: null,
  claim: "claimRewards",
  cooldown: null,
}
