import { encodeEthFillOrder } from "@/app/lib/swap-system/eth-fill"
import { decodeEventLog, encodeFunctionData, formatUnits, parseAbi, type Address, type Hex, type Log } from "viem"
import { recordSentHashes, recordSubmittedIntent, type IntentRecorder } from "@/app/lib/intents/record-intent"
import { approveCall, ERC20_PERMIT_ABI } from "@/app/lib/routers/pull"
import { sendRouterCall } from "@/app/lib/routers/send"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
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
  approveExact,
  defaultId,
  swapRecord,
  type SwapChain,
  type SwapWallet,
} from "./swap-execution"

/**
 * Sends a quoted Uniswap swap on Ethereum Sepolia (A11) as one Universal Router `execute`, and waits for it.
 *
 * 1. An ERC-20 input is paid through Permit2: the token is approved to Permit2 once (unlimited, the one extra
 *    transaction, never again for that token on that chain), and the router's Permit2 allowance is signed for this
 *    swap's amount (a `PermitSingle`, sent as the call's first command) unless what is left of it covers the amount.
 *    Native ETH is the call's value.
 *    A wallet that sends atomic batches instead gets the Permit2 approval and the router's Permit2 allowance
 *    (`Permit2.approve`, no signature) in the same batch as the call: one wallet prompt.
 * 2. The call swaps along the quoted route (V4_SWAP, or V3_SWAP_EXACT_IN), takes Avana's front-end fee as a portion of
 *    the output, and gives the wallet the rest, at least the minimum the review showed; less than that reverts.
 */

export const PERMIT2_ALLOWANCE_ABI = parseAbi([
  "function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
])

const TRANSFER_EVENT_ABI = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"])

export type UniswapExecutionDeps = {
  chainId: number
  chain: SwapChain
  wallet(): Promise<SwapWallet | null>
  provider: Pick<UniswapSwapProvider, "orderQuote">
  config: Pick<UniswapSwapConfig, "universalRouter" | "permit2" | "ethFillKeeper">
  /** How long to wait for the keeper's payout of an ETH sell (#4), and how often to look. */
  keeperFillWaitMs?: number
  keeperFillPollMs?: number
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
  /** The input was transferred to the router in the same batch: it pays from its own balance, no Permit2 (#6). */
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
  if (toPermit2 < amount && wallet.batch) {
    // Tokens such as USDT refuse to change a non-zero allowance.
    if (toPermit2 > 0n) wallet.batch.queued.push(approveCall(token, permit2, 0n))
    // Exactly this swap's amount, which Permit2 hands the router in the same batch: no standing allowance is left.
    wallet.batch.queued.push(approveCall(token, permit2, amount))
  } else if (toPermit2 < amount) await approveExact(chain, wallet, token, permit2, amount, toPermit2, args.onApproval)

  const [allowed, expiration, nonce] = (await chain.readContract({
    address: permit2,
    abi: PERMIT2_ALLOWANCE_ABI,
    functionName: "allowance",
    args: [wallet.account, token, router],
  })) as readonly [bigint, number, number]
  const now = await chain.latestBlockTimestamp()
  if (allowed >= amount && BigInt(expiration) > now) return null
  if (wallet.batch) {
    // The same allowance as the signed permit (this amount, until the deadline), set on-chain in the batch.
    wallet.batch.queued.push({
      to: permit2,
      data: encodeFunctionData({ abi: PERMIT2_ALLOWANCE_ABI, functionName: "approve", args: [token, router, amount, Number(deadline)] }),
    })
    return null
  }

  // Exactly this swap's amount, for as long as the call is valid: the router can never pull more with it.
  const permit: PermitSingle = {
    details: { token, amount, expiration: Number(deadline), nonce: Number(nonce) },
    spender: router,
    sigDeadline: deadline,
  }
  const signature = await wallet.signTypedData({
    domain: { name: "Permit2", chainId: wallet.chainId, verifyingContract: permit2 },
    types: PERMIT_SINGLE_TYPES,
    primaryType: "PermitSingle",
    message: permit,
  })
  return { permit, signature }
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

const ERC20_TRANSFER_ABI = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"])

/** `token.transfer(to, amount)`, as a batch call. */
function transferCall(token: Address, to: Address, amount: bigint) {
  return { to: token, data: encodeFunctionData({ abi: ERC20_TRANSFER_ABI, functionName: "transfer", args: [to, amount] }) }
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
    if (order.keeperFill) {
      const keeper = deps.config.ethFillKeeper
      if (!keeper) return record("failed", { failureReason: "ETH sells are not available right now." })
      return await sendKeeperFill(deps, order, wallet, keeper, record, recordSent("swap"))
    }
    const router = deps.config.universalRouter
    const deadline = (await deps.chain.latestBlockTimestamp()) + BigInt(deps.deadlineSeconds ?? deadlineSeconds())
    // ETH sold as WETH: wrap the amount first, in the batch with the swap (one prompt), or as its own transaction.
    if (order.wrap) {
      const wrapCall = { to: order.sell.address, data: WETH_DEPOSIT_DATA, value: order.amountIn }
      if (wallet.batch) wallet.batch.queued.push(wrapCall)
      else {
        const hash = await wallet.sendTransaction(wrapCall)
        if ((await deps.chain.waitForReceipt(hash)).status !== "success") throw new TransactionRevertedError()
      }
    }
    // A batching wallet sends an ERC-20 input straight to the router in the same atomic batch: no Permit2 approvals,
    // which MetaMask flagged as an "Unnecessary permission" (#6). ETH sold as WETH keeps the Permit2 path.
    const prepaid = Boolean(wallet.batch) && !order.sell.isNative && !order.wrap
    if (prepaid) wallet.batch!.queued.push(transferCall(order.sell.address, router, order.amountIn))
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
    const onSent = (hash: Hex) => {
      hashes.swapTransactionHash = hash
      recordSent("swap")(hash)
    }
    let receipt: { status: "success" | "reverted"; logs: readonly Log[] }
    if (wallet.batch) {
      // The approvals queued above and the swap: one atomic batch, one prompt.
      receipt = await sendRouterCall({ chain: deps.chain, wallet, call, onSubmitted: onSent })
    } else {
      const hash = await wallet.sendTransaction(call)
      onSent(hash)
      receipt = await deps.chain.waitForReceipt(hash)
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
    return record("failed", { ...hashes, failureReason: "Swap failed." })
  }
}

const BALANCE_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "owner", type: "address" }], outputs: [{ type: "uint256" }] },
] as const

