import type { Hex, Log } from "viem"
import type { RouterCall, RouterChain, RouterWallet } from "./pull"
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
  /** The simulated return data of the call . */
  result: Hex
}

type SendArgs = {
  chain: RouterChain
  wallet: RouterWallet
  call: RouterCall
  onSubmitted?: (hash: Hex) => void
}

/**
 * Sends one router call as the action's one transaction, never inside a wallet batch (`wallet_sendCalls` made wallets
 * warn on every action, S7-54): simulated from the wallet first (a refusal throws `RouterCallRejectedError` and nothing
 * is sent), then sent, then followed to its receipt. The simulation runs right before the wallet is asked, after the
 * wallet's own pending transactions have landed.
 */
export async function sendRouterCall(args: SendArgs): Promise<SentRouterCall> {
  // Another transaction of this wallet still pending (a swap sent from a second tab) changes what this one lands on:
  // wait for it, so the simulation right below runs on that state and a call that would revert is never sent.
  await args.chain.settlePending?.(args.wallet.account)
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
