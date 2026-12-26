import { decodeEventLog, encodeFunctionData, formatUnits, maxUint256, parseAbi, type Address, type Hex, type Log } from "viem"
import { recordSentHashes, recordSubmittedIntent, type IntentRecorder } from "@/app/lib/intents/record-intent"
import type { CallMode } from "@/app/lib/routers/atomic-batch"
import { approveCall, ERC20_PERMIT_ABI, type CallQueue, type RouterReads } from "@/app/lib/routers/pull"
import { AtomicBatchRefusedError, RouterCallRejectedError, sendRouterCall } from "@/app/lib/routers/send"
import { reportWalletReplan, reportWalletStep, TRANSACTION_STEP, walletWindows, type WalletStep } from "@/app/lib/routers/wallet-steps"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
import { isStillPending, SendCancelledError, SendNotFoundError } from "@/app/lib/routers/send-messages"
import { deadlineSeconds } from "@/app/lib/settings/app-settings"
import type { UniswapOrderQuote, UniswapSwapConfig, UniswapSwapProvider, UniswapToken } from "./providers/uniswap"
import {
  ADDRESS_THIS,
  MSG_SENDER,
  PERMIT_SINGLE_TYPES,
  UR_COMMAND,
  encodeUniversalRouterExecute,
  payPortionInput,
  permit2PermitInput,
  sweepInput,
  v3SwapExactInInput,
  v4SwapInput,
  type PermitSingle,
  type UniversalRouterCommand,
} from "./providers/universal-router"
import { isQuoteUsable, type SwapQuote, type SwapTransactionRecord, type SwapTransactionStatus } from "./quote-types"
import {
  TransactionRevertedError,
  defaultId,
  swapRecord,
  type SwapChain,
  type SwapWallet,
} from "./swap-execution"

/**
 * Sends a quoted Uniswap swap on Ethereum Sepolia as one Universal Router `execute`, and waits for it.
 *
 * 1. An ERC-20 input is paid through Permit2: the token is approved to Permit2 once (unlimited, the one extra
 *    transaction, never again for that token on that chain), and the router's Permit2 allowance is signed for this
 *    swap's amount (a `PermitSingle`, sent as the call's first command) unless what is left of it covers the amount.
 *    Native ETH is the call's value.
 *    A wallet that sends atomic batches instead transfers exactly the input to the router in the same batch as the
 *    call (ETH sold as WETH is wrapped there first), and the router pays from its own balance: no approval, no
 *    signature, one wallet window. The batch holds one Universal Router swap, which wallets show as a swap. The
 *    transfer never goes out on its own: a batch the wallet turns down is sent again the Permit2 way.
 * 2. The call swaps along the quoted route (V4_SWAP, or V3_SWAP_EXACT_IN), takes Avana's front-end fee as a portion of
 *    the output, and gives the wallet the rest, at least the minimum the review showed; less than that reverts.
 */

export const PERMIT2_ALLOWANCE_ABI = parseAbi([
  "function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
])

const TRANSFER_EVENT_ABI = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"])
const ERC20_TRANSFER_ABI = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"])

export type UniswapExecutionDeps = {
  chainId: number
  chain: SwapChain
  wallet(): Promise<SwapWallet | null>
  provider: Pick<UniswapSwapProvider, "orderQuote">
  config: Pick<UniswapSwapConfig, "universalRouter" | "permit2">
  now?: () => number
  newId?: (prefix: string) => string
  /** Reports each sent transaction to Convex; defaults to `recordSubmittedIntent`, which does nothing without a session. */
  recordIntent?: IntentRecorder
  /** Seconds the call and its Permit2 signature stay valid; Settings → Transaction deadline when not given. */
  deadlineSeconds?: number
}

/** A signed `PermitSingle` for the router, sent as the call's PERMIT2_PERMIT command. */
export type SignedPermit = { permit: PermitSingle; signature: Hex }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * The router's commands for a quoted swap, after the Permit2 permit when one is signed. A v4 route runs as one
 * V4_SWAP: the swap, the input settled from the wallet, the fee's portion of the output, then the rest to the wallet.
 * A v3 route without a fee pays the wallet directly; with one, the output stays in the router, which pays the fee's
 * portion and sweeps the rest to the wallet.
 */
