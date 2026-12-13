import { encodeFunctionData, formatUnits, parseAbi, type Address, type Hex } from "viem"
import type { OrderToSubmit, QuoteResults } from "@cowprotocol/cow-sdk"
import { recordSentHashes, recordSubmittedIntent, type IntentRecorder } from "@/app/lib/intents/record-intent"
import { approveCall, ERC20_PERMIT_ABI, signTokenPermit, type RouterChain, type RouterWallet, type TypedDataRequest } from "@/app/lib/routers/pull"
import { sendRouterCall } from "@/app/lib/routers/send"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
import { loadCowSdk, type CowHook, type CowOrderQuote, type CowSwapProvider } from "./providers/cow-swap"
import { isQuoteUsable, type SwapQuote, type SwapTransactionRecord, type SwapTransactionStatus } from "./quote-types"

/**
 * Sends a quoted swap as a CoW Protocol order (contracts/design/routers.md, decision 9). The order is the one quoted,
 * partner fee and slippage in its appData; nothing passes through an Avana contract.
 *
 * 1. The quote is bound to the connected wallet: a quote made for another owner (a guest's) is quoted again for it.
 * 2. An ERC-20 input needs the CoW VaultRelayer's allowance. When it falls short, a wallet that signs EIP-712 and a token
 *    with EIP-2612 give it by a `permit` the order runs as a pre-hook (appData `metadata.hooks.pre`, quoted again with the
 *    hook); otherwise the wallet approves the VaultRelayer once, for an unlimited amount.
 * 3. The order is placed: signed with EIP-712 (`eth_signTypedData_v4`) and posted to the order book; from a
 *    smart-contract wallet posted as PRESIGN, then `setPreSignature(uid, true)` on GPv2Settlement; for native ETH,
 *    EthFlow's `createOrder` with the amount as value. A wallet that sends atomic batches and must approve posts the
 *    order as PRESIGN too, and sends the approval and `setPreSignature` as one batch: one wallet prompt.
 * 4. The order is read every 10 s until it is filled, cancelled or expired; a filled order's record carries the amount
 *    received and the settlement transaction.
 *
 * A quote quoted again (steps 1 and 2) is sent only when its minimum received is within 0.5 % of the one shown.
 */

export const COW_ORDER_POLL_MS = 10_000
/** Gas the settlement gives a `permit` pre-hook. */
export const PERMIT_HOOK_GAS = "80000"
/** Seconds after the order's validTo it is still read, for a fill indexed late. */
const FOLLOW_GRACE_SECONDS = 120

export const ETH_FLOW_ABI = parseAbi([
  "function createOrder((address buyToken, address receiver, uint256 sellAmount, uint256 buyAmount, bytes32 appData, uint256 feeAmount, uint32 validTo, bool partiallyFillable, int64 quoteId) order) payable returns (bytes32 orderHash)",
])
const PERMIT_ABI = parseAbi([
  "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
])

export type CowContracts = { vaultRelayer: Address; ethFlow: Address; settlement: Address }

export type CowOrderState = { status: string; executedBuyAmount: string }

export type ContractCall = { to: Address; data: Hex; value?: bigint }

/** What sending asks of CoW Protocol. The default is the SDK and its order book (`cowOrderClient`). */
export type CowOrderClient = {
  contracts(chainId: number): Promise<CowContracts>
  /** Posts a signed (or PRESIGN) order, its appData uploaded; resolves with its uid. */
  submitOrder(chainId: number, order: OrderToSubmit, signature: string): Promise<string>
  /** Uploads the order's appData, so an EthFlow order's hash resolves to it. */
  uploadAppData(chainId: number, results: QuoteResults): Promise<void>
  /** The EthFlow order of a native-input quote: its uid and the `createOrder` call. */
  ethFlowOrder(chainId: number, results: QuoteResults): Promise<{ orderId: string; call: ContractCall }>
  /** `GPv2Settlement.setPreSignature(uid, true)`. */
  preSignCall(chainId: number, orderId: string): Promise<ContractCall>
  /** The order's state; null while the order book does not know it yet (an EthFlow order before it is indexed). */
  order(chainId: number, orderId: string): Promise<CowOrderState | null>
  /** The settlement transaction of a filled order. */
  settlementTransaction(chainId: number, orderId: string): Promise<Hex | null>
}

