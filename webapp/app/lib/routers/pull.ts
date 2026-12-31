import { getAppSettings } from "@/app/lib/settings/app-settings"
import {
  domainSeparator,
  maxUint256,
  encodeFunctionData,
  parseAbi,
  parseSignature,
  type Address,
  type Hex,
  type Log,
  type TypedDataDomain,
} from "viem"
import type { CallMode } from "./atomic-batch"
import { invalidateRouterApprovals } from "./router-approvals-cache"
import { APPROVAL_REVERTED } from "./send-messages"
import { reportWalletStep, TRANSACTION_STEP, walletWindows, type WalletStep } from "./wallet-steps"

/**
 * How a router call takes the wallet's tokens (`IAvanaRouter.Pull`, contracts/design/routers.md): one Permit2
 * signature-transfer for every leg, EIP-2612 permits of the router, or allowances the wallet already gave the router.
 * The legs are the call's non-zero token amounts in the order the router function documents (the amount, then the
 * fee). One signature at most, except a call that pulls two tokens without Permit2 (one EIP-2612 permit each).
 *
 * Choice, per call:
 * 1. every token's router allowance covers its legs: no signature;
 * 2. every token's Permit2 allowance covers its legs: one Permit2 `PermitBatchTransferFrom` for the router;
 * 3. every short token has EIP-2612: its own `permit` for the router, for exactly its total;
 * 4. otherwise each token without a Permit2 allowance is approved to Permit2 once (the maximum, as Uniswap does), then 2:
 *    the approval never repeats, and every later action is one Permit2 signature plus one transaction.
 *
 * With Settings → One approval per token on, a short token is instead approved to the router for exactly this
 * call's total: one transaction, no signature. Only Permit2 is ever approved for the maximum, never the router.
 *
 * A wallet with a call queue (`RouterWallet.batch`, atomic-batch.ts) signs nothing: each short token's
 * `approve(router, …)` for exactly its total (a reset first when the token refuses to change a non-zero allowance) is
 * queued and goes out with the router call, in one `wallet_sendCalls` batch or one after another.
 */

export type PullLeg = { token: Address; amount: bigint }

export type TokenPermit = { token: Address; value: bigint; deadline: bigint; v: number; r: Hex; s: Hex }

export type RouterPull = {
  permit2: { permitted: { token: Address; amount: bigint }[]; nonce: bigint; deadline: bigint }
  signature: Hex
  permits: TokenPermit[]
}

/** No pull: a call with no token leg, or one whose tokens the router already has allowances for. */
export const NO_PULL: RouterPull = { permit2: { permitted: [], nonce: 0n, deadline: 0n }, signature: "0x", permits: [] }

/** An EIP-712 request, as the wallet signs it (`eth_signTypedData_v4`). */
export type TypedDataRequest = {
  domain: TypedDataDomain
  types: Record<string, readonly { name: string; type: string }[]>
  primaryType: string
  message: Record<string, unknown>
}

export type RouterCall = { to: Address; data: Hex; value?: bigint; gas?: bigint }

/** What a router call reads from its chain. */
export type RouterReads = {
  readContract(args: {
    address: Address
    abi: readonly unknown[]
    functionName: string
    args?: readonly unknown[]
    account?: Address
  }): Promise<unknown>
}

/** A chain the app sends router calls on. */
export type RouterChain = RouterReads & {
  latestBlockTimestamp(): Promise<bigint>
  /** `eth_call` from `account`: the return data, or the revert. */
  call(args: { account: Address } & RouterCall): Promise<{ ok: true; data: Hex } | { ok: false; error: unknown }>
  /**
   * `eth_simulateV1` of `calls` in order from `account`: the last call's return data and the gas of them all, or the first revert. Null when the
   * node cannot simulate a batch.
   */
  simulateCalls?(args: {
    account: Address
    calls: readonly RouterCall[]
  }): Promise<{ ok: true; data: Hex; gasUsed?: bigint; gasUsedByCall?: bigint[] } | { ok: false; error: unknown } | null>
  /**
   * Waits, for a bounded time, until `account` has no transaction of its own left to be mined. A call simulated while
   * one is pending is simulated on the state before it, and can revert on the state after it.
   */
  settlePending?(account: Address): Promise<void>
  /** `eth_estimateGas` from `account`; null when the node cannot estimate. */
  estimateGas?(args: { account: Address } & RouterCall): Promise<bigint | null>
  /** Follows a sent transaction to its receipt; `hash` is the one that landed when the wallet sped it up. */
  waitForReceipt(hash: Hex): Promise<{ status: "success" | "reverted"; logs: readonly Log[]; blockNumber?: bigint; hash?: Hex }>
}

