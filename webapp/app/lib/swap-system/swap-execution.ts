import { avanaActionRouterAbi } from "@avana/protocol/abis"
import { encodeFunctionData, parseUnits, type Address, type Hex } from "viem"
import { recordSentHashes, recordSubmittedIntent, type IntentRecorder } from "@/app/lib/intents/record-intent"
import { frontendFeeAmount, frontendFeeRules, type FeeRules } from "@/app/lib/fees/front-end-fee"
import { buildPull, NO_PULL, type RouterChain, type RouterPull, type RouterWallet } from "@/app/lib/routers/pull"
import { routerAddresses, type RouterAddresses } from "@/app/lib/routers/router-addresses"
import { RouterCallRejectedError, sendRouterCall } from "@/app/lib/routers/send"
import type { SwapAsset } from "./contracts"
import type { SwapContracts } from "./onchain-config"
import { encodePoolPath, type ExecutionRoute } from "./providers/onchain-pools"
import { isQuoteUsable, type SwapQuote, type SwapTransactionRecord, type SwapTransactionStatus } from "./quote-types"

/**
 * Sends a quoted swap on the chain's own pools as one call to the `AvanaActionRouter` (contracts/design/routers.md):
 * `swap({ router, path, amountIn, minOut, deadline, unwrapNative }, fee, pull)` on the venue's registered SwapRouter
 * (Uniswap v3 or Aero Slipstream `exactInput`), with the front-end fee in the input token inside the same transaction.
 *
 * - An ERC-20 input and its fee are pulled with one signature (Permit2, or the token's EIP-2612 permit; none with an
 *   allowance already given to the router; a token with neither is approved to Permit2 once).
 * - Native ETH in is sent as value (`amountIn + fee`), the path starting at the SwapRouter's WETH9; native ETH out is
 *   unwrapped to the wallet (`unwrapNative`).
 * - `minOut` is the quoted output less the slippage; the deadline is 600 s after the latest block (the chain's clock).
 *
 * An expired quote is never sent.
 */

export const SWAP_DEADLINE_SECONDS = 600n

/** The least output the swap accepts: the quoted output less the slippage, rounded down. */
export function minimumOut(amountOut: bigint, slippageBps: number): bigint {
  return (amountOut * BigInt(10_000 - slippageBps)) / 10_000n
}

/** The router that sends a venue's swaps, from the chain's manifest. */
export function venueRouter(contracts: SwapContracts, venue: ExecutionRoute["venue"]): Address | null {
  const router = contracts.venues.find((v) => v.venue === venue)?.router
  return router ? (router as Address) : null
}

/** `IAvanaActionRouter.SwapCall` of a quoted route. */
export type SwapRouterCall = {
  router: Address
  path: Hex
  amountIn: bigint
  minOut: bigint
  deadline: bigint
  unwrapNative: boolean
}

/** The action router call of a quoted route: its `SwapCall`, fee and pull, and the native value it carries. */
export function swapRouterCall(args: {
  route: ExecutionRoute
  router: Address
  minOut: bigint
  deadline: bigint
  fee: bigint
  pull: RouterPull
  inputNative: boolean
  outputNative: boolean
}): { data: Hex; value?: bigint } {
  const call: SwapRouterCall = {
    router: args.router,
    path: encodePoolPath(args.route.route, args.route.venue),
    amountIn: args.route.amountIn,
    minOut: args.minOut,
    deadline: args.deadline,
    unwrapNative: args.outputNative,
  }
  const data = encodeFunctionData({
    abi: avanaActionRouterAbi,
    functionName: "swap",
    args: [call, args.fee, args.inputNative ? NO_PULL : args.pull],
  })
  return args.inputNative ? { data, value: args.route.amountIn + args.fee } : { data }
}

/** What sending reads from the swap chain. */
export type SwapChain = RouterChain

/** The connected wallet on the swap chain. */
export type SwapWallet = RouterWallet

export type SwapExecutionDeps = {
  contracts: SwapContracts
  assets: readonly SwapAsset[]
  chain: SwapChain
  wallet(): Promise<SwapWallet | null>
  executionRoute(quoteId: string): ExecutionRoute | undefined
  /** The chain's routers; defaults to the manifest's, as Convex serves them. */
  routers?(chainId: number): RouterAddresses | null
  rules?: FeeRules
  now?: () => number
  newId?: (prefix: string) => string
  /** Reports each sent transaction to Convex; defaults to `recordSubmittedIntent`, which does nothing without a session. */
  recordIntent?: IntentRecorder
  /** The Permit2 nonce of a signature (random by default). */
  permit2Nonce?: () => bigint
}

/** The approval step the swap screens still offer: always complete, since the swap call carries its own pull. */
export type SwapApprovalResult = {
  status: "approval_confirmed" | "rejected" | "failed"
  hash: string | null
  failureReason: string | null
}

function toUnits(amount: number, decimals: number): bigint {
  if (!Number.isFinite(amount) || amount <= 0) return 0n
  return parseUnits(amount.toFixed(Math.min(decimals, 18)), decimals)
}

