import type { Hex, Log } from "viem"
import type { RouterCall, RouterChain, RouterWallet } from "./pull"
import { reportWalletStep } from "./wallet-steps"

/** The chain refused the router call in simulation, before the wallet was asked to send it. */
export class RouterCallRejectedError extends Error {
  constructor(readonly cause?: unknown) {
    super("The chain rejected this action. Review the position and try again.")
    this.name = "RouterCallRejectedError"
  }
}

/** Gas sent as a share of the estimate. */
const GAS_HEADROOM_PCT = 125n

export type SentRouterCall = {
  hash: Hex
  status: "success" | "reverted"
  logs: readonly Log[]
  /** The simulated return data of the call. */
  result: Hex
}

/**
 * Sends one router call as the action's one transaction: simulated from the wallet first (a refusal throws
 * `RouterCallRejectedError` and nothing is sent), then sent, then followed to its receipt.
 */
export async function sendRouterCall(args: {
  chain: RouterChain
  wallet: RouterWallet
  call: RouterCall
  onSubmitted?: (hash: Hex) => void
}): Promise<SentRouterCall> {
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