/**
 * #4: an ETH sell filled by the keeper. One plain transaction sends the ETH and the order; the keeper pays the token from
 * its stock within a block or two, or refunds the ETH. The swap is confirmed once the token lands in the wallet.
 */
async function sendKeeperFill(
  deps: UniswapExecutionDeps,
  order: UniswapOrderQuote,
  wallet: SwapWallet,
  keeper: Address,
  record: (status: SwapTransactionStatus, extra?: Partial<SwapTransactionRecord>) => SwapTransactionRecord,
  onSent: (hash: Hex) => void,
): Promise<SwapTransactionRecord> {
  const balance = async () =>
    (await deps.chain.readContract({ address: order.buy.address, abi: BALANCE_ABI, functionName: "balanceOf", args: [wallet.account] })) as bigint
  const before = await balance()
  const hash = await wallet.sendTransaction({
    to: keeper,
    value: order.amountIn,
    data: encodeEthFillOrder(order.route, order.buy.address, order.minReceived),
  })
  onSent(hash)
  if ((await deps.chain.waitForReceipt(hash)).status !== "success") throw new TransactionRevertedError()
  const waitMs = deps.keeperFillWaitMs ?? 180_000
  const pollMs = deps.keeperFillPollMs ?? 4_000
  for (let waited = 0; waited <= waitMs; waited += pollMs) {
    const now = await balance()
    if (now > before) {
      return record("confirmed", {
        swapTransactionHash: hash,
        outputAmount: Number(formatUnits(now - before, order.buy.decimals)),
        confirmedAt: deps.now?.() ?? Date.now(),
      })
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
  return record("failed", {
    swapTransactionHash: hash,
    failureReason: "Sent. The token or a refund of your ETH arrives in a few minutes.",
  })
}
