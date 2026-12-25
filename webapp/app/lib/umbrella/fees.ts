import type { FeeAction } from "@/app/lib/fees/front-end-fee"

export type UmbrellaAction = "stake" | "cooldown" | "unstake" | "claim" | "stakeSupply" | "withdrawSupply"

export const UMBRELLA_FEE_ACTIONS: Readonly<Record<UmbrellaAction, FeeAction | null>> = {
  stake: "stake",
  stakeSupply: "stake",
  unstake: "unstake",
  withdrawSupply: null,
  claim: "claimRewards",
  cooldown: null,
}