export function uniswapSwapCommands(
  order: UniswapOrderQuote,
  permit: SignedPermit | null,
  /** The input was transferred to the router in the same batch: it pays from its own balance, no Permit2. */
  prepaid = false,
): UniversalRouterCommand[] {
  const commands: UniversalRouterCommand[] = []
  if (permit) commands.push({ command: UR_COMMAND.PERMIT2_PERMIT, input: permit2PermitInput(permit.permit, permit.signature) })
  const { route } = order
  if (route.venue === "uniswap-v4") {
    commands.push({
      command: UR_COMMAND.V4_SWAP,
      input: v4SwapInput({
        params: { currencyIn: route.currencyIn, path: route.path, amountIn: order.amountIn, amountOutMinimum: order.minAmountOut },
        currencyOut: route.currencyOut,
        minAmountOut: order.minReceived,
        fee: order.fee,
        prepaid,
      }),
    })
    return commands
  }
  if (!order.fee) {
    commands.push({
      command: UR_COMMAND.V3_SWAP_EXACT_IN,
      input: v3SwapExactInInput({
        recipient: MSG_SENDER,
        amountIn: order.amountIn,
        amountOutMin: order.minReceived,
        path: route.path,
        payerIsUser: !prepaid,
      }),
    })
    return commands
  }
  commands.push(
    {
      command: UR_COMMAND.V3_SWAP_EXACT_IN,
      input: v3SwapExactInInput({
        recipient: ADDRESS_THIS,
        amountIn: order.amountIn,
        amountOutMin: order.minAmountOut,
        path: route.path,
        payerIsUser: !prepaid,
      }),
    },
    { command: UR_COMMAND.PAY_PORTION, input: payPortionInput(order.buy.address, order.fee.recipient, order.fee.bips) },
    { command: UR_COMMAND.SWEEP, input: sweepInput(order.buy.address, MSG_SENDER, order.minReceived) },
  )
  return commands
}

/**
 * Gives the router what it needs to pay for an ERC-20 input through Permit2 (step 1 of the module comment): the
 * approval to Permit2 when missing, and a signed `PermitSingle` when the router's Permit2 allowance does not cover the
 * amount or has expired; null when nothing needs signing.
 */
export async function permitForSwap(args: {
  chain: SwapChain
  wallet: SwapWallet
  permit2: Address
  router: Address
  token: Address
  amount: bigint
  /** The call's deadline: also the permit's expiration and signature deadline. */
  deadline: bigint
  onApproval: (hash: Hex) => void
}): Promise<SignedPermit | null> {
  const { chain, wallet, permit2, router, token, amount, deadline } = args
  const toPermit2 = (await chain.readContract({
    address: token,
    abi: ERC20_PERMIT_ABI,
    functionName: "allowance",
    args: [wallet.account, permit2],
  })) as bigint
  // Permit2 is approved once, for good, as Uniswap's own app does: each swap after it is one Permit2 signature for
  // exactly its amount plus one router transaction, never a wallet batch.
  if (toPermit2 < amount) {
    const approve = async (value: bigint) => {
      const kind = value === 0n ? "reset" : "approve"
      reportWalletStep({ kind, token, phase: "waiting" })
      const hash = await wallet.sendTransaction(approveCall(token, permit2, value))
      args.onApproval(hash)
      if ((await chain.waitForReceipt(hash)).status !== "success") throw new TransactionRevertedError()
      reportWalletStep({ kind, token, phase: "done" })
    }
    // Tokens such as USDT refuse to change a non-zero allowance: zeroed first only then.
    if (toPermit2 > 0n && !(await chain.call({ account: wallet.account, ...approveCall(token, permit2, maxUint256) })).ok) await approve(0n)
    await approve(maxUint256)
  }

  const [allowed, expiration, nonce] = (await chain.readContract({
    address: permit2,
    abi: PERMIT2_ALLOWANCE_ABI,
    functionName: "allowance",
    args: [wallet.account, token, router],
  })) as readonly [bigint, number, number]
  const now = await chain.latestBlockTimestamp()
  if (allowed >= amount && BigInt(expiration) > now) return null

  // Exactly this swap's amount, for as long as the call is valid: the router can never pull more with it.
  const permit: PermitSingle = {
    details: { token, amount, expiration: Number(deadline), nonce: Number(nonce) },
    spender: router,
    sigDeadline: deadline,
  }
  reportWalletStep({ kind: "signature", phase: "waiting" })
  const signature = await wallet.signTypedData({
    domain: { name: "Permit2", chainId: wallet.chainId, verifyingContract: permit2 },
    types: PERMIT_SINGLE_TYPES,
    primaryType: "PermitSingle",
    message: permit,
  })
  reportWalletStep({ kind: "signature", phase: "done" })
  return { permit, signature }
}