/** A setup call and the wallet step it is, so a call sent on its own reports the row the review planned for it. */
export type QueuedCall = RouterCall & {
  step?: { kind: "reset" | "approve" | "transaction"; token?: Address; purpose?: WalletStep["purpose"] }
  /** Never sent on its own (a transfer to the swap router): a batch the wallet turns down is not split into calls. */
  atomicOnly?: boolean
}

/** An action's setup calls, sent with its router call (atomic-batch.ts). */
export type CallQueue = {
  /** "atomic": one `wallet_sendCalls`; "sequential": each call its own transaction. */
  mode: CallMode
  /** Setup calls, in order, sent before the router call. */
  queued: QueuedCall[]
  /** Calls sent right after the router call (the position manager's revocation). */
  after: RouterCall[]
  /** Sends `calls` as one atomic batch, one wallet window; resolves with the batch id. */
  sendCalls?(calls: readonly RouterCall[]): Promise<string>
  /**
   * Waits for the batch: its status and the hashes of its transactions, in order. `onPending` gets its hash when it is
   * still pending after the long wait and a page follows it on.
   */
  waitForCalls?(id: string, onPending?: (hash: Hex) => void): Promise<{ status: "success" | "reverted"; hashes: Hex[] }>
}

/** The connected wallet on the call's chain. */
export type RouterWallet = {
  account: Address
  chainId: number
  sendTransaction(call: RouterCall): Promise<Hex>
  signTypedData(request: TypedDataRequest): Promise<Hex>
  /** Present when setup goes out as calls with the router call instead of signatures. */
  batch?: CallQueue
  /**
   * Present on a wallet that sends nothing (live-gas.ts): `sendRouterCall` hands it every call the wallet would be sent,
   * in order, and stops with `CallsCapturedError`.
   */
  capture?(calls: readonly RouterCall[]): void
}

/** `token.approve(spender, amount)` as a call. */
export function approveCall(token: Address, spender: Address, amount: bigint): RouterCall {
  return { to: token, data: encodeFunctionData({ abi: ERC20_PERMIT_ABI, functionName: "approve", args: [spender, amount] }) }
}

/** `approveCall` queued with its wallet step: a reset when `amount` is zero. */
export function queuedApprove(token: Address, spender: Address, amount: bigint): QueuedCall {
  return { ...approveCall(token, spender, amount), step: { kind: amount === 0n ? "reset" : "approve", token } }
}

export const ERC20_PERMIT_ABI = parseAbi([
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function nonces(address owner) view returns (uint256)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function name() view returns (string)",
  "function version() view returns (string)",
  "function eip712Domain() view returns (bytes1 fields, string name, string version, uint256 chainId, address verifyingContract, bytes32 salt, uint256[] extensions)",
])

const PERMIT_TYPES = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const

