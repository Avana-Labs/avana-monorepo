import { toEventSelector, type Address, type Hex, type Log } from "viem"
import { isBatchUnsupported, markBatchRefused } from "./atomic-batch"
import type { CallQueue, QueuedCall, RouterCall, RouterChain, RouterWallet } from "./pull"
import { revertReason } from "./revert-reason"
import { APPROVAL_REVERTED, NO_TRANSACTION_RETURNED, StillPendingError, TRANSACTION_FAILED, TRANSACTION_REVERTED } from "./send-messages"
import { reportWalletReplan, reportWalletStep, TRANSACTION_STEP, type WalletStep } from "./wallet-steps"

/** The chain refused the router call in simulation, before the wallet was asked to send it: its message says why. */
export class RouterCallRejectedError extends Error {
  constructor(readonly cause?: unknown) {
    super(revertReason(cause))
    this.name = "RouterCallRejectedError"
  }
}

/** Gas sent as a share of the estimate. */
const GAS_HEADROOM_PCT = 125n

export type SentRouterCall = {
  hash: Hex
  status: "success" | "reverted"
  logs: readonly Log[]
  result: Hex
}

type SendArgs = {
  chain: RouterChain
  wallet: RouterWallet
  call: RouterCall
  onSubmitted?: (hash: Hex) => void
}

/**
 * The wallet turned down a batch whose calls must land together (a transfer to the swap router): nothing was sent, and
 * the caller builds the action again without a batch.
 */
export class AtomicBatchRefusedError extends Error {
  constructor(readonly cause?: unknown) {
    super("The wallet cannot send this batch.")
    this.name = "AtomicBatchRefusedError"
  }
}

/** A wallet that sends nothing was handed the action's calls (`RouterWallet.capture`): nothing went to the wallet. */
export class CallsCapturedError extends Error {
  constructor() {
    super("The calls were read, not sent.")
    this.name = "CallsCapturedError"
  }
}

/** The plain call of a queued one, as the wallet and the node take it. */
function plain({ to, data, value, gas }: QueuedCall): RouterCall {
  return { to, data, ...(value !== undefined ? { value } : {}), ...(gas !== undefined ? { gas } : {}) }
}

/**
 * Sends one router call as the action's one wallet window. With setup calls queued on the wallet (`RouterWallet.batch`),
 * an atomic wallet gets them and the call as one `wallet_sendCalls` batch, simulated as a whole first; a wallet that
 * turns the batch down as unsupported, or has no atomic batches, gets them one transaction after another (a call that
 * must never land alone throws `AtomicBatchRefusedError` instead). Otherwise the call alone: simulated from the wallet
 * first (a refusal throws `RouterCallRejectedError` and nothing is sent), then sent, then followed to its receipt.
 */
export async function sendRouterCall(args: SendArgs): Promise<SentRouterCall> {
  const batch = args.wallet.batch
  // Drained here, so a queue never outlives its action.
  const queued = batch ? batch.queued.splice(0) : []
  const after = batch ? batch.after.splice(0) : []
  // The review's network fee: the same calls this send would put in front of the wallet, and nothing sent.
  if (args.wallet.capture) {
    args.wallet.capture([...queued.map(plain), args.call, ...after])
    throw new CallsCapturedError()
  }
  // Another transaction of this wallet still pending (a swap sent from a second tab) changes what this one lands on:
  // wait for it, so the simulation right below runs on that state and a call that would revert is never sent.
  await args.chain.settlePending?.(args.wallet.account)
  if (!batch || queued.length + after.length === 0) return sendSingle(args)
  if (batch.mode === "atomic" && batch.sendCalls && batch.waitForCalls) return sendBatch(args, batch, queued, after)
  if (queued.some((call) => call.atomicOnly)) throw new AtomicBatchRefusedError()
  return sendOneByOne(args, queued)
}

