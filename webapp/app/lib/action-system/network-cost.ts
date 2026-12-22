"use client"

import { useEffect, useState } from "react"
import { chainIds, chainKey } from "@/app/lib/chains"
import { chainRpcUrl } from "@/app/lib/web3/target-chain"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { formatActionNetworkFee } from "./formatters"
import { networkCostText } from "./network-cost-text"
import { everyWhileVisible } from "@/app/lib/chain/visible-interval"

/**
 * The "Network cost" row of an action's summary (A12, Josue 3 Dec 2026): what the network charges to settle the
 * action's transaction, in USD, shown with the platform fee on every card and review.
 *
 * On a chain it is the action's gas times the chain's live gas price, valued at the ETH price. The gas is what the
 * action used in real transactions, or the simulation's own figure where the preview has one. In Sandbox it scales the network cost the Sandbox's swap
 * engine quotes ($0.24 for a swap) by the same gas. A cost that cannot be read shows "—", so the row never disappears.
 */

export type NetworkCostAction =
  | "lend-deposit"
  | "lend-withdraw"
  | "borrow"
  | "borrow-with-pledge"
  | "borrow-repay"
  | "borrow-pledge"
  | "borrow-remove"
  | "borrow-claim"
  | "borrow-increase"
  | "loop-open"
  | "loop-deleverage"
  | "loop-close"
  | "umbrella-stake"
  | "umbrella-cooldown"
  | "umbrella-unstake"
  | "umbrella-claim"
  | "swap"

/**
 * Gas each action used on Sepolia, from the receipts of the 20 and 21 December runs (S7-25). A loop's gas depends on
 * its steps (2.6M to 5.4M), so its card uses the simulation's own figure (`gasUnits`) and this one until it is there.
 */
export const ACTION_GAS_UNITS: Readonly<Record<NetworkCostAction, number>> = {
  "lend-deposit": 360_000,
  "lend-withdraw": 235_000,
  borrow: 565_000,
  "borrow-with-pledge": 1_400_000,
  "borrow-repay": 336_000,
  "borrow-pledge": 850_000,
  "borrow-remove": 475_000,
  "borrow-claim": 260_000,
  "borrow-increase": 380_000,
  "loop-open": 3_500_000,
  "loop-deleverage": 1_620_000,
  "loop-close": 1_530_000,
  "umbrella-stake": 600_000,
  "umbrella-cooldown": 90_000,
  "umbrella-unstake": 200_000,
  "umbrella-claim": 180_000,
  swap: 210_000,
}

/** Shown when the cost cannot be read (no RPC, no gas price or no ETH price). */
export const NETWORK_COST_UNAVAILABLE = "—"

/** How often the gas price is read again while a card is open. */
const GAS_PRICE_REFRESH_MS = 60_000

/**
 * What a transaction pays per gas: the block's base fee plus the tip the node suggests. A fixed 1.5 gwei tip read 27
 * times too high while Sepolia asked for 0.05 gwei (S7-25).
 */
export function gasPriceNow(fees: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint; gasPrice?: bigint }): bigint | null {
  if (fees.maxFeePerGas === undefined) return fees.gasPrice ?? null
  const tip = fees.maxPriorityFeePerGas ?? 0n
  // viem sets maxFeePerGas to 1.2 × base fee + tip.
  return ((fees.maxFeePerGas - tip) * 10n) / 12n + tip
}

/** Sandbox's network cost of an action: the swap engine's quoted cost (`swapFeeUsd`), scaled by the action's gas. */
export function sandboxNetworkCostUsd(action: NetworkCostAction, swapFeeUsd: number): number {
  return action === "swap" ? swapFeeUsd : (swapFeeUsd * ACTION_GAS_UNITS[action]) / ACTION_GAS_UNITS.swap
}

/**
 * The Sandbox swap engine's quoted network cost, loaded with `import()` only on Sandbox pages: a static import would
 * ship the engine to every chain page (tests/unit/sandbox-bundle-boundary.test.ts). Kept once loaded.
 */
let sandboxSwapFeeUsd: number | null = null
let sandboxSwapFeeLoad: Promise<number> | null = null

