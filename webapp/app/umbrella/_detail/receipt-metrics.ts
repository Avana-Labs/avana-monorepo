import { isAddressEqual, type Address } from "viem"
import type { ActionMetricRow } from "@/app/lib/action-system/contracts"
import type { UmbrellaAction } from "@/app/lib/umbrella/fees"
import { tokenAmount } from "./format"

/** A reward the wallet held when it sent a claim. */
export type ClaimedReward = { token: Address; amount: bigint; decimals: number }

const afterFee = (amount: bigint, feeBps: number) => amount - (amount * BigInt(Math.max(0, Math.round(feeBps)))) / 10_000n

/**
 * The receipt rows an Umbrella action needs beyond its title, from the amounts the wallet sent (AN-15): a claim names
 * what it claimed and what reached the wallet after the fee (anvil's receipt said only "Rewards claimed"), an unstake
 * what reached the wallet after the fee (1,000 GHO unstaked landed 999.0005).
 */
export function umbrellaReceiptMetrics(options: {
  action: UmbrellaAction
  amount: bigint
  claimed: readonly ClaimedReward[]
  asset: Address
  symbol: string
  decimals: number
  feeBps: number
}): ActionMetricRow[] {
  const { action, asset, symbol, decimals, feeBps } = options
  if (action === "unstake" && options.amount > 0n) {
    return [{ id: "wallet-received", label: "Wallet received", value: tokenAmount(afterFee(options.amount, feeBps), decimals, symbol) }]
  }
  if (action !== "claim") return []
  // Only rewards in the hub asset have a symbol and price here, as rewardValueUsd counts them.
  const inAsset = options.claimed.filter((reward) => reward.amount > 0n && isAddressEqual(reward.token, asset))
  if (inAsset.length === 0) return []
  const total = inAsset.reduce((sum, reward) => sum + reward.amount, 0n)
  return [
    { id: "claim-total", label: "Claim total", value: tokenAmount(total, decimals, symbol) },
    { id: "wallet-received", label: "Wallet received", value: tokenAmount(afterFee(total, feeBps), decimals, symbol) },
  ]
}
