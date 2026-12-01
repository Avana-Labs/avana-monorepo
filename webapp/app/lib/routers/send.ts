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
  const { chain, wallet, call } = args
  const simulated = await chain.call({ account: wallet.account, ...call })
  if (!simulated.ok) throw new RouterCallRejectedError(simulated.error)
  reportWalletStep({ kind: "transaction", phase: "waiting" })
  const hash = await wallet.sendTransaction(call)
  reportWalletStep({ kind: "transaction", phase: "done" })
  args.onSubmitted?.(hash)
  const receipt = await chain.waitForReceipt(hash)
  return { hash, status: receipt.status, logs: receipt.logs, result: simulated.data }
}