/**
 * The wallet prompts `sendUniswapSwap` asks for, from the same reads, sending nothing: one window for a wallet that
 * batches; otherwise the wrap of ETH sold as WETH, Permit2's one-time approval (a reset first for a token that needs
 * it), the `PermitSingle` signature when the router's Permit2 allowance falls short, then the swap.
 */
export async function planUniswapSwapSteps(args: {
  chain: RouterReads & Pick<SwapChain, "call" | "latestBlockTimestamp">
  account: Address
  order: Pick<UniswapOrderQuote, "sell" | "amountIn" | "wrap">
  permit2: Address
  router: Address
  symbol?: string
  mode: CallMode | null
}): Promise<WalletStep[]> {
  const { chain, account, order, permit2, router, mode } = args
  const wrap: WalletStep[] = order.wrap ? [{ kind: "transaction", purpose: "wrap" }] : []
  if (order.sell.isNative) return walletWindows([...wrap, TRANSACTION_STEP], mode)
  // A batching wallet transfers the input to the router with the swap, in one window: no approval, no signature.
  if (mode === "atomic") return walletWindows([...wrap, { kind: "transaction", purpose: "transfer" }, TRANSACTION_STEP], mode)
  const token = order.sell.address
  const named = { token, ...(args.symbol ? { symbol: args.symbol } : {}) }
  const steps: WalletStep[] = [...wrap]
  const toPermit2 = (await chain.readContract({ address: token, abi: ERC20_PERMIT_ABI, functionName: "allowance", args: [account, permit2] })) as bigint
  if (toPermit2 < order.amountIn) {
    if (toPermit2 > 0n && !(await chain.call({ account, ...approveCall(token, permit2, maxUint256) })).ok) steps.push({ kind: "reset", ...named, oneTime: true })
    steps.push({ kind: "approve", ...named, oneTime: true })
  }
  const [allowed, expiration] = (await chain.readContract({
    address: permit2,
    abi: PERMIT2_ALLOWANCE_ABI,
    functionName: "allowance",
    args: [account, token, router],
  })) as readonly [bigint, number, number]
  if (allowed < order.amountIn || BigInt(expiration) <= (await chain.latestBlockTimestamp())) steps.push({ kind: "signature" })
  return [...steps, TRANSACTION_STEP]
}

/** What the wallet received of `buy`, from the swap's Transfer logs; null for native ETH, which logs no Transfer. */
export function receivedAmount(logs: readonly Log[], buy: UniswapToken, account: Address): bigint | null {
  if (buy.isNative) return null
  let total = 0n
  let found = false
  for (const log of logs) {
    if (!same(log.address, buy.address)) continue
    try {
      const event = decodeEventLog({ abi: TRANSFER_EVENT_ABI, data: log.data, topics: log.topics })
      if (event.eventName === "Transfer" && same(event.args.to, account)) {
        total += event.args.value
        found = true
      }
    } catch {
      // Another event of the token.
    }
  }
  return found ? total : null
}


/** `WETH.deposit()`: wraps the call's value. */
const WETH_DEPOSIT_DATA = encodeFunctionData({
  abi: [{ type: "function", name: "deposit", stateMutability: "payable", inputs: [], outputs: [] }] as const,
  functionName: "deposit",
})