export function loadSandboxSwapFeeUsd(): Promise<number> {
  sandboxSwapFeeLoad ??= import("@sandbox/app/lib/sandbox-engine/sandbox/swapQuoteEngine").then((engine) => {
    sandboxSwapFeeUsd = engine.SWAP_NETWORK_FEE_USD
    return sandboxSwapFeeUsd
  })
  return sandboxSwapFeeLoad
}

/** The Sandbox swap fee once loaded; null until then (the row shows "—" for that moment). */
function useSandboxSwapFeeUsd(enabled: boolean): number | null {
  const [fee, setFee] = useState<number | null>(sandboxSwapFeeUsd)
  useEffect(() => {
    if (!enabled || fee !== null) return undefined
    let cancelled = false
    loadSandboxSwapFeeUsd().then(
      (loaded) => {
        if (!cancelled) setFee(loaded)
      },
      () => undefined,
    )
    return () => {
      cancelled = true
    }
  }, [enabled, fee])
  return fee
}

/**
 * The chain's gas price, read when the card opens and every minute; null when it cannot be read. It is read over the
 * RPC the deployment sets for the chain only, never a public default: a poll every minute from each open card would
 * run into a public endpoint's rate limits.
 */
function useGasPrice(chainId: number, enabled: boolean): bigint | null {
  const [gasPrice, setGasPrice] = useState<bigint | null>(null)
  useEffect(() => {
    if (!enabled) return undefined
    const key = chainKey(chainId)
    if (!key || !chainRpcUrl(key)) {
      setGasPrice(null)
      return undefined
    }
    let cancelled = false
    // The chain client (viem) loads on first read, so it stays out of the home page's first load.
    const read = () =>
      import("@/app/lib/chain/public-client")
        .then(({ chainPublicClient }) => chainPublicClient(chainId)?.estimateFeesPerGas() ?? null)
        .then(
          (fees) => {
            const price = fees ? gasPriceNow(fees) : null
            if (!cancelled) setGasPrice(price)
          },
          () => {
            if (!cancelled) setGasPrice(null)
          },
        )
    void read()
    // A hidden tab reads no gas price; it reads again the moment it shows.
    const stop = everyWhileVisible(() => void read(), GAS_PRICE_REFRESH_MS)
    return () => {
      cancelled = true
      stop()
    }
  }, [chainId, enabled])
  return gasPrice
}

/**
 * The Network cost row's value for `action` ("~ $0.42"), "—" when it cannot be read, or undefined without an action.
 * `chainId` is the chain the action is sent on; Ethereum by default. `gasUnits` is the gas the preview's simulation
 * used, in place of the action's usual figure.
 */
export function useNetworkCostLabel(
  action: NetworkCostAction | undefined,
  options: { chainId?: number; gasUnits?: number } = {},
): string | undefined {
  const cost = useNetworkCost(action, options)
  if (!action) return undefined
  if (!cost) return NETWORK_COST_UNAVAILABLE
  return cost.eth === null ? formatActionNetworkFee(cost.usd) : networkCostText(cost.eth, cost.usd / cost.eth)
}

/** The same estimate as figures: in dollars, and in ETH on a chain (the Sandbox has none); null until it is known. */
export function useNetworkCost(
  action: NetworkCostAction | undefined,
  { chainId, gasUnits }: { chainId?: number; gasUnits?: number } = {},
): { usd: number; eth: number | null } | null {
  const sandbox = useIsSandbox()
  const priceFor = useCanonicalPriceFor()
  const gasPrice = useGasPrice(chainId ?? chainIds().ethereum, Boolean(action) && !sandbox)
  const sandboxSwapFee = useSandboxSwapFeeUsd(Boolean(action) && sandbox)
  if (!action) return null
  if (sandbox) return sandboxSwapFee === null ? null : { usd: sandboxNetworkCostUsd(action, sandboxSwapFee), eth: null }
  const ethUsd = priceFor("ETH")
  // A quote that could not size the call (a guest's Loop preview reads 0 gas units) falls back to the action's usual
  // gas, so the line still shows a cost instead of dropping it (checker, 22 Dec: Sepolia Loop showed no gas).
  const units = gasUnits && gasUnits > 0 ? gasUnits : ACTION_GAS_UNITS[action]
  const eth = gasPrice === null ? 0 : (units * Number(gasPrice)) / 1e18
  return ethUsd && Number.isFinite(ethUsd) && eth > 0 ? { usd: eth * ethUsd, eth } : null
}
