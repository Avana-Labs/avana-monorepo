import type { Address } from "viem"
import type { CallMode } from "./atomic-batch"
import type { RouterCall, RouterChain, RouterWallet } from "./pull"

/**
 * The gas of the exact calls an action puts in front of the wallet, read live from the chain for the review's network
 * fee. The action's own send path builds them: it runs with a wallet that sends nothing (`captureWallet`), whose call
 * queue takes the setup as calls, and `sendRouterCall` hands that wallet the calls instead of sending them. The calls
 * are then simulated in order (`eth_simulateV1`, each one on the state the one before left), or estimated one by one
 * (`eth_estimateGas`) on a node that cannot simulate a batch. Null whenever a figure cannot be read: the review keeps
 * the action's usual gas.
 */

/** Gas every transaction pays before its calls run; a batched window pays it once for all its calls. */
export const TRANSACTION_BASE_GAS = 21_000

/**
 * Gas a batched window adds over its calls: an EIP-7702 account's authorization on its first batch (EIP-7702's
 * PER_EMPTY_ACCOUNT_COST) and its dispatch of each call after.
 */
export const BATCH_OVERHEAD_GAS_UNITS = 25_000

/** A live figure outside this range is not believed (a node's answer gone wrong): the usual gas shows instead. */
const MIN_LIVE_GAS = TRANSACTION_BASE_GAS
const MAX_LIVE_GAS = 30_000_000

/** A wallet that sends and signs nothing: its call queue takes the setup as calls, and it keeps the calls it is handed. */
export function captureWallet(account: Address, chainId: number): { wallet: RouterWallet; calls: () => readonly RouterCall[] | null } {
  let captured: readonly RouterCall[] | null = null
  const refuse = async (): Promise<never> => {
    // A step that would go to the wallet on its own (a transaction ahead of the batch, a signature): no live figure.
    throw new Error("Nothing is sent while the network fee is read.")
  }
  const wallet: RouterWallet = {
    account,
    chainId,
    sendTransaction: refuse,
    signTypedData: refuse,
    batch: { mode: "atomic", queued: [], after: [] },
    capture(calls) {
      captured = calls.map(({ to, data, value }) => ({ to, data, ...(value !== undefined ? { value } : {}) }))
    },
  }
  return { wallet, calls: () => captured }
}

/**
 * The gas `calls` spend, sent from `account` the way the wallet sends them: in one batched window (`batched`: the base
 * cost once, plus the window's own overhead) or one transaction each. Null when the chain cannot tell or a call reverts.
 */
export async function callsGasUnits(
  chain: Pick<RouterChain, "simulateCalls" | "estimateGas">,
  account: Address,
  calls: readonly RouterCall[],
  batched: boolean,
): Promise<number | null> {
  if (calls.length === 0) return null
  let perCall: readonly bigint[] | null = null
  const simulated = (await chain.simulateCalls?.({ account, calls }).catch(() => null)) ?? null
  if (simulated) {
    if (!simulated.ok) return null
    if (simulated.gasUsedByCall?.length === calls.length) perCall = simulated.gasUsedByCall
  }
  if (!perCall) {
    // No batch simulation: each call estimated on today's state, so a call that needs the one before it fails here.
    if (!chain.estimateGas) return null
    const estimates = await Promise.all(calls.map((call) => chain.estimateGas!({ account, ...call }).catch(() => null)))
    if (estimates.some((gas) => gas === null)) return null
    perCall = estimates as bigint[]
  }
  if (perCall.some((gas) => gas <= 0n)) return null
  const each = perCall.reduce((sum, gas) => sum + Number(gas), 0)
  const together = batched && calls.length > 1 ? each - TRANSACTION_BASE_GAS * (calls.length - 1) + BATCH_OVERHEAD_GAS_UNITS : each
  return Number.isFinite(together) && together >= MIN_LIVE_GAS && together <= MAX_LIVE_GAS ? Math.round(together) : null
}

/**
 * Runs an action's send path with a wallet that sends nothing (`run` gets it in place of the connected wallet, by
 * chain) and reads the gas of the calls it would have sent. `callMode` is how the connected wallet takes them: an atomic
 * wallet pays the base cost once; any other, once per call. Null when the path sent nothing to capture.
 */
export async function liveActionGasUnits(args: {
  account: Address
  run: (wallet: (chainId: number) => Promise<RouterWallet>) => Promise<unknown>
  chain: (chainId: number) => Pick<RouterChain, "simulateCalls" | "estimateGas"> | null
  callMode: (chainId: number) => Promise<CallMode | null>
}): Promise<number | null> {
  const asked: { chainId?: number; capture?: ReturnType<typeof captureWallet> } = {}
  const wallet = async (chainId: number) => {
    asked.chainId = chainId
    asked.capture = captureWallet(args.account, chainId)
    return asked.capture.wallet
  }
  try {
    await args.run(wallet)
  } catch {
    // The path stops once the calls are captured; whatever it threw, the captured calls are what counts.
  }
  const calls = asked.capture?.calls() ?? null
  const { chainId } = asked
  if (!calls || chainId === undefined) return null
  const chain = args.chain(chainId)
  if (!chain) return null
  const mode = await args.callMode(chainId).catch(() => null)
  return callsGasUnits(chain, args.account, calls, mode === "atomic")
}