/** Sends a quoted Uniswap swap and waits for it. Resolves with the swap's record, never throws. */
export async function sendUniswapSwap(
  deps: UniswapExecutionDeps,
  quote: SwapQuote,
  walletId: string,
): Promise<SwapTransactionRecord> {
  const now = deps.now?.() ?? Date.now()
  const id = (deps.newId ?? defaultId)("swap")
  const record = (status: SwapTransactionStatus, extra?: Partial<SwapTransactionRecord>) =>
    swapRecord(quote, walletId, id, now, status, extra)

  if (!isQuoteUsable(quote, now)) return record("expired", { failureReason: "Quote expired before submission." })
  const order = deps.provider.orderQuote(quote.id)
  if (!order) return record("failed", { failureReason: "This quote can no longer be sent." })
  const wallet = await deps.wallet()
  if (!wallet) return record("failed", { failureReason: "Connect a wallet to swap." })

  const recorder = deps.recordIntent ?? recordSubmittedIntent
  const recordSent = (kind: string) => (hash: Hex) =>
    recordSentHashes(recorder, { chainId: deps.chainId, wallet: wallet.account, kind, hashes: [hash] })
  const hashes: Partial<SwapTransactionRecord> = {}
  try {
    const router = deps.config.universalRouter
    const deadline = (await deps.chain.latestBlockTimestamp()) + BigInt(deps.deadlineSeconds ?? deadlineSeconds())
    const onSent = (hash: Hex) => {
      hashes.swapTransactionHash = hash
      recordSent("swap")(hash)
    }
    /** Builds the swap, through one atomic `batch` or without one, and sends it. */
    const send = async (batch: CallQueue | null) => {
      const prepaid = batch !== null && !order.sell.isNative
      const wrapCall = { to: order.sell.address, data: WETH_DEPOSIT_DATA, value: order.amountIn }
      if (order.wrap && batch) batch.queued.push({ ...wrapCall, step: { kind: "transaction", purpose: "wrap" } })
      else if (order.wrap) {
        // ETH sold as WETH: wrap the amount first, as its own transaction.
        reportWalletStep({ kind: "transaction", purpose: "wrap", phase: "waiting" })
        const hash = await wallet.sendTransaction(wrapCall)
        if ((await deps.chain.waitForReceipt(hash)).status !== "success") throw new TransactionRevertedError()
        reportWalletStep({ kind: "transaction", purpose: "wrap", phase: "done" })
      }
      if (prepaid && batch) {
        // Only inside one atomic batch: the transfer and the swap land together or not at all.
        batch.queued.push({
          to: order.sell.address,
          data: encodeFunctionData({ abi: ERC20_TRANSFER_ABI, functionName: "transfer", args: [router, order.amountIn] }),
          atomicOnly: true,
        })
      }
      const permit = order.sell.isNative || prepaid
        ? null
        : await permitForSwap({
            chain: deps.chain,
            wallet,
            permit2: deps.config.permit2,
            router,
            token: order.sell.address,
            amount: order.amountIn,
            deadline,
            onApproval: (hash) => {
              hashes.approvalTransactionHash = hash
              recordSent("approve")(hash)
            },
          })
      const call = {
        to: router,
        data: encodeUniversalRouterExecute(uniswapSwapCommands(order, permit, prepaid), deadline),
        ...(order.sell.isNative ? { value: order.amountIn } : {}),
      }
      // The send waits for the wallet's pending transactions and simulates the swap right before the wallet is asked,
      // so one that would revert on the new state is never sent.
      return sendRouterCall({ chain: deps.chain, wallet, call, onSubmitted: onSent })
    }
    let receipt: Awaited<ReturnType<typeof sendRouterCall>>
    try {
      // A batching wallet: the wrap, the transfer and the swap as one atomic batch, one prompt. Any other: the swap alone.
      receipt = await send(wallet.batch?.mode === "atomic" ? wallet.batch : null)
    } catch (error) {
      // Turned down before anything was sent: the Permit2 way instead, the input never left in the router.
      if (!(error instanceof AtomicBatchRefusedError)) throw error
      // The card lists the prompts of the Permit2 way in place of the one window it planned.
      const fallback = await planUniswapSwapSteps({
        chain: deps.chain,
        account: wallet.account,
        order,
        permit2: deps.config.permit2,
        router,
        symbol: order.sell.symbol,
        mode: null,
      }).catch(() => null)
      if (fallback) reportWalletReplan(fallback)
      receipt = await send(null)
    }
    if (receipt.status !== "success") throw new TransactionRevertedError()
    const received = receivedAmount(receipt.logs, order.buy, wallet.account)
    return record("confirmed", {
      ...hashes,
      outputAmount: received !== null ? Number(formatUnits(received, order.buy.decimals)) : quote.estimatedOutputAmount,
      confirmedAt: deps.now?.() ?? Date.now(),
    })
  } catch (error) {
    if (isUserRejection(error)) return record("rejected", { ...hashes, failureReason: "User rejected swap." })
    if (error instanceof TransactionRevertedError) return record("failed", { ...hashes, failureReason: "Swap transaction reverted." })
    // The chain's own reason, in the user's words ("The price moved too far for this size…"): nothing was sent.
    if (error instanceof RouterCallRejectedError) return record("failed", { ...hashes, failureReason: error.message })
    // Sent and not settled yet: the swap stays pending, never failed.
    if (isStillPending(error) && error instanceof Error) return record("swap_pending", { ...hashes, failureReason: error.message })
    if (error instanceof SendCancelledError || error instanceof SendNotFoundError) return record("failed", { ...hashes, failureReason: error.message })
    return record("failed", { ...hashes, failureReason: "Swap failed." })
  }
}