/** The chain the swap is sent on: the router chain's reads, receipts and simulation, and contract code. */
export type SwapChain = RouterChain & { getCode(address: Address): Promise<Hex | undefined> }

export type SwapWallet = RouterWallet

export type SwapExecutionDeps = {
  chainId: number
  chain: SwapChain
  wallet(): Promise<SwapWallet | null>
  provider: Pick<CowSwapProvider, "orderQuote" | "requote">
  cow?: CowOrderClient
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  newId?: (prefix: string) => string
  /** Reports each sent transaction to Convex; defaults to `recordSubmittedIntent`, which does nothing without a session. */
  recordIntent?: IntentRecorder
}

/** The approval step the swap screens still offer: always complete, since sending gives the allowance it needs. */
export type SwapApprovalResult = {
  status: "approval_confirmed" | "rejected" | "failed"
  hash: string | null
  failureReason: string | null
}

class QuoteChangedError extends Error {}
export class TransactionRevertedError extends Error {}

const lower = (value: string) => value.toLowerCase()

/** CoW Explorer's path of each chain whose explorer is known. */
const EXPLORER_PATHS: Readonly<Record<number, string>> = { 1: "", 100: "gc/", 8453: "base/", 42161: "arb1/", 11155111: "sepolia/" }

/** The order on CoW Explorer; undefined on a chain whose explorer path is not known. */
export function cowOrderUrl(chainId: number, orderId: string): string | undefined {
  const path = EXPLORER_PATHS[chainId]
  return path === undefined ? undefined : `https://explorer.cow.fi/${path}orders/${orderId}`
}

/**
 * The order book body of a quoted order (`getOrderToSubmit` of @cowprotocol/cow-sdk, which refuses PRESIGN): the
 * quote's order to sign, its owner and signing scheme, the quote id, and the full appData with its hash.
 */
export function orderBody(results: QuoteResults, owner: Address, signingScheme: "eip712" | "presign"): OrderToSubmit {
  return {
    ...results.orderToSign,
    from: owner,
    signingScheme: signingScheme as OrderToSubmit["signingScheme"],
    quoteId: results.quoteResponse.id ?? null,
    appData: results.appDataInfo.fullAppData,
    appDataHash: results.appDataInfo.appDataKeccak256,
  }
}

/** A requoted order is sent only when its minimum received is within 0.5 % of the minimum the user saw. */
export function acceptRequote(shown: CowOrderQuote, requoted: CowOrderQuote): CowOrderQuote {
  const before = shown.results.amountsAndCosts.afterSlippage.buyAmount
  const after = requoted.results.amountsAndCosts.afterSlippage.buyAmount
  if (after * 1000n < before * 995n) throw new QuoteChangedError()
  return requoted
}

/** Whether the wallet is a smart contract (signs PRESIGN); an EIP-7702 delegated account signs as its key. */
export async function isContractWallet(chain: Pick<SwapChain, "getCode">, account: Address): Promise<boolean> {
  const code = await chain.getCode(account)
  return Boolean(code && code !== "0x" && !lower(code).startsWith("0xef0100"))
}

/** The `permit` pre-hook giving the VaultRelayer exactly `amount`; null when the token has no EIP-2612. */
export async function permitHook(
  chain: SwapChain,
  wallet: SwapWallet,
  token: Address,
  vaultRelayer: Address,
  amount: bigint,
  deadline: bigint,
): Promise<CowHook | null> {
  const permit = await signTokenPermit(chain, wallet, token, vaultRelayer, amount, deadline)
  if (!permit) return null
  return {
    target: token,
    callData: encodeFunctionData({
      abi: PERMIT_ABI,
      functionName: "permit",
      args: [wallet.account, vaultRelayer, amount, deadline, permit.v, permit.r, permit.s],
    }),
    gasLimit: PERMIT_HOOK_GAS,
  }
}

