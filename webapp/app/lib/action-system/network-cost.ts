"use client"

import { useEffect, useState } from "react"
import { chainIds, chainKey } from "@/app/lib/chains"
import { chainRpcUrl } from "@/app/lib/web3/target-chain"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { formatActionNetworkFee } from "./formatters"
import { everyWhileVisible } from "@/app/lib/chain/visible-interval"

/**
 * The "Network cost" row of an action's summary (A12, Josue 3 Dec 2026): what the network charges to settle the
 * action's transaction, in USD, shown with the platform fee on every card and review.
 *
 * On a chain it is the action's gas times the chain's gas price, valued at the ETH price. The gas is each action's
 * typical router call: the real call cannot be simulated before the wallet signs its Permit2 pull, so its own
 * `eth_estimateGas` is not available while the user reviews. In Sandbox it scales the network cost the Sandbox's swap
 * engine quotes ($0.24 for a swap) by the same gas. A cost that cannot be read shows "—", so the row never disappears.
 */

export type NetworkCostAction =
  | "lend-deposit"
  | "lend-withdraw"
  | "borrow"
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

/** Typical gas of each action's call (an Avana router call with its pull, or a Umbrella call). */
export const ACTION_GAS_UNITS: Readonly<Record<NetworkCostAction, number>> = {
  "lend-deposit": 220_000,
  "lend-withdraw": 180_000,
  borrow: 320_000,
  "borrow-repay": 220_000,
  "borrow-pledge": 420_000,
  "borrow-remove": 380_000,
  "borrow-claim": 260_000,
  "borrow-increase": 380_000,
  "loop-open": 900_000,
  "loop-deleverage": 750_000,
  "loop-close": 850_000,
  "umbrella-stake": 260_000,
  "umbrella-cooldown": 90_000,
  "umbrella-unstake": 200_000,
  "umbrella-claim": 180_000,
  // #9: a Sepolia swap batch (Permit2 approve + multi-hop route) burned 768,947 gas; 180k read "< $0.01".
  swap: 750_000,
}

/** Shown when the cost cannot be read (no RPC, no gas price or no ETH price). */
export const NETWORK_COST_UNAVAILABLE = "—"

/** How often the gas price is read again while a card is open. */
/** The gas the Sandbox engine's quoted swap cost stands for, so its other actions scale as before. */
const SANDBOX_SWAP_GAS_UNITS = 180_000

const GAS_PRICE_REFRESH_MS = 60_000

/** The tip a wallet adds when the node suggests ~0: MetaMask's 1.5 gwei default. */
const WALLET_MIN_TIP_WEI = 1_500_000_000n

/**
 * What a wallet really pays per gas: the base fee plus its tip, never under its default 1.5 gwei tip. A Sepolia swap
 * read "< $0.01" off a ~0 node tip while MetaMask paid 1.5 gwei on 785,692 gas, $1.71 (17 Dec).
 */
export function walletGasPrice(fees: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint; gasPrice?: bigint }): bigint | null {
  if (fees.maxFeePerGas !== undefined) {
    const tip = fees.maxPriorityFeePerGas ?? 0n
    // viem sets maxFeePerGas to 1.2 × base fee + tip.
    const base = ((fees.maxFeePerGas - tip) * 10n) / 12n
    return base + (tip > WALLET_MIN_TIP_WEI ? tip : WALLET_MIN_TIP_WEI)
  }
  return fees.gasPrice ?? null
}

/** USD cost of `gasUnits` at `gasPriceWei`, with ETH at `ethUsd`. */
export function networkCostUsd(gasUnits: number, gasPriceWei: bigint, ethUsd: number): number {
  return (gasUnits * Number(gasPriceWei) * ethUsd) / 1e18
}

/** Sandbox's network cost of an action: the swap engine's quoted cost (`swapFeeUsd`), scaled by the action's gas. */
export function sandboxNetworkCostUsd(action: NetworkCostAction, swapFeeUsd: number): number {
  return action === "swap" ? swapFeeUsd : (swapFeeUsd * ACTION_GAS_UNITS[action]) / SANDBOX_SWAP_GAS_UNITS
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
        // What the wallet sets aside (max fee per gas), not the bare base price: Sepolia's base read ~0 and the row said
        // "~ $0.00" while each action burned ~0.0017 ETH (B1o, 15 Dec Sepolia run).
        .then(({ chainPublicClient }) => chainPublicClient(chainId)?.estimateFeesPerGas() ?? null)
        .then(
          (fees) => {
            const price = fees ? walletGasPrice(fees) : null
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
 * `chainId` is the chain the action is sent on; Ethereum by default.
 */
export function useNetworkCostLabel(action: NetworkCostAction | undefined, chainId?: number): string | undefined {
  const sandbox = useIsSandbox()
  const priceFor = useCanonicalPriceFor()
  const gasPrice = useGasPrice(chainId ?? chainIds().ethereum, Boolean(action) && !sandbox)
  const sandboxSwapFee = useSandboxSwapFeeUsd(Boolean(action) && sandbox)
  if (!action) return undefined
  if (sandbox) {
    return sandboxSwapFee === null
      ? NETWORK_COST_UNAVAILABLE
      : formatActionNetworkFee(sandboxNetworkCostUsd(action, sandboxSwapFee))
  }
  const ethUsd = priceFor("ETH")
  if (gasPrice === null || !ethUsd || !Number.isFinite(ethUsd)) return NETWORK_COST_UNAVAILABLE
  // The ETH amount next to the dollars, as the wallet shows it (B1o).
  const eth = (ACTION_GAS_UNITS[action] * Number(gasPrice)) / 1e18
  const ethLabel = eth >= 0.0001 ? `${eth.toFixed(4)} ETH` : "< 0.0001 ETH"
  return `${formatActionNetworkFee(networkCostUsd(ACTION_GAS_UNITS[action], gasPrice, ethUsd))} · ${ethLabel}`
}