async function sendSingle(args: SendArgs, reportWaiting = true): Promise<SentRouterCall> {
  const { chain, wallet } = args
  let { call } = args
  const simulated = await chain.call({ account: wallet.account, ...call })
  if (!simulated.ok) throw new RouterCallRejectedError(simulated.error)
  // A wallet that sends at its exact estimate can run out of gas when the state moves a little between the estimate and the block (interest accrual, a first transfer to a new holder).
  const estimated = call.gas === undefined ? await chain.estimateGas?.({ account: wallet.account, ...call }) : null
  if (estimated) call = { ...call, gas: (estimated * GAS_HEADROOM_PCT) / 100n }
  if (reportWaiting) reportWalletStep({ kind: "transaction", phase: "waiting" })
  const hash = await wallet.sendTransaction(call)
  reportWalletStep({ kind: "transaction", phase: "done" })
  args.onSubmitted?.(hash)
  const receipt = await chain.waitForReceipt(hash)
  // Sped up in the wallet: the new hash is the one Activity follows.
  if (receipt.hash) args.onSubmitted?.(receipt.hash)
  const inner = receipt.status === "success" ? innerOutcome(receipt.logs, wallet.account) : "reverted"
  if (inner === "unknown") throw new StillPendingError(receipt.hash ?? hash)
  return { hash: receipt.hash ?? hash, status: inner === "success" ? "success" : "reverted", logs: receipt.logs, result: simulated.data }
}

async function sendBatch(args: SendArgs, batch: CallQueue, queued: QueuedCall[], after: RouterCall[]): Promise<SentRouterCall> {
  const { chain, wallet, call } = args
  const calls = [...queued.map(plain), call, ...after]
  // The call alone would revert before its setup runs, so the batch is simulated as a whole (up to the router call,
  // whose return data is the result); a node without `eth_simulateV1` leaves it to the wallet's own simulation.
  const simulated = (await chain.simulateCalls?.({ account: wallet.account, calls: calls.slice(0, queued.length + 1) })) ?? null
  if (simulated && !simulated.ok) throw new RouterCallRejectedError(simulated.error)
  reportWalletStep({ kind: "transaction", phase: "waiting" })
  let id: string
  try {
    id = await batch.sendCalls!(calls)
  } catch (error) {
    if (!isBatchUnsupported(error)) throw error
    markBatchRefused(wallet.account, wallet.chainId)
    if (queued.some((one) => one.atomicOnly)) throw new AtomicBatchRefusedError(error)
    // The card lists the calls that now go one by one. The revocation after the call is left out, as on every
    // one-by-one send: the approval stays, as a signed one does.
    reportWalletReplan([...queued.map((one): WalletStep => one.step ?? { kind: "approve" }), TRANSACTION_STEP])
    return sendOneByOne(args, queued)
  }
  reportWalletStep({ kind: "transaction", phase: "done" })
  // Still in flight after the long wait: its hash is recorded as sent, so Activity shows it pending and follows it.
  let recorded: Hex | undefined
  const submitted = (hash: Hex) => {
    if (hash.toLowerCase() === recorded?.toLowerCase()) return
    recorded = hash
    args.onSubmitted?.(hash)
  }
  const landed = await batch.waitForCalls!(id, submitted).catch((error: unknown) => {
    if (error instanceof StillPendingError && error.hash) submitted(error.hash)
    throw error
  })
  // With EIP-7702 the batch is one transaction; otherwise the router call's own one, after the setup calls.
  const hash = landed.hashes.length === 1 ? landed.hashes[0] : (landed.hashes[queued.length] ?? landed.hashes.at(-1))
  if (!hash) throw new Error(landed.status === "success" ? NO_TRANSACTION_RETURNED : TRANSACTION_FAILED)
  submitted(hash)
  const receipt = await chain.waitForReceipt(hash)
  if (receipt.hash) submitted(receipt.hash)
  const inner = landed.status === "success" && receipt.status === "success" ? innerOutcome(receipt.logs, wallet.account) : "reverted"
  // A smart wallet's bundle that landed with nothing of the batch in it: never shown as done; Activity has the result.
  if (inner === "unknown") throw new StillPendingError(receipt.hash ?? hash)
  return { hash: receipt.hash ?? hash, status: inner === "success" ? "success" : "reverted", logs: receipt.logs, result: simulated?.ok ? simulated.data : "0x" }
}

