import type { Hex, Log } from "viem"
import { isBatchUnsupported } from "./atomic-batch"
import type { AtomicBatch, RouterCall, RouterChain, RouterWallet } from "./pull"
import { revertReason } from "./revert-reason"
import { reportWalletStep } from "./wallet-steps"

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
  /** The simulated return data of the call ("0x" when a batch could not be simulated). */
  result: Hex
}

type SendArgs = {
  chain: RouterChain
  wallet: RouterWallet
  call: RouterCall
  onSubmitted?: (hash: Hex) => void
}

/**
 * Sends one router call as the action's one wallet prompt. With setup calls queued on a batching wallet
 * (`RouterWallet.batch`), they and the call go out as one atomic `wallet_sendCalls` batch; a wallet that turns the
 * batch down as unsupported gets them one by one instead. Otherwise the call alone: simulated from the wallet first (a
 * refusal throws `RouterCallRejectedError` and nothing is sent), then sent, then followed to its receipt. Either way the
 * simulation runs right before the wallet is asked, after the wallet's own pending transactions have landed.
 */
export async function sendRouterCall(args: SendArgs): Promise<SentRouterCall> {
  const batch = args.wallet.batch
  // Drained here, so a queue never outlives its action.
  const queued = batch ? batch.queued.splice(0) : []
  const after = batch?.after ? batch.after.splice(0) : []
  // Another transaction of this wallet still pending (a swap sent from a second tab) changes what this one lands on:
  // wait for it, so the simulation right below runs on that state and a call that would revert is never sent.
  await args.chain.settlePending?.(args.wallet.account)
  if (batch && queued.length + after.length > 0) return sendBatch(args, batch, queued, after)
  return sendSingle(args)
}

async function sendSingle(args: SendArgs): Promise<SentRouterCall> {
  const { chain, wallet } = args
  let { call } = args
  const simulated = await chain.call({ account: wallet.account, ...call })
  if (!simulated.ok) throw new RouterCallRejectedError(simulated.error)
  // A wallet that sends at its exact estimate can run out of gas when the state moves a little between the estimate
  // and the block (interest accrual, a first transfer to a new holder). Send with headroom; the unused gas is refunded.
  const estimated = call.gas === undefined ? await chain.estimateGas?.({ account: wallet.account, ...call }) : null
  if (estimated) call = { ...call, gas: (estimated * GAS_HEADROOM_PCT) / 100n }
  reportWalletStep({ kind: "transaction", phase: "waiting" })
  const hash = await wallet.sendTransaction(call)
  reportWalletStep({ kind: "transaction", phase: "done" })
  args.onSubmitted?.(hash)
  const receipt = await chain.waitForReceipt(hash)
  return { hash, status: receipt.status, logs: receipt.logs, result: simulated.data }
}

async function sendBatch(args: SendArgs, batch: AtomicBatch, queued: RouterCall[], after: RouterCall[]): Promise<SentRouterCall> {
  const { chain, wallet, call } = args
  const calls = [...queued, call, ...after]
  // The call alone would revert before its setup runs, so the batch is simulated as a whole (up to the router call,
  // whose return data is the result); a node without `eth_simulateV1` leaves it to the wallet's own simulation.
  const simulated = (await chain.simulateCalls?.({ account: wallet.account, calls: [...queued, call] })) ?? null
  if (simulated && !simulated.ok) throw new RouterCallRejectedError(simulated.error)
  reportWalletStep({ kind: "transaction", phase: "waiting" })
  let id: string
  try {
    id = await batch.sendCalls(calls)
  } catch (error) {
    if (!isBatchUnsupported(error)) throw error
    return sendStepByStep(args, queued, after)
  }
  reportWalletStep({ kind: "transaction", phase: "done" })
  const landed = await batch.waitForCalls(id)
  // With EIP-7702 the batch is one transaction; otherwise the router call's own one, after the setup calls.
  const hash = landed.hashes.length === 1 ? landed.hashes[0] : (landed.hashes[queued.length] ?? landed.hashes.at(-1))
  if (!hash) throw new Error("The wallet did not return the transaction.")
  args.onSubmitted?.(hash)
  const receipt = await chain.waitForReceipt(hash)
  const status = landed.status === "success" && receipt.status === "success" ? "success" : "reverted"
  return { hash, status, logs: receipt.logs, result: simulated?.ok ? simulated.data : "0x" }
}

/** The fallback of a wallet that refused the batch: each setup call as its own transaction, then the call. */
async function sendStepByStep(args: SendArgs, queued: RouterCall[], after: RouterCall[]): Promise<SentRouterCall> {
  const { chain, wallet } = args
  for (const setup of queued) {
    const hash = await wallet.sendTransaction(setup)
    if ((await chain.waitForReceipt(hash)).status !== "success") throw new Error("The approval reverted.")
  }
  const sent = await sendSingle(args)
  // Revoke the position manager even if the action reverted, so no standing permission is left.
  for (const cleanup of after) await chain.waitForReceipt(await wallet.sendTransaction(cleanup))
  return sent
}
