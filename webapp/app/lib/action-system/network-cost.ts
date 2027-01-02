"use client"

import { useEffect, useState } from "react"
import { chainIds, chainKey } from "@/app/lib/chains"
import { chainRpcUrl } from "@/app/lib/web3/chain-rpc-url"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { formatActionNetworkFee } from "./formatters"
import { networkCostText } from "./network-cost-text"
import { everyWhileVisible } from "@/app/lib/chain/visible-interval"
import { safeReadParsed, safeSetItem } from "@/app/lib/safe-local-storage"
import { BATCH_OVERHEAD_GAS_UNITS } from "@/app/lib/routers/live-gas"

/** On a chain it is the action's gas times the price per gas a wallet pays now (base fee plus tip), valued at the ETH price. */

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

/** Gas each action used on Sepolia, from the receipts of real runs; an approval the action needs is added on top (`approvalGasUnits`). */
export const ACTION_GAS_UNITS: Readonly<Record<NetworkCostAction, number>> = {
  "lend-deposit": 550_000,
  "lend-withdraw": 235_000,
  borrow: 790_000,
  "borrow-with-pledge": 2_700_000,
  "borrow-repay": 336_000,
  "borrow-pledge": 1_950_000,
  "borrow-remove": 475_000,
  "borrow-claim": 260_000,
  "borrow-increase": 380_000,
  "loop-open": 3_000_000,
  "loop-deleverage": 1_620_000,
  "loop-close": 1_530_000,
  "umbrella-stake": 575_000,
  "umbrella-cooldown": 90_000,
  "umbrella-unstake": 200_000,
  "umbrella-claim": 180_000,
  swap: 210_000,
}

/** Gas of one token approval sent before the action (the Umbrella stake token's approve used 128,249). */
export function approvalGasUnits(action: NetworkCostAction): number {
  return action.startsWith("umbrella-") ? 130_000 : 60_000
}

/** What the cost reads of a planned wallet step (`WalletStep`). */
export type CostedWalletStep = { kind: string; purpose?: string; batched?: boolean; setup?: readonly CostedWalletStep[] }

/**
 * The calls an action sends before its own, each about an approval's gas: approvals, allowance resets, ETH wrapped
 * first and a swap's input sent to the router, inside a batched window too, where the position manager's revocation
 * after the call adds one more.
 */
export function approvalCount(steps: readonly CostedWalletStep[] | undefined): number {
  let count = 0
  for (const step of steps ?? []) {
    const setupCall = step.kind === "transaction" && (step.purpose === "wrap" || step.purpose === "transfer")
    if (step.kind === "approve" || step.kind === "reset" || setupCall) count++
    if (step.setup) count += approvalCount(step.setup) + step.setup.filter((one) => one.kind === "approve" && one.purpose === "manager").length
  }
  return count
}

export { BATCH_OVERHEAD_GAS_UNITS }

/** The gas an action spends: the simulated or usual units for its call, plus each call it sends first. */
export function actionGasUnits(
  action: NetworkCostAction,
  { gasUnits, walletSteps, liveGasUnits }: { gasUnits?: number; walletSteps?: readonly CostedWalletStep[]; liveGasUnits?: number | null } = {},
): number {
  // Read from the chain for every call the wallet is sent (live-gas.ts): nothing to add on top.
  if (liveGasUnits && Number.isFinite(liveGasUnits) && liveGasUnits > 0) return liveGasUnits
  const call = gasUnits && gasUnits > 0 ? gasUnits : ACTION_GAS_UNITS[action]
  const batched = walletSteps?.some((step) => step.batched) ? BATCH_OVERHEAD_GAS_UNITS : 0
  return call + approvalCount(walletSteps) * approvalGasUnits(action) + batched
}

/** Shown when the cost cannot be read (no RPC, no gas price or no ETH price). */
export const NETWORK_COST_UNAVAILABLE = "—"

/** How often the gas price is read again while a card is open. */
const GAS_PRICE_REFRESH_MS = 60_000

/** What a transaction pays per gas from a node's own suggestion: the block's base fee plus its tip. */
export function gasPriceNow(fees: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint; gasPrice?: bigint }): bigint | null {
  if (fees.maxFeePerGas === undefined) return fees.gasPrice ?? null
  const tip = fees.maxPriorityFeePerGas ?? 0n
  return ((fees.maxFeePerGas - tip) * 10n) / 12n + tip
}

/** The tip percentile read from recent blocks, where wallets' own suggestions sit. */
export const TIP_PERCENTILE = 75

