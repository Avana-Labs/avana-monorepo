import { avanaActionRouterAbi } from "@avana/protocol/abis"
import { encodeFunctionData, formatUnits, isAddress, maxUint256, parseAbi, type Address, type Hex } from "viem"
import { amountToUnits } from "@/app/lib/action-system/amount-input"
import { frontendFeeAmount, frontendFeeRules, type FeeRules } from "@/app/lib/fees/front-end-fee"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
import { recordSentHashes, recordSubmittedIntent, type IntentRecorder } from "@/app/lib/intents/record-intent"
import { actionDeadlineSeconds, type BorrowChain, type BorrowWallet } from "@/app/lib/borrow-system/chain-execution"
import { planSpokeManagerApproval, spokeManagerApproval } from "@/app/lib/routers/permits"
import { buildPull, planPullSteps } from "@/app/lib/routers/pull"
import type { CallMode } from "@/app/lib/routers/atomic-batch"
import { TRANSACTION_STEP, walletWindows, type WalletStep } from "@/app/lib/routers/wallet-steps"
import { ROUTERS_UNAVAILABLE, routerAddresses, type RouterAddresses } from "@/app/lib/routers/router-addresses"
import { RouterCallRejectedError, sendRouterCall } from "@/app/lib/routers/send"
import { executedTokenAmount } from "@/app/lib/routers/token-transfers"
import { sendMessageOf } from "@/app/lib/routers/send-messages"
import type { LendHubAssetRef } from "@/app/lib/lend-system/chain-lend-refs"
import type { LendActionResult, LendTransactionIntent, LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import type { LendSystemState } from "@/app/lib/lend-system/model"

export const LEND_SPOKE_ABI = parseAbi([
  "function supply(uint256 reserveId, uint256 amount, address onBehalfOf) returns (uint256, uint256)",
  "function withdraw(uint256 reserveId, uint256 amount, address onBehalfOf) returns (uint256, uint256)",
  "function getUserSuppliedAssets(uint256 reserveId, address user) view returns (uint256)",
])
const ERC20_ABI = parseAbi(["function balanceOf(address owner) view returns (uint256)"])

export type LendExecutionDeps = {
  hubAssets(): readonly LendHubAssetRef[] | null
  chain(chainId: number): BorrowChain | null
  wallet(chainId: number): Promise<BorrowWallet | null>
  state(): LendSystemState
  onConfirmed?(): void
  rules?: FeeRules
  now?: () => number
  /** The chain's routers; defaults to the manifest's, as Convex serves them. */
  routers?(chainId: number): RouterAddresses | null
  /** Reports each sent transaction to Convex; defaults to `recordSubmittedIntent`. */
  recordIntent?: IntentRecorder
  /** The Permit2 nonce of a signature (random by default). */
  permit2Nonce?: () => bigint
  /** How the connected wallet takes an action's calls (`walletCallMode`), for the review; signatures when not given. */
  callMode?(chainId: number): Promise<CallMode | null>
}

/** One Lend action as the action router call that sends it: the Spoke reserve, the amount sent and the fee's basis. */
type PlannedLend = { feeAction: "supply" | "withdraw"; spoke: Address; reserveId: bigint; amount: bigint; feeBasis: bigint }

/** Shown when no single Lend Spoke holds the amount: a router withdrawal reads one reserve. */
export const WITHDRAW_ONE_SPOKE = "The amount is spread over several Lend Spokes. Withdraw at most what one of them holds."

class ActionError extends Error {}

/** A whole-token amount in base units (float input from the action page), from the digits it prints as. */
function toUnits(amount: number, decimals: number): bigint {
  return amountToUnits(amount, decimals)
}

/**
 * Whether a withdrawal of `requested` takes the whole of a `supplied` amount. The action page sends a number, which
 * keeps about 16 digits, so a request within that precision of the supply (a few wei either side on an 18-decimal
 * token) is all of it. A 6-decimal amount must match exactly.
 */
function takesWholeSupply(requested: bigint, supplied: bigint): boolean {
  if (supplied <= 0n) return false
  const gap = requested > supplied ? requested - supplied : supplied - requested
  // Within 5 bps: Max floors to the token's display digits (599.99 of 600 USDC), which must still withdraw all.
  return gap * 2_000n <= supplied
}

/** The one lend reserve a supply goes to: the asset's reserve that is neither paused nor frozen; an error when none or several are. */
function supplyReserve(asset: LendHubAssetRef) {
  const open = asset.lendReserves.filter((r) => !r.paused && !r.frozen)
  if (open.length === 0) throw new ActionError("This asset cannot be supplied right now.")
  if (open.length > 1) throw new ActionError("This asset has more than one Lend Spoke; supply is not available here yet.")
  return open[0]!
}

function planSupply(asset: LendHubAssetRef, amount: bigint): PlannedLend {
  const reserve = supplyReserve(asset)
  return { feeAction: "supply", spoke: reserve.spoke as Address, reserveId: BigInt(reserve.reserveId), amount, feeBasis: amount }
}

/**
 * Withdraws `requested` from the one lend reserve that holds it (the smallest supply that covers it). A request that
 * empties the reserve is withdrawn with the maximum amount, which the Spoke caps to the whole supply at execution, so
 * interest accrued after the read leaves no dust; the fee stays sized on the amount read.
 */
async function planWithdraw(chain: BorrowChain, asset: LendHubAssetRef, account: Address, requested: bigint): Promise<PlannedLend> {
  const held = await Promise.all(
    asset.lendReserves.map(async (r) => ({
      ...r,
      supplied: (await chain.readContract({
        address: r.spoke as Address,
        abi: LEND_SPOKE_ABI,
        functionName: "getUserSuppliedAssets",
        args: [BigInt(r.reserveId), account],
      })) as bigint,
    })),
  )
  const order = held.filter((r) => r.supplied > 0n).sort((a, b) => (a.supplied < b.supplied ? -1 : a.supplied > b.supplied ? 1 : 0))
  if (order.length === 0) throw new ActionError("Nothing is supplied to withdraw.")
  const total = order.reduce((sum, r) => sum + r.supplied, 0n)
  // The reserve the request empties comes first: a request equal to its supply, to a float's last digits.
  const emptied = order.find((r) => takesWholeSupply(requested, r.supplied))
  if (!emptied && requested > total) throw new ActionError("The amount exceeds your supplied balance.")
  const reserve = emptied ?? order.find((r) => r.supplied >= requested)
  if (!reserve) throw new ActionError(WITHDRAW_ONE_SPOKE)
  return {
    feeAction: "withdraw",
    spoke: reserve.spoke as Address,
    reserveId: BigInt(reserve.reserveId),
    amount: reserve === emptied ? maxUint256 : requested,
    feeBasis: reserve === emptied ? reserve.supplied : requested,
  }
}

/** The router call of a supply or a withdrawal and its fee, as `executeLendOnChain` sends it. */
async function planLendCall(
  deps: LendExecutionDeps,
  chain: BorrowChain,
  asset: LendHubAssetRef,
  account: Address,
  actionType: "deposit" | "withdraw",
  requested: bigint,
) {
  const plan = actionType === "deposit" ? planSupply(asset, requested) : await planWithdraw(chain, asset, account, requested)
  const fee = frontendFeeAmount(plan.feeAction, plan.feeBasis, asset.decimals, deps.rules ?? frontendFeeRules(), BigInt(asset.priceUsd8))
  return { plan, fee }
}

/**
 * The wallet prompts `executeLendOnChain` asks for, in order, from the same reads and without sending anything: the
 * Spoke's position-manager signature the first time, a supply's pull (`planPullSteps`), then the router transaction.
 * Null when the chain's routers are unknown or the reads fail.
 */
export async function planLendWalletSteps(
  deps: LendExecutionDeps,
  chain: BorrowChain,
  asset: LendHubAssetRef,
  account: Address,
  actionType: "deposit" | "withdraw",
  requested: bigint,
  symbol?: string,
): Promise<WalletStep[] | null> {
  try {
    const routers = (deps.routers ?? routerAddresses)(asset.chainId)
    if (!routers) return null
    const { plan, fee } = await planLendCall(deps, chain, asset, account, actionType, requested)
    const calls = (await deps.callMode?.(asset.chainId)) ?? null
    const manager = await planSpokeManagerApproval({ chain, owner: account, spoke: plan.spoke, router: routers.actionRouter, calls })
    const underlying = asset.underlying as Address
    const pull =
      plan.feeAction === "supply"
        ? await planPullSteps({
            chain,
            owner: account,
            chainId: asset.chainId,
            spender: routers.actionRouter,
            permit2: routers.permit2,
            legs: [
              { token: underlying, amount: plan.amount },
              { token: underlying, amount: fee },
            ],
            ...(symbol ? { symbolOf: () => symbol } : {}),
            calls,
          })
        : []
    return walletWindows([...manager, ...pull, TRANSACTION_STEP], calls)
  } catch {
    return null
  }
}

const NO_METRICS = {
  suppliedAmount: 0,
  suppliedValueUsd: 0,
  principalAmount: 0,
  interestEarned: 0,
  rewardsEarnedUsd: 0,
  totalEarnedUsd: 0,
  currentApy: 0,
}

function resolveIntent(deps: LendExecutionDeps, intent: LendTransactionIntent) {
  const market = deps.state().markets[intent.marketId]
  const assets = deps.hubAssets()
  if (!assets) throw new ActionError("Markets are still loading.")
  const matches = assets.filter((a) => a.slug === intent.marketId && (market?.chainId === undefined || a.chainId === market.chainId))
  if (matches.length !== 1) throw new ActionError("This market is not available here.")
  const asset = matches[0]!
  const chain = deps.chain(asset.chainId)
  if (!chain) throw new ActionError("This market is not available here.")
  const payload = intent.payload
  const requested = toUnits(payload?.type === "deposit" ? payload.depositAmount : payload?.type === "withdraw" ? payload.withdrawAmount : 0, asset.decimals)
  if (requested <= 0n) throw new ActionError("Enter an amount.")
  return { asset, chain, market, requested }
}

export async function previewLendOnChain(deps: LendExecutionDeps, intent: LendTransactionIntent): Promise<LendTransactionPreview> {
  try {
    if (intent.actionType === "claim") throw new ActionError("This action is not available yet.")
    if (!isAddress(intent.walletId)) throw new ActionError("Connect a wallet to continue.")
    const account = intent.walletId
    const { asset, chain, market, requested } = resolveIntent(deps, intent)
    const balances = await Promise.all(asset.lendReserves.map((r) => chain.readContract({
      address: r.spoke as Address, abi: LEND_SPOKE_ABI, functionName: "getUserSuppliedAssets", args: [BigInt(r.reserveId), account],
    }) as Promise<bigint>))
    const supplied = balances.reduce((sum, balance) => sum + balance, 0n)
    const price = Number(asset.priceUsd8) / 1e8
    const tokens = (units: bigint) => Number(formatUnits(units, asset.decimals))
    const position = Object.values(deps.state().positions).find((p) => p.walletId.toLowerCase() === account.toLowerCase() && p.marketId === intent.marketId)
    const metrics = (units: bigint, principal: number) => ({
      ...NO_METRICS, suppliedAmount: tokens(units), suppliedValueUsd: tokens(units) * price,
      currentApy: market?.totalApy ?? 0, principalAmount: principal,
      interestEarned: Math.max(0, tokens(units) - principal),
    })
    const principal = position?.principalAmount ?? tokens(supplied)
    const before = metrics(supplied, principal)
    let after = before
    const validationErrors: string[] = []
    const maxWithdrawable = Math.min(tokens(supplied), market?.availableLiquidity ?? 0)
    // A withdrawal within a float's last digits of the supply takes all of it (`takesWholeSupply`).
    const withdrawn = takesWholeSupply(requested, supplied) ? supplied : requested
    if (intent.actionType === "deposit") {
      supplyReserve(asset)
      const balance = await chain.readContract({
        address: asset.underlying as Address, abi: ERC20_ABI, functionName: "balanceOf", args: [account],
      }) as bigint
      if (requested > balance) validationErrors.push("The amount exceeds your wallet balance.")
      else after = metrics(supplied + requested, principal + tokens(requested))
    } else if (withdrawn > supplied || tokens(withdrawn) > maxWithdrawable) {
      validationErrors.push("The amount exceeds your available withdrawal.")
    } else {
      const remaining = supplied - withdrawn
      after = metrics(remaining, principal * tokens(remaining) / tokens(supplied))
    }
    const allowed = validationErrors.length === 0
    const walletSteps = allowed
      ? await planLendWalletSteps(deps, chain, asset, account, intent.actionType, requested, market?.asset.symbol)
      : null
    return { intent, allowed, warnings: [], validationErrors, before, after, maxWithdrawable, ...(walletSteps ? { walletSteps } : {}) }
  } catch (error) {
    // No position to read (no wallet yet, or the read failed): the review still shows the market's own rate, never
    // "Deposit APY 0.00%" beside a market listed at 2.42% (signed out).
    const rate = { ...NO_METRICS, currentApy: deps.state().markets[intent.marketId]?.totalApy ?? 0 }
    return { intent, allowed: false, warnings: [], validationErrors: [error instanceof ActionError ? error.message : "Could not read this market. Try again."], before: rate, after: rate }
  }
}

function result(
  deps: LendExecutionDeps,
  intent: LendTransactionIntent,
  status: "success" | "failed",
  hash: string,
  error?: string,
  feeIncluded?: boolean,
  executedAmount?: number,
): LendActionResult {
  const timestamp = deps.now?.() ?? Date.now()
  const actionType = intent.actionType
  const preview: LendTransactionPreview = {
    intent,
    allowed: status === "success",
    warnings: [],
    validationErrors: error ? [error] : [],
    before: NO_METRICS,
    after: NO_METRICS,
  }
  const payload = intent.payload
  const reviewed = payload?.type === "deposit" ? payload.depositAmount : payload?.type === "withdraw" ? payload.withdrawAmount : 0
  const amount = executedAmount ?? reviewed
  const state = deps.state()
  return {
    preview,
    receipt: {
      id: intent.id,
      hash,
      status,
      actionType,
      simulated: false,
      timestamp,
      feeIncluded,
      ...(executedAmount !== undefined ? { executedAmount } : {}),
      ...(error ? { error } : {}),
    },
    historyItem: {
      id: intent.id,
      intentId: intent.id,
      walletId: intent.walletId,
      marketId: intent.marketId,
      ...(intent.positionId ? { positionId: intent.positionId } : {}),
      kind: actionType,
      status,
      asset: state.markets[intent.marketId]?.asset.symbol ?? "",
      amount: status === "success" ? amount : 0,
      simulated: false,
      timestamp,
      hash,
    },
    state,
  }
}

/**
 * Sends a Lend supply or withdrawal as one call to the `AvanaActionRouter`, its front-end fee (10 bps of the amount, in
 * the asset) inside the call (contracts/design/routers.md): the supply, to the asset's one open lend reserve, pulls the
 * amount and the fee with one signature (Permit2 or EIP-2612); the withdrawal pays the fee from the assets withdrawn.
 * The first action on a Spoke also carries the wallet's signed approval of the router as its position manager there.
 * A wallet with a call queue signs nothing: `setUserPositionManager` and an exact approval go out with the call.
 * Claim is not sent from here. Resolves with a failed result (never throws) for anything the chain or the wallet refuses.
 */
export async function executeLendOnChain(deps: LendExecutionDeps, intent: LendTransactionIntent): Promise<LendActionResult> {
  if (intent.actionType !== "deposit" && intent.actionType !== "withdraw") {
    return result(deps, intent, "failed", "", "This action is not available yet.")
  }
  try {
    const { asset, chain, requested } = resolveIntent(deps, intent)
    const routers = (deps.routers ?? routerAddresses)(asset.chainId)
    if (!routers) throw new ActionError(ROUTERS_UNAVAILABLE)
    const wallet = await deps.wallet(asset.chainId)
    if (!wallet) throw new ActionError("Connect a wallet on this network.")
    if (wallet.account.toLowerCase() !== intent.walletId.toLowerCase()) throw new ActionError("The connected account changed. Review the action again.")

    const { plan, fee } = await planLendCall(deps, chain, asset, wallet.account, intent.actionType, requested)
    const recorder = deps.recordIntent ?? recordSubmittedIntent
    const record = (kind: string) => (hash: Hex) => recordSentHashes(recorder, { chainId: asset.chainId, wallet: wallet.account, kind, hashes: [hash] })
    const deadline = (await chain.latestBlockTimestamp()) + actionDeadlineSeconds()
    const approval = await spokeManagerApproval({ chain, wallet, spoke: plan.spoke, router: routers.actionRouter, deadline })
    const underlying = asset.underlying as Address
    const data =
      plan.feeAction === "supply"
        ? encodeFunctionData({
            abi: avanaActionRouterAbi,
            functionName: "supply",
            args: [
              plan.spoke,
              plan.reserveId,
              plan.amount,
              fee,
              approval,
              await buildPull({
                chain,
                wallet,
                spender: routers.actionRouter,
                permit2: routers.permit2,
                legs: [
                  { token: underlying, amount: plan.amount },
                  { token: underlying, amount: fee },
                ],
                deadline,
                ...(deps.permit2Nonce ? { nonce: deps.permit2Nonce } : {}),
                onApproval: record("approve"),
              }),
            ],
          })
        : encodeFunctionData({ abi: avanaActionRouterAbi, functionName: "withdraw", args: [plan.spoke, plan.reserveId, plan.amount, fee, approval] })
    const sent = await sendRouterCall({ chain, wallet, call: { to: routers.actionRouter, data }, onSubmitted: record(plan.feeAction) })
    if (sent.status !== "success") return result(deps, intent, "failed", sent.hash, "The transaction reverted.")
    deps.onConfirmed?.()
    // What the chain moved: the supply's pull less its fee, or what the withdrawal paid out plus the fee kept from it.
    const executed = executedTokenAmount({
      logs: sent.logs,
      wallet: wallet.account,
      token: underlying,
      direction: plan.feeAction === "supply" ? "out" : "in",
      fee,
    })
    return result(deps, intent, "success", sent.hash, undefined, true, executed === null ? undefined : Number(formatUnits(executed, asset.decimals)))
  } catch (error) {
    if (isUserRejection(error)) return result(deps, intent, "failed", "", "You rejected the transaction.")
    const message =
      error instanceof ActionError || error instanceof RouterCallRejectedError ? error.message : (sendMessageOf(error) ?? "The transaction failed.")
    return result(deps, intent, "failed", "", message)
  }
}