/**
 * Approves `spender` (CoW's VaultRelayer, or Permit2 for a Uniswap swap) for exactly `amount`, never unlimited; a token
 * that refuses a change from a non-zero allowance is reset first.
 */
export async function approveExact(
  chain: SwapChain,
  wallet: SwapWallet,
  token: Address,
  spender: Address,
  amount: bigint,
  current: bigint,
  onSent: (hash: Hex) => void,
): Promise<Hex> {
  const approve = (amount: bigint): ContractCall => ({
    to: token,
    data: encodeFunctionData({ abi: ERC20_PERMIT_ABI, functionName: "approve", args: [spender, amount] }),
  })
  const send = async (call: ContractCall) => {
    const hash = await wallet.sendTransaction(call)
    onSent(hash)
    if ((await chain.waitForReceipt(hash)).status !== "success") throw new TransactionRevertedError()
    return hash
  }
  if (current > 0n) {
    const simulated = await chain.call({ account: wallet.account, ...approve(amount) })
    if (!simulated.ok) await send(approve(0n))
  }
  return send(approve(amount))
}

export function defaultId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}

/** The record of a sent swap, from its quote; `extra` carries the hashes and the outcome. */
export function swapRecord(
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
    outputAmount: 0,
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

const TERMINAL = new Set(["fulfilled", "cancelled", "expired"])

/** Reads the order every `COW_ORDER_POLL_MS` until it is filled, cancelled or expired (or past its validTo). */
async function followOrder(deps: SwapExecutionDeps, cow: CowOrderClient, orderId: string, validTo: number): Promise<CowOrderState> {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const until = (validTo + FOLLOW_GRACE_SECONDS) * 1000
  for (;;) {
    const state = await cow.order(deps.chainId, orderId).catch(() => null)
    if (state && TERMINAL.has(state.status)) return state
    if (now() > until) return { status: "expired", executedBuyAmount: "0" }
    await sleep(COW_ORDER_POLL_MS)
  }
}

/**
 * Sends a quoted swap as a CoW order and follows it to its end. Resolves with the swap's record, never throws.
 */
export async function sendSwap(deps: SwapExecutionDeps, quote: SwapQuote, walletId: string): Promise<SwapTransactionRecord> {
  const now = deps.now?.() ?? Date.now()
  const id = (deps.newId ?? defaultId)("swap")
  const record = (status: SwapTransactionStatus, extra?: Partial<SwapTransactionRecord>) => swapRecord(quote, walletId, id, now, status, extra)

  if (!isQuoteUsable(quote, now)) return record("expired", { failureReason: "Quote expired before submission." })
  const shown = deps.provider.orderQuote(quote.id)
  if (!shown) return record("failed", { failureReason: "This quote can no longer be sent." })
  const wallet = await deps.wallet()
  if (!wallet) return record("failed", { failureReason: "Connect a wallet to swap." })

  const cow = deps.cow ?? cowOrderClient()
  const recorder = deps.recordIntent ?? recordSubmittedIntent
  const recordSent = (kind: string) => (hash: Hex) =>
    recordSentHashes(recorder, { chainId: deps.chainId, wallet: wallet.account, kind, hashes: [hash] })
  const hashes: Partial<SwapTransactionRecord> = {}
  try {
    const contracts = await cow.contracts(deps.chainId)
    const native = shown.params.sell.isNative
    const contractWallet = await isContractWallet(deps.chain, wallet.account)
    let order = shown
    if (lower(order.params.owner) !== lower(wallet.account)) {
      order = acceptRequote(shown, await deps.provider.requote(order, { owner: wallet.account }))
    }

    // A batching wallet whose allowance is short: the approval and the order's pre-signature go out as one batch.
    let batchedApproval: ContractCall[] = []
    if (!native) {
      const token = order.params.sell.address
      const sellAmount = BigInt(order.results.orderToSign.sellAmount)
      const allowance = (await deps.chain.readContract({
        address: token,
        abi: ERC20_PERMIT_ABI,
        functionName: "allowance",
        args: [wallet.account, contracts.vaultRelayer],
      })) as bigint
      if (allowance < sellAmount && wallet.batch) {
        // Tokens such as USDT refuse to change a non-zero allowance. Exactly the order's sell amount, the most the
        // VaultRelayer pulls for it: an unlimited approval in a batch read as an unneeded permission (8 Dec 2026).
        batchedApproval = [
          ...(allowance > 0n ? [approveCall(token, contracts.vaultRelayer, 0n)] : []),
          approveCall(token, contracts.vaultRelayer, sellAmount),
        ]
      } else if (allowance < sellAmount) {
        const deadline = (await deps.chain.latestBlockTimestamp()) + 7_200n
        const hook = contractWallet ? null : await permitHook(deps.chain, wallet, token, contracts.vaultRelayer, sellAmount, deadline)
        const hooked = hook ? await deps.provider.requote(order, { owner: wallet.account, preHooks: [hook] }).catch(() => null) : null
        if (hooked) order = acceptRequote(shown, hooked)
        else {
          hashes.approvalTransactionHash = await approveExact(deps.chain, wallet, token, contracts.vaultRelayer, sellAmount, allowance, (hash) => {
            hashes.approvalTransactionHash = hash
            recordSent("approve")(hash)
          })
        }
      }
    }

    const { results } = order
    let orderId: string
    const sendPlacing = async (call: ContractCall) => {
      const hash = await wallet.sendTransaction(call)
      hashes.orderTransactionHash = hash
      recordSent("swap")(hash)
      if ((await deps.chain.waitForReceipt(hash)).status !== "success") throw new TransactionRevertedError()
    }
    if (native) {
      await cow.uploadAppData(deps.chainId, results)
      const ethFlow = await cow.ethFlowOrder(deps.chainId, results)
      orderId = ethFlow.orderId
      await sendPlacing(ethFlow.call)
    } else if (wallet.batch && batchedApproval.length > 0) {
      orderId = await cow.submitOrder(deps.chainId, orderBody(results, wallet.account, "presign"), wallet.account)
      wallet.batch.queued.push(...batchedApproval)
      const sent = await sendRouterCall({
        chain: deps.chain,
        wallet,
        call: await cow.preSignCall(deps.chainId, orderId),
        onSubmitted: (hash) => {
          hashes.orderTransactionHash = hash
          recordSent("swap")(hash)
        },
      })
      if (sent.status !== "success") throw new TransactionRevertedError()
    } else if (contractWallet) {
      orderId = await cow.submitOrder(deps.chainId, orderBody(results, wallet.account, "presign"), wallet.account)
      await sendPlacing(await cow.preSignCall(deps.chainId, orderId))
    } else {
      const signature = await wallet.signTypedData(results.orderTypedData as unknown as TypedDataRequest)
      orderId = await cow.submitOrder(deps.chainId, orderBody(results, wallet.account, "eip712"), signature)
    }
    const orderUrl = cowOrderUrl(deps.chainId, orderId)
    Object.assign(hashes, { orderId, ...(orderUrl ? { orderUrl } : {}) })

    const state = await followOrder(deps, cow, orderId, Number(results.orderToSign.validTo))
    if (state.status === "fulfilled") {
      const settlement = await cow.settlementTransaction(deps.chainId, orderId).catch(() => null)
      return record("confirmed", {
        ...hashes,
        ...(settlement ? { swapTransactionHash: settlement } : {}),
        outputAmount: Number(formatUnits(BigInt(state.executedBuyAmount), order.params.buy.decimals)),
        confirmedAt: deps.now?.() ?? Date.now(),
      })
    }
    if (state.status === "cancelled") return record("failed", { ...hashes, failureReason: "The order was cancelled." })
    return record("expired", { ...hashes, failureReason: "The order expired before it was filled." })
  } catch (error) {
    if (isUserRejection(error)) return record("rejected", { ...hashes, failureReason: "User rejected swap." })
    if (error instanceof QuoteChangedError)
      return record("failed", { ...hashes, failureReason: "The quote changed. Review the updated amount before continuing." })
    if (error instanceof TransactionRevertedError) return record("failed", { ...hashes, failureReason: "Swap transaction reverted." })
    return record("failed", { ...hashes, failureReason: "Swap failed." })
  }
}

// ─── The SDK's order book, loaded on first use ───

/** The CoW order book of a chain (prod), its contract addresses and its EthFlow orders, through @cowprotocol/cow-sdk. */
export function cowOrderClient(): CowOrderClient {
  const books = new Map<number, InstanceType<Awaited<ReturnType<typeof loadCowSdk>>["cow"]["OrderBookApi"]>>()
  const book = async (chainId: number) => {
    const { cow } = await loadCowSdk()
    let api = books.get(chainId)
    if (!api) {
      api = new cow.OrderBookApi({ chainId: chainId as never, env: "prod" })
      books.set(chainId, api)
    }
    return { cow, api }
  }
  const exists = async (chainId: number, orderId: string) => {
    const { api } = await book(chainId)
    return api.getOrder(orderId).then(
      () => true,
      () => false,
    )
  }
  return {
    async contracts(chainId) {
      const { cow } = await loadCowSdk()
      const id = chainId as keyof typeof cow.COW_PROTOCOL_VAULT_RELAYER_ADDRESS
      return {
        vaultRelayer: cow.COW_PROTOCOL_VAULT_RELAYER_ADDRESS[id] as Address,
        ethFlow: cow.ETH_FLOW_ADDRESSES[id] as Address,
        settlement: cow.COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS[id] as Address,
      }
    },
    async submitOrder(chainId, order, signature) {
      const { cow, api } = await book(chainId)
      return (await cow.postSignedOrder(api, order, signature)).orderId
    },
    async uploadAppData(chainId, results) {
      const { api } = await book(chainId)
      await api.uploadAppData(results.appDataInfo.appDataKeccak256, results.appDataInfo.fullAppData)
    },
    async ethFlowOrder(chainId, results) {
      const { cow } = await loadCowSdk()
      const id = chainId as keyof typeof cow.ETH_FLOW_ADDRESSES
      const quoteId = results.quoteResponse.id
      if (typeof quoteId !== "number") throw new Error("An EthFlow order needs the quote's id.")
      // Same parameters within one validTo give the same uid; a taken uid is moved by one unit of buy amount.
      let order = results.orderToSign
      let orderId = await cow.calculateUniqueOrderId(id, order)
      for (let attempt = 0; attempt < 5 && (await exists(chainId, orderId)); attempt++) {
        order = { ...order, buyAmount: (BigInt(order.buyAmount) - 1n).toString() }
        orderId = await cow.calculateUniqueOrderId(id, order)
      }
      const data = encodeFunctionData({
        abi: ETH_FLOW_ABI,
        functionName: "createOrder",
        args: [
          {
            buyToken: order.buyToken as Address,
            receiver: order.receiver as Address,
            sellAmount: BigInt(order.sellAmount),
            buyAmount: BigInt(order.buyAmount),
            appData: results.appDataInfo.appDataKeccak256 as Hex,
            feeAmount: BigInt(order.feeAmount),
            validTo: Number(order.validTo),
            partiallyFillable: order.partiallyFillable,
            quoteId: BigInt(quoteId),
          },
        ],
      })
      return { orderId, call: { to: cow.ETH_FLOW_ADDRESSES[id] as Address, data, value: BigInt(order.sellAmount) } }
    },
    async preSignCall(chainId, orderId) {
      const { cow } = await loadCowSdk()
      const call = cow.getPreSignCallData(chainId as never, orderId)
      return { to: call.to as Address, data: call.data as Hex }
    },
    async order(chainId, orderId) {
      const { api } = await book(chainId)
      try {
        const order = await api.getOrder(orderId)
        return { status: String(order.status), executedBuyAmount: String(order.executedBuyAmount) }
      } catch {
        return null
      }
    },
    async settlementTransaction(chainId, orderId) {
      const { api } = await book(chainId)
      const trades = await api.getTrades({ orderUid: orderId })
      return (trades.find((trade) => trade.txHash)?.txHash as Hex | undefined) ?? null
    },
  }
}