const PERMIT2_BATCH_TYPES = {
  PermitBatchTransferFrom: [
    { name: "permitted", type: "TokenPermissions[]" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
} as const

const lower = (value: string) => value.toLowerCase()

/** A fresh Permit2 unordered nonce: 248 random bits, so two signatures never share one. */
export function randomPermit2Nonce(): bigint {
  const bytes = new Uint8Array(31)
  globalThis.crypto.getRandomValues(bytes)
  return BigInt(`0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`)
}

/** `{ v, r, s }` of a 65-byte signature. */
export function splitSignature(signature: Hex): { v: number; r: Hex; s: Hex } {
  const { r, s, v, yParity } = parseSignature(signature)
  return { v: v !== undefined ? Number(v) : yParity + 27, r, s }
}

/** A call that ran but returned no data (USDT's `approve` returns nothing): not a revert. */
function returnedNothing(error: unknown): boolean {
  for (let e = error as { name?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 8; e = e.cause as typeof e, depth++) {
    if (e.name === "ContractFunctionZeroDataError" || e.name === "AbiDecodingZeroDataError") return true
  }
  return false
}

/**
 * Whether `owner`'s non-zero allowance of `spender` must be zeroed before it changes to `amount`: tokens such as USDT
 * revert on that change, others take it. Asked of the chain (`approve` as an `eth_call` from the owner); a token that
 * cannot be asked is zeroed first, as before.
 */
async function refusesAllowanceChange(chain: RouterReads, owner: Address, token: Address, spender: Address, amount: bigint): Promise<boolean> {
  try {
    await chain.readContract({ address: token, abi: ERC20_PERMIT_ABI, functionName: "approve", args: [spender, amount], account: owner })
    return false
  } catch (error) {
    return !returnedNothing(error)
  }
}

async function tryRead<T>(promise: Promise<unknown>): Promise<T | undefined> {
  try {
    return (await promise) as T
  } catch {
    return undefined
  }
}

/**
 * A contract's EIP-712 domain, found by matching candidates against its `DOMAIN_SEPARATOR()`: the ERC-5267
 * `eip712Domain()` it reports, else its `name()` with its `version()`, "1" or "2", or no version. Without a
 * `DOMAIN_SEPARATOR()`, the `eip712Domain()` it reports. Null when neither is readable or no candidate matches.
 */
export async function eip712DomainOf(chain: RouterReads, contract: Address, chainId: number): Promise<TypedDataDomain | null> {
  const read = (functionName: string) => chain.readContract({ address: contract, abi: ERC20_PERMIT_ABI, functionName })
  const separator = await tryRead<Hex>(read("DOMAIN_SEPARATOR"))
  const reported = await tryRead<readonly [Hex, string, string]>(read("eip712Domain"))
  const candidates: TypedDataDomain[] = []
  if (reported) candidates.push({ name: reported[1], version: reported[2], chainId, verifyingContract: contract })
  // No `DOMAIN_SEPARATOR()` to check against (OpenZeppelin's EIP712 exposes only ERC-5267): trust what it reports.
  if (!separator) return candidates[0] ?? null
  const name = await tryRead<string>(read("name"))
  if (name !== undefined) {
    const version = await tryRead<string>(read("version"))
    for (const v of new Set([version, "1", "2"])) if (v) candidates.push({ name, version: v, chainId, verifyingContract: contract })
    candidates.push({ name, chainId, verifyingContract: contract })
  }
  return candidates.find((domain) => lower(domainSeparator({ domain })) === lower(separator)) ?? null
}

/** The domain and current nonce of a token's EIP-2612 `permit`; null when the token has none. */
async function permitSupport(chain: RouterReads, token: Address, owner: Address, chainId: number): Promise<PermitSupport | null> {
  const domain = await eip712DomainOf(chain, token, chainId)
  if (!domain) return null
  const nonce = await tryRead<bigint>(
    chain.readContract({ address: token, abi: ERC20_PERMIT_ABI, functionName: "nonces", args: [owner] }),
  )
  return nonce === undefined ? null : { domain, nonce }
}

/** Whether `signTokenPermit` can sign for `token` (it has an EIP-2612 domain and nonce), from the same reads. */
export async function hasTokenPermit(chain: RouterReads, token: Address, owner: Address, chainId: number): Promise<boolean> {
  return (await permitSupport(chain, token, owner, chainId)) !== null
}

/** Signs a token's EIP-2612 permit of `value` for `spender`; null when the token has no EIP-2612. */
export async function signTokenPermit(
  chain: RouterReads,
  wallet: RouterWallet,
  token: Address,
  spender: Address,
  value: bigint,
  deadline: bigint,
): Promise<TokenPermit | null> {
  const support = await permitSupport(chain, token, wallet.account, wallet.chainId)
  if (!support) return null
  return signWithSupport(wallet, token, spender, value, deadline, support)
}

async function signWithSupport(
  wallet: RouterWallet,
  token: Address,
  spender: Address,
  value: bigint,
  deadline: bigint,
  support: { domain: TypedDataDomain; nonce: bigint },
): Promise<TokenPermit> {
  const signature = await wallet.signTypedData({
    domain: support.domain,
    types: PERMIT_TYPES,
    primaryType: "Permit",
    message: { owner: wallet.account, spender, value, nonce: support.nonce, deadline },
  })
  return { token, value, deadline, ...splitSignature(signature) }
}

/** Sends `approve(spender, amount)` and waits for it; throws when it reverts. */
async function approve(
  chain: Pick<RouterChain, "waitForReceipt">,
  wallet: RouterWallet,
  token: Address,
  spender: Address,
  amount: bigint,
  step: "reset" | "approve",
  onApproval?: (hash: Hex) => void,
) {
  reportWalletStep({ kind: step, token, phase: "waiting" })
  const hash = await wallet.sendTransaction(approveCall(token, spender, amount))
  onApproval?.(hash)
  if ((await chain.waitForReceipt(hash)).status !== "success") throw new Error(APPROVAL_REVERTED)
  reportWalletStep({ kind: step, token, phase: "done" })
}

type PermitSupport = { domain: TypedDataDomain; nonce: bigint }

/**
 * How a call's legs are pulled (see the module comment for the order of choices), from the chain's allowances and the
 * tokens' EIP-2612 support. `buildPull` sends it and `planRouterPull` lists its wallet prompts, so both read the same.
 */
type PullDecision =
  | { kind: "none" }
  /** Tokens approved to the router itself, `amount` each; `reset` when a non-zero allowance is zeroed before. */
  | { kind: "router-approvals"; approvals: { token: Address; reset: boolean; amount: bigint }[] }
  | { kind: "permits"; short: { token: Address; total: bigint; support: PermitSupport }[] }
  | {
      kind: "permit2"
      legs: PullLeg[]
      /** Tokens approved to Permit2 first, in order; `reset` when a non-zero allowance is zeroed before. */
      approvals: { token: Address; reset: boolean; amount: bigint }[]
    }

async function decidePull(args: {
  chain: RouterReads
  owner: Address
  chainId: number
  spender: Address
  permit2: Address
  legs: readonly PullLeg[]
  /** Settings → One approval per token; read from the settings when not given. */
  oneApprovalPerToken?: boolean
  /** Setup goes out as calls (a call queue): exact router approvals, never a signature. */
  calls?: boolean
}): Promise<PullDecision> {
  const { chain, owner, spender, permit2 } = args
  const legs = args.legs.filter((leg) => leg.amount > 0n)
  if (legs.length === 0) return { kind: "none" }
  const totals: { token: Address; total: bigint }[] = []
  for (const leg of legs) {
    const entry = totals.find((t) => lower(t.token) === lower(leg.token))
    if (entry) entry.total += leg.amount
    else totals.push({ token: leg.token, total: leg.amount })
  }
  const allowance = (token: Address, to: Address) =>
    chain.readContract({ address: token, abi: ERC20_PERMIT_ABI, functionName: "allowance", args: [owner, to] }) as Promise<bigint>

  const routerAllowances = await Promise.all(totals.map((t) => allowance(t.token, spender)))
  const short = totals.filter((t, i) => routerAllowances[i]! < t.total)
  if (short.length === 0) return { kind: "none" }
  // Exact approvals only: a max approval is a standing risk wallets flag. The old One-approval-per-token setting now
  // means "approve the router exactly" (no Permit2 signature), never an unlimited amount.
  const oneApproval = args.calls || (args.oneApprovalPerToken ?? getAppSettings().oneApprovalPerToken)
  if (oneApproval) {
    return {
      kind: "router-approvals",
      approvals: await Promise.all(
        short.map(async (t) => ({
          token: t.token,
          reset: routerAllowances[totals.indexOf(t)]! > 0n && (await refusesAllowanceChange(chain, owner, t.token, spender, t.total)),
          amount: t.total,
        })),
      ),
    }
  }

  const permit2Allowances = await Promise.all(totals.map((t) => allowance(t.token, permit2)))
  const approvals: { token: Address; reset: boolean; amount: bigint }[] = []
  if (!totals.every((t, i) => permit2Allowances[i]! >= t.total)) {
    const supports = await Promise.all(short.map((t) => permitSupport(chain, t.token, owner, args.chainId)))
    if (supports.every((s) => s !== null)) {
      return { kind: "permits", short: short.map((t, i) => ({ ...t, support: supports[i]! })) }
    }
    for (const [i, t] of totals.entries()) {
      const current = permit2Allowances[i]!
      if (current >= t.total) continue
      // Once and for good, as Uniswap does: Permit2 itself moves nothing without the wallet's signature per action.
      const reset = current > 0n && (await refusesAllowanceChange(chain, owner, t.token, permit2, maxUint256))
      approvals.push({ token: t.token, reset, amount: maxUint256 })
    }
  }
  return { kind: "permit2", legs, approvals }
}

/** Builds the `Pull` of a router call (see the module comment for the order of choices). */
export async function buildPull(args: {
  chain: RouterReads & Pick<RouterChain, "waitForReceipt">
  wallet: RouterWallet
  /** The router. */
  spender: Address
  permit2: Address
  legs: readonly PullLeg[]
  deadline: bigint
  nonce?: () => bigint
  onApproval?: (hash: Hex) => void
  oneApprovalPerToken?: boolean
}): Promise<RouterPull> {
  const { chain, wallet, spender, permit2, deadline } = args
  const decision = await decidePull({
    chain,
    owner: wallet.account,
    chainId: wallet.chainId,
    spender,
    permit2,
    legs: args.legs,
    oneApprovalPerToken: args.oneApprovalPerToken,
    calls: wallet.batch !== undefined,
  })
  if (decision.kind === "none") return NO_PULL
  if (decision.kind === "router-approvals") {
    // The router call spends these allowances and may approve new ones: Settings' kept list reads the chain again.
    invalidateRouterApprovals(wallet.account, wallet.chainId)
    if (wallet.batch) {
      for (const { token, reset, amount } of decision.approvals) {
        if (reset) wallet.batch.queued.push(queuedApprove(token, spender, 0n))
        wallet.batch.queued.push(queuedApprove(token, spender, amount))
      }
      return NO_PULL
    }
    for (const { token, reset, amount } of decision.approvals) {
      if (reset) await approve(chain, wallet, token, spender, 0n, "reset", args.onApproval)
      await approve(chain, wallet, token, spender, amount, "approve", args.onApproval)
    }
    return NO_PULL
  }
  if (decision.kind === "permits") {
    const permits: TokenPermit[] = []
    for (const t of decision.short) {
      reportWalletStep({ kind: "permit", token: t.token, phase: "waiting" })
      permits.push(await signWithSupport(wallet, t.token, spender, t.total, deadline, t.support))
      reportWalletStep({ kind: "permit", token: t.token, phase: "done" })
    }
    return { ...NO_PULL, permits }
  }
  for (const { token, reset, amount } of decision.approvals) {
    if (reset) await approve(chain, wallet, token, permit2, 0n, "reset", args.onApproval)
    await approve(chain, wallet, token, permit2, amount, "approve", args.onApproval)
  }

  const permitted = decision.legs.map((leg) => ({ token: leg.token, amount: leg.amount }))
  const nonce = (args.nonce ?? randomPermit2Nonce)()
  reportWalletStep({ kind: "signature", phase: "waiting" })
  const signature = await wallet.signTypedData({
    domain: { name: "Permit2", chainId: wallet.chainId, verifyingContract: permit2 },
    types: PERMIT2_BATCH_TYPES,
    primaryType: "PermitBatchTransferFrom",
    message: { permitted, spender, nonce, deadline },
  })
  reportWalletStep({ kind: "signature", phase: "done" })
  return { permit2: { permitted, nonce, deadline }, signature, permits: [] }
}

/**
 * The wallet prompts `buildPull` would ask for, in order, from the same reads, without sending or signing anything:
 * each Permit2 approval (a reset first for a non-zero allowance) and the Permit2 signature, or one EIP-2612 permit per
 * short token, or nothing. `symbolOf` names each token for the review.
 */
export async function planPullSteps(args: {
  chain: RouterReads
  owner: Address
  chainId: number
  /** The router. */
  spender: Address
  permit2: Address
  legs: readonly PullLeg[]
  symbolOf?: (token: Address) => string | undefined
  oneApprovalPerToken?: boolean
  /** The wallet's call mode: setup as calls, never a signature. */
  calls?: CallMode | null
}): Promise<WalletStep[]> {
  const decision = await decidePull({ ...args, calls: Boolean(args.calls) })
  const named = (token: Address) => {
    const symbol = args.symbolOf?.(token)
    return symbol ? { token, symbol } : { token }
  }
  if (decision.kind === "none") return []
  if (decision.kind === "permits") return decision.short.map((t) => ({ kind: "permit", ...named(t.token) }))
  const steps: WalletStep[] = []
  if (decision.kind === "router-approvals") {
    // An exact approval of this action only, every time: never `oneTime`.
    for (const { token, reset } of decision.approvals) {
      if (reset) steps.push({ kind: "reset", ...named(token) })
      steps.push({ kind: "approve", ...named(token) })
    }
    return steps
  }
  for (const { token, reset } of decision.approvals) {
    if (reset) steps.push({ kind: "reset", ...named(token), oneTime: true })
    steps.push({ kind: "approve", ...named(token), oneTime: true })
  }
  steps.push({ kind: "signature" })
  return steps
}

/** Every wallet prompt of a router call whose only extra prompts are its pull's: `planPullSteps`, then the call. */
export async function planRouterPull(args: Parameters<typeof planPullSteps>[0]): Promise<WalletStep[]> {
  return walletWindows([...(await planPullSteps(args)), TRANSACTION_STEP], args.calls)
}
