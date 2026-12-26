import type { Hex, Log } from "viem"
import { isBatchUnsupported } from "./atomic-batch"
import type { CallQueue, RouterCall, RouterChain, RouterWallet } from "./pull"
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
  result: Hex
}

type SendArgs = {
  chain: RouterChain
  wallet: RouterWallet
  call: RouterCall
  onSubmitted?: (hash: Hex) => void
}

/**
 * Sends one router call as the action's one wallet window. With setup calls queued on the wallet (`RouterWallet.batch`),
 * an atomic wallet gets them and the call as one `wallet_sendCalls` batch, simulated as a whole first; a wallet that
 * turns the batch down as unsupported, or has no atomic batches, gets them one transaction after another. Otherwise the
 * call alone: simulated from the wallet first (a refusal throws `RouterCallRejectedError` and nothing is sent), then
 * sent, then followed to its receipt.
 */
export async function sendRouterCall(args: SendArgs): Promise<SentRouterCall> {
  const batch = args.wallet.batch
  // Drained here, so a queue never outlives its action.
  const queued = batch ? batch.queued.splice(0) : []
  const after = batch ? batch.after.splice(0) : []
  // Another transaction of this wallet still pending (a swap sent from a second tab) changes what this one lands on:
  // wait for it, so the simulation right below runs on that state and a call that would revert is never sent.
  await args.chain.settlePending?.(args.wallet.account)
  if (!batch || queued.length + after.length === 0) return sendSingle(args)
  if (batch.mode === "atomic" && batch.sendCalls && batch.waitForCalls) return sendBatch(args, batch, queued, after)
  return sendOneByOne(args, queued, after)
}

async function sendSingle(args: SendArgs): Promise<SentRouterCall> {
  const { chain, wallet } = args
  let { call } = args
  const simulated = await chain.call({ account: wallet.account, ...call })
  if (!simulated.ok) throw new RouterCallRejectedError(simulated.error)
  // A wallet that sends at its exact estimate can run out of gas when the state moves a little between the estimate and the block (interest accrual, a first transfer to a new holder).
  const estimated = call.gas === undefined ? await chain.estimateGas?.({ account: wallet.account, ...call }) : null
  if (estimated) call = { ...call, gas: (estimated * GAS_HEADROOM_PCT) / 100n }
  reportWalletStep({ kind: "transaction", phase: "waiting" })
  const hash = await wallet.sendTransaction(call)
  reportWalletStep({ kind: "transaction", phase: "done" })
  args.onSubmitted?.(hash)
  const receipt = await chain.waitForReceipt(hash)
  return { hash, status: receipt.status, logs: receipt.logs, result: simulated.data }
}

async function sendBatch(args: SendArgs, batch: CallQueue, queued: RouterCall[], after: RouterCall[]): Promise<SentRouterCall> {
  const { chain, wallet, call } = args
  const calls = [...queued, call, ...after]
  // The call alone would revert before its setup runs, so the batch is simulated as a whole (up to the router call,
  // whose return data is the result); a node without `eth_simulateV1` leaves it to the wallet's own simulation.
  const simulated = (await chain.simulateCalls?.({ account: wallet.account, calls: [...queued, call] })) ?? null
  if (simulated && !simulated.ok) throw new RouterCallRejectedError(simulated.error)
  reportWalletStep({ kind: "transaction", phase: "waiting" })
  let id: string
  try {
    id = await batch.sendCalls!(calls)
  } catch (error) {
    if (!isBatchUnsupported(error)) throw error
    return sendOneByOne(args, queued, after)
  }
  reportWalletStep({ kind: "transaction", phase: "done" })
  const landed = await batch.waitForCalls!(id)
  // With EIP-7702 the batch is one transaction; otherwise the router call's own one, after the setup calls.
  const hash = landed.hashes.length === 1 ? landed.hashes[0] : (landed.hashes[queued.length] ?? landed.hashes.at(-1))
  if (!hash) throw new Error("The wallet did not return the transaction.")
  args.onSubmitted?.(hash)
  const receipt = await chain.waitForReceipt(hash)
  const status = landed.status === "success" && receipt.status === "success" ? "success" : "reverted"
  return { hash, status, logs: receipt.logs, result: simulated?.ok ? simulated.data : "0x" }
}

/** Each setup call as its own transaction, then the router call, then the cleanup calls: no signature on the way. */
async function sendOneByOne(args: SendArgs, queued: RouterCall[], after: RouterCall[]): Promise<SentRouterCall> {
  const { chain, wallet, call } = args
  // Nothing is approved for a call that would revert after it.
  const simulated = (await chain.simulateCalls?.({ account: wallet.account, calls: [...queued, call] })) ?? null
  if (simulated && !simulated.ok) throw new RouterCallRejectedError(simulated.error)
  for (const setup of queued) {
    reportWalletStep({ kind: "approve", phase: "waiting" })
    const hash = await wallet.sendTransaction(setup)
    if ((await chain.waitForReceipt(hash)).status !== "success") throw new Error("The approval reverted.")
    reportWalletStep({ kind: "approve", phase: "done" })
  }
  const sent = await sendSingle(args)
  for (const cleanup of after) await chain.waitForReceipt(await wallet.sendTransaction(cleanup))
  return sent
}