/** ERC-4337 EntryPoints (v0.6, v0.7, v0.8): a smart wallet's bundle is sent through one of them. */
const ENTRY_POINTS = new Set(["0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789", "0x0000000071727de22e5e9d8baf0edac6f37da032", "0x4337084d9e255ff0702461cf8895ce9e3b5ff108"])
const USER_OPERATION_EVENT = toEventSelector("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)")
const SAFE_EXECUTION_SUCCESS = toEventSelector("ExecutionSuccess(bytes32,uint256)")
const SAFE_EXECUTION_FAILURE = toEventSelector("ExecutionFailure(bytes32,uint256)")

/**
 * What a bundle that landed as a success did inside: a smart wallet's transaction succeeds even when the calls in it
 * revert. A user operation of this wallet that failed, or a Safe's ExecutionFailure, is the batch reverting; a bundle
 * that moved nothing (no log from any other contract) is unknown. A wallet that is neither (an account or EIP-7702)
 * keeps the receipt's own status.
 */
export function innerOutcome(logs: readonly Log[], account: Address): "success" | "reverted" | "unknown" {
  const wallet = account.toLowerCase()
  const topic = (log: Log, index: number) => log.topics[index]?.toLowerCase()
  const ofWallet = (word: string | undefined) => Boolean(word) && `0x${word!.slice(-40)}` === wallet
  const operations = logs.filter((log) => topic(log, 0) === USER_OPERATION_EVENT && ofWallet(topic(log, 2)))
  const safe = logs.filter((log) => log.address.toLowerCase() === wallet && (topic(log, 0) === SAFE_EXECUTION_SUCCESS || topic(log, 0) === SAFE_EXECUTION_FAILURE))
  if (operations.length === 0 && safe.length === 0) return "success"
  // UserOperationEvent's data: nonce, success, actualGasCost, actualGasUsed.
  const failedOperation = operations.some((log) => /^[0-9a-f]{64}$/i.test(log.data.slice(66, 130)) && BigInt(`0x${log.data.slice(66, 130)}`) === 0n)
  if (failedOperation || safe.some((log) => topic(log, 0) === SAFE_EXECUTION_FAILURE)) return "reverted"
  const moved = logs.some((log) => {
    const from = log.address.toLowerCase()
    return from !== wallet && !ENTRY_POINTS.has(from)
  })
  return moved ? "success" : "unknown"
}

/**
 * Each setup call as its own transaction, then the router call: no signature on the way. Each call reports the step
 * the review planned for it.
 */
async function sendOneByOne(args: SendArgs, queued: QueuedCall[]): Promise<SentRouterCall> {
  const { chain, wallet, call } = args
  // Nothing is approved for a call that would revert after it.
  const simulated = (await chain.simulateCalls?.({ account: wallet.account, calls: [...queued.map(plain), call] })) ?? null
  if (simulated && !simulated.ok) throw new RouterCallRejectedError(simulated.error)
  for (const setup of queued) {
    const step: NonNullable<QueuedCall["step"]> = setup.step ?? { kind: "approve" }
    const { kind, token, purpose } = step
    const event = { kind, ...(token ? { token } : {}), ...(purpose ? { purpose } : {}) }
    reportWalletStep({ ...event, phase: "waiting" })
    const hash = await wallet.sendTransaction(plain(setup))
    if ((await chain.waitForReceipt(hash)).status !== "success") {
      throw new Error(kind === "transaction" ? TRANSACTION_REVERTED : APPROVAL_REVERTED)
    }
    reportWalletStep({ ...event, phase: "done" })
  }
  return sendSingle(args)
}