/** The route amount of a typed input: the input less the front-end fee, as the quote priced it. */
export function routeAmountIn(amount: number, asset: SwapAsset, rules: FeeRules = frontendFeeRules()): { units: bigint; fee: bigint; amountIn: bigint } {
  const units = toUnits(amount, asset.decimals)
  const fee = frontendFeeAmount("swap", units, asset.decimals, rules)
  return { units, fee, amountIn: units - fee }
}

/** A wallet's rejection, anywhere in the error's cause chain (EIP-1193 code 4001). */
export function isUserRejection(error: unknown): boolean {
  for (let e = error as { code?: unknown; name?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 8; depth++) {
    if (e.code === 4001 || e.name === "UserRejectedRequestError") return true
    e = e.cause as typeof e
  }
  return false
}

function defaultId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}

function swapRecord(
  quote: SwapQuote,
  walletId: string,
  id: string,
  now: number,
  status: SwapTransactionStatus,
  extra: Partial<SwapTransactionRecord> = {},
): SwapTransactionRecord {
  return {
    id,
    walletId,
    inputAssetId: quote.inputAssetId,
    outputAssetId: quote.outputAssetId,
    inputAmount: quote.inputAmount,
    outputAmount: status === "confirmed" ? quote.estimatedOutputAmount : 0,
    minimumOutputAmount: quote.minimumOutputAmount,
    quoteId: quote.id,
    provider: quote.provider,
    exchangeRate: quote.exchangeRate,
    priceImpactPct: quote.priceImpactPct,
    slippageBps: quote.slippageBps,
    networkFeeUsd: quote.networkFeeUsd,
    route: [...quote.route],
    status,
    createdAt: now,
    ...extra,
  }
}

/**
 * Sends a quoted swap as one action router transaction, after at most one signature for the input's pull. Resolves
 * with the swap's record, never throws.
 */
export async function sendSwap(deps: SwapExecutionDeps, quote: SwapQuote, walletId: string): Promise<SwapTransactionRecord> {
  const now = deps.now?.() ?? Date.now()
  const id = (deps.newId ?? defaultId)("swap")
  const record = (status: SwapTransactionStatus, extra?: Partial<SwapTransactionRecord>) => swapRecord(quote, walletId, id, now, status, extra)

  if (!isQuoteUsable(quote, now)) return record("expired", { failureReason: "Quote expired before submission." })

  const route = deps.executionRoute(quote.id)
  const input = deps.assets.find((a) => a.id === quote.inputAssetId)
  const output = deps.assets.find((a) => a.id === quote.outputAssetId)
  const router = route ? venueRouter(deps.contracts, route.venue) : null
  const routers = (deps.routers ?? routerAddresses)(deps.contracts.chainId)
  if (!route || !input || !output || !router || !routers) return record("failed", { failureReason: "This quote can no longer be sent." })
  const { fee, amountIn } = routeAmountIn(quote.inputAmount, input, deps.rules)
  if (amountIn !== route.amountIn) return record("failed", { failureReason: "This quote can no longer be sent." })

  const wallet = await deps.wallet()
  if (!wallet) return record("failed", { failureReason: "Connect a wallet to swap." })

  const tokenIn = route.route.tokens[0]!.address
  const inputNative = Boolean(input.isNative)
  const recorder = deps.recordIntent ?? recordSubmittedIntent
  const recordSent = (kind: string) => (hash: Hex) =>
    recordSentHashes(recorder, { chainId: deps.contracts.chainId, wallet: wallet.account, kind, hashes: [hash] })
  try {
    const deadline = (await deps.chain.latestBlockTimestamp()) + SWAP_DEADLINE_SECONDS
    let approvalHash: Hex | undefined
    const pull = inputNative
      ? NO_PULL
      : await buildPull({
          chain: deps.chain,
          wallet,
          spender: routers.actionRouter,
          permit2: routers.permit2,
          legs: [
            { token: tokenIn, amount: route.amountIn },
            { token: tokenIn, amount: fee },
          ],
          deadline,
          ...(deps.permit2Nonce ? { nonce: deps.permit2Nonce } : {}),
          onApproval: (hash) => {
            approvalHash = hash
            recordSent("approve")(hash)
          },
        })
    const call = swapRouterCall({
      route,
      router,
      minOut: minimumOut(route.amountOut, quote.slippageBps),
      deadline,
      fee,
      pull,
      inputNative,
      outputNative: Boolean(output.isNative),
    })
    const sent = await sendRouterCall({
      chain: deps.chain,
      wallet,
      call: { to: routers.actionRouter, ...call },
      onSubmitted: recordSent("swap"),
    })
    const hashes = { swapTransactionHash: sent.hash, ...(approvalHash ? { approvalTransactionHash: approvalHash } : {}) }
    if (sent.status !== "success") return record("failed", { ...hashes, failureReason: "Swap transaction reverted." })
    return record("confirmed", { ...hashes, confirmedAt: deps.now?.() ?? Date.now() })
  } catch (error) {
    if (isUserRejection(error)) return record("rejected", { failureReason: "User rejected swap." })
    if (error instanceof RouterCallRejectedError) return record("failed", { failureReason: "Swap transaction reverted." })
    return record("failed", { failureReason: "Swap transaction failed." })
  }
}