/**
 * What a wallet pays per gas now: the next block's base fee plus the highest of the tips a wallet may set: the node's
 * own suggestion (`eth_maxPriorityFeePerGas`, what wallets put in `maxPriorityFeePerGas`), the tip wallets paid in
 * recent blocks (the median of each block's 75th percentile) and the tip this wallet itself paid last.
 */
export function paidGasPrice(
  history: { baseFeePerGas: readonly bigint[]; reward?: readonly (readonly bigint[])[] },
  ownTip: bigint | null = null,
  nodeTip: bigint | null = null,
): bigint | null {
  const base = history.baseFeePerGas.at(-1)
  if (base === undefined) return null
  const tips = (history.reward ?? [])
    .map((row) => row[0])
    .filter((tip): tip is bigint => tip !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const recent = tips.length > 0 ? tips[Math.floor(tips.length / 2)]! : 0n
  const tip = [ownTip, nodeTip].reduce<bigint>((most, one) => (one !== null && one > most ? one : most), recent)
  return base + tip
}

const TIP_KEY = "avana:gas-tip:"

/** Records the tip a mined transaction of this wallet paid, so the next estimate uses the wallet's own pricing. */
export function rememberPaidTip(chainId: number, effectiveGasPrice: bigint, baseFeePerGas: bigint | null | undefined) {
  if (baseFeePerGas == null || effectiveGasPrice < baseFeePerGas) return
  const tip = effectiveGasPrice - baseFeePerGas
  try {
    window.localStorage.setItem(`${TIP_KEY}${chainId}`, tip.toString())
  } catch {
    // Storage off: the estimate keeps the recent blocks' tip.
  }
  const kept = gasPrices.get(chainId)
  if (kept && !kept.read) gasPrices.set(chainId, { price: kept.price, at: 0 })
}

function rememberedTip(chainId: number): bigint | null {
  try {
    const kept = typeof window === "undefined" ? null : window.localStorage.getItem(`${TIP_KEY}${chainId}`)
    return kept && /^\d+$/.test(kept) ? BigInt(kept) : null
  } catch {
    return null
  }
}

/** One gas price read per chain per minute, shared by every cost line on the page. */
const gasPrices = new Map<number, { price: bigint | null; at: number; read?: Promise<bigint | null> }>()

export function cachedGasPrice(chainId: number): bigint | null {
  return gasPrices.get(chainId)?.price ?? null
}

async function readGasPrice(chainId: number): Promise<bigint | null> {
  const kept = gasPrices.get(chainId)
  if (kept?.read) return kept.read
  if (kept && kept.price !== null && Date.now() - kept.at < GAS_PRICE_REFRESH_MS) return kept.price
  const read = import("@/app/lib/chain/public-client")
    .then(async ({ chainPublicClient }) => {
      const client = chainPublicClient(chainId)
      if (!client) return null
      try {
        const [history, nodeTip] = await Promise.all([
          client.getFeeHistory({ blockCount: 10, rewardPercentiles: [TIP_PERCENTILE], blockTag: "latest" }),
          client.estimateMaxPriorityFeePerGas().catch(() => null),
        ])
        const price = paidGasPrice(history, rememberedTip(chainId), nodeTip)
        if (price !== null) return price
      } catch {
        // A node without eth_feeHistory: its own fee suggestion.
      }
      return gasPriceNow(await client.estimateFeesPerGas())
    })
    .catch(() => null)
  gasPrices.set(chainId, { price: kept?.price ?? null, at: kept?.at ?? 0, read })
  const price = await read
  gasPrices.set(chainId, { price: price ?? kept?.price ?? null, at: Date.now() })
  if (price !== null) safeSetItem(`${GAS_PRICE_KEY}${chainId}`, JSON.stringify({ price: price.toString(), at: Date.now() }))
  return price ?? kept?.price ?? null
}

const GAS_PRICE_KEY = "avana:gas-price:v1:"
/** A kept gas price older than this is not shown while the page reads the chain's. */
const KEPT_GAS_PRICE_MAX_AGE_MS = 60 * 60_000

/** The gas price this device last read, so a refreshed page's cost line shows at once (the read replaces it). */
export function keptGasPrice(chainId: number, now = Date.now()): bigint | null {
  return safeReadParsed<bigint | null>(
    `${GAS_PRICE_KEY}${chainId}`,
    (raw) => {
      const { price, at } = JSON.parse(raw) as { price?: string; at?: number }
      return typeof price === "string" && /^\d+$/.test(price) && typeof at === "number" && now - at < KEPT_GAS_PRICE_MAX_AGE_MS
        ? BigInt(price)
        : null
    },
    () => null,
  )
}

const SANDBOX_FEE_KEY = "avana:sandbox-swap-fee:v1"

/** Sandbox's network cost of an action: the swap engine's quoted cost (`swapFeeUsd`), scaled by the action's gas. */
export function sandboxNetworkCostUsd(action: NetworkCostAction, swapFeeUsd: number): number {
  return action === "swap" ? swapFeeUsd : (swapFeeUsd * ACTION_GAS_UNITS[action]) / ACTION_GAS_UNITS.swap
}

/** The Sandbox swap engine's quoted network cost, loaded with `import()` only on Sandbox pages: a static import would ship the engine to every chain page (tests/unit/sandbox-bundle-boundary.test.ts). */
let sandboxSwapFeeUsd: number | null = null
let sandboxSwapFeeLoad: Promise<number> | null = null

export function loadSandboxSwapFeeUsd(): Promise<number> {
  sandboxSwapFeeLoad ??= import("@sandbox/app/lib/sandbox-engine/sandbox/swapQuoteEngine").then((engine) => {
    sandboxSwapFeeUsd = engine.SWAP_NETWORK_FEE_USD
    safeSetItem(SANDBOX_FEE_KEY, String(sandboxSwapFeeUsd))
    return sandboxSwapFeeUsd
  })
  return sandboxSwapFeeLoad
}

function useSandboxSwapFeeUsd(enabled: boolean): number | null {
  const [fee, setFee] = useState<number | null>(sandboxSwapFeeUsd)
  useEffect(() => {
    if (!enabled || fee !== null) return undefined
    // The fee this device last loaded shows at once; the engine's own figure replaces it.
    const kept = safeReadParsed<number | null>(SANDBOX_FEE_KEY, (raw) => (Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : null), () => null)
    if (kept !== null) setFee(kept)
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

/** The chain's gas price, read when the card opens and every minute; the last read shows at once; null when it cannot be read. */
function useGasPrice(chainId: number, enabled: boolean): bigint | null {
  const [gasPrice, setGasPrice] = useState<bigint | null>(() => cachedGasPrice(chainId))
  useEffect(() => {
    if (!enabled) return undefined
    const key = chainKey(chainId)
    if (!key || !chainRpcUrl(key)) {
      setGasPrice(null)
      return undefined
    }
    if (cachedGasPrice(chainId) === null) {
      const kept = keptGasPrice(chainId)
      if (kept !== null) setGasPrice((current) => current ?? kept)
    }
    let cancelled = false
    const read = () =>
      readGasPrice(chainId).then((price) => {
        if (!cancelled) setGasPrice(price)
      })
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

/** Reads the gas of every call a reviewed action sends, from the chain (live-gas.ts); null when it cannot be read. */
export type LiveGasEstimate = () => Promise<number | null>

/** One read per estimate, shared by every line that shows it (the review's cost row and its ETH check). */
const liveGasReads = new WeakMap<LiveGasEstimate, Promise<number | null>>()

export function readLiveGas(estimate: LiveGasEstimate): Promise<number | null> {
  let read = liveGasReads.get(estimate)
  if (!read) {
    // An estimate that throws before its promise (a session with no gas reader) reads as none, as a failed read does.
    read = Promise.resolve()
      .then(estimate)
      .then(
        (units) => (units !== null && Number.isFinite(units) && units > 0 ? units : null),
        () => null,
      )
    liveGasReads.set(estimate, read)
  }
  return read
}

/**
 * The live gas of a reviewed action once read; null until a first read lands, when none can be read and on the
 * Sandbox. A preview read again keeps the last figure until its own read lands, so the row never jumps back.
 */
export function useLiveGasUnits(estimate: LiveGasEstimate | undefined): number | null {
  const sandbox = useIsSandbox()
  const [units, setUnits] = useState<number | null>(null)
  useEffect(() => {
    if (!estimate || sandbox) return undefined
    let cancelled = false
    void readLiveGas(estimate).then((read) => {
      if (!cancelled && read !== null) setUnits(read)
    })
    return () => {
      cancelled = true
    }
  }, [estimate, sandbox])
  return !sandbox && estimate ? units : null
}

type NetworkCostOptions = { chainId?: number; gasUnits?: number; walletSteps?: readonly CostedWalletStep[]; liveGasUnits?: number | null }

/** The Network cost row's value for `action` ("~ $0.42"), "—" when it cannot be read, or undefined without an action. `liveGasUnits` is the gas of every call the wallet is sent, read live; until it is read, `gasUnits` (the gas the preview's simulation used) or the action's usual figure, with `walletSteps` adding the approvals sent before it. */
export function useNetworkCostLabel(action: NetworkCostAction | undefined, options: NetworkCostOptions = {}): string | undefined {
  const cost = useNetworkCost(action, options)
  if (!action) return undefined
  if (!cost) return NETWORK_COST_UNAVAILABLE
  return cost.eth === null ? formatActionNetworkFee(cost.usd) : networkCostText(cost.eth, cost.usd / cost.eth)
}

/** The same estimate as figures: in dollars, and in ETH on a chain (the Sandbox has none); null until it is known. */
export function useNetworkCost(
  action: NetworkCostAction | undefined,
  { chainId, gasUnits, walletSteps, liveGasUnits }: NetworkCostOptions = {},
): { usd: number; eth: number | null } | null {
  const sandbox = useIsSandbox()
  const priceFor = useCanonicalPriceFor()
  const gasPrice = useGasPrice(chainId ?? chainIds().ethereum, Boolean(action) && !sandbox)
  const sandboxSwapFee = useSandboxSwapFeeUsd(Boolean(action) && sandbox)
  if (!action) return null
  if (sandbox) return sandboxSwapFee === null ? null : { usd: sandboxNetworkCostUsd(action, sandboxSwapFee), eth: null }
  const ethUsd = priceFor("ETH")
  // A quote that could not size the call (a guest's Loop preview reads 0 gas units) falls back to the action's usual gas.
  const units = actionGasUnits(action, { gasUnits, walletSteps, liveGasUnits })
  const eth = gasPrice === null ? 0 : (units * Number(gasPrice)) / 1e18
  return ethUsd && Number.isFinite(ethUsd) && eth > 0 ? { usd: eth * ethUsd, eth } : null
}

/** Whether a planned send goes out as a transaction (a swap signed as an order pays no gas itself). */
export function sendsTransaction(steps: readonly CostedWalletStep[] | undefined): boolean {
  return (steps ?? []).some((step) => step.kind === "transaction" || sendsTransaction(step.setup))
}

/** The connected wallet's ETH on `chainId` from the page's shared reads, read again once its action is mined; null until read. */
function useWalletEth(chainId: number, enabled: boolean): bigint | null {
  const [held, setHeld] = useState<bigint | null>(null)
  useEffect(() => {
    if (!enabled) return undefined
    let cancelled = false
    const offs: Array<() => void> = []
    void Promise.all([import("wagmi/actions"), import("@/app/lib/web3/web3-provider"), import("@/app/lib/chain/shared-reads")]).then(
      ([{ getAccount, watchAccount }, { wagmiConfig }, reads]) => {
        if (cancelled) return
        const read = () => {
          const account = getAccount(wagmiConfig)
          const reader = reads.sharedReader(chainId)
          if (account.status !== "connected" || !account.address || !reader) {
            setHeld(null)
            return
          }
          reader.getBalance({ address: account.address }).then(
            (wei) => {
              if (!cancelled) setHeld(wei)
            },
            () => undefined,
          )
        }
        read()
        offs.push(
          watchAccount(wagmiConfig, {
            onChange: () => {
              setHeld(null)
              read()
            },
          }),
          reads.onActionMined(read),
          reads.onReadsDue(read),
        )
      },
      () => undefined,
    )
    return () => {
      cancelled = true
      for (const off of offs) off()
    }
  }, [chainId, enabled])
  return enabled ? held : null
}

/**
 * Whether the wallet's ETH is short of the action's estimated network cost plus the ETH it sends (`ethValue`), so the
 * wallet would refuse it: the button says so instead of opening the wallet. False until both are read, and on the Sandbox.
 */
export function useEthShortfall(action: NetworkCostAction | undefined, { ethValue = 0, ...options }: NetworkCostOptions & { ethValue?: number } = {}): boolean {
  const cost = useNetworkCost(action, options)
  const needed = cost && cost.eth !== null ? cost.eth + (Number.isFinite(ethValue) && ethValue > 0 ? ethValue : 0) : null
  const held = useWalletEth(options.chainId ?? chainIds().ethereum, needed !== null)
  return needed !== null && held !== null && Number(held) / 1e18 < needed
}
