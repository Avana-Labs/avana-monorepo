import { encodeFunctionData, formatUnits, isAddress, maxUint256, parseAbi, parseUnits, zeroAddress, type Address, type Hex } from "viem"
import { buildActionBatch, sendActionBatch, type Call } from "@/app/lib/fees/fee-batch"
import { frontendFeeAmount, frontendFeeRules, type FeeRules } from "@/app/lib/fees/front-end-fee"
import { isUserRejection } from "@/app/lib/swap-system/swap-execution"
import { recordSentHashes, recordSubmittedIntent } from "@/app/lib/intents/record-intent"
import type { BorrowChain, BorrowWallet } from "@/app/lib/borrow-system/chain-execution"
import type { LendHubAssetRef } from "@/app/lib/lend-system/chain-lend-refs"
import type { LendActionResult, LendTransactionIntent, LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import type { LendSystemState } from "@/app/lib/lend-system/model"

export const LEND_SPOKE_ABI = parseAbi([
  "function supply(uint256 reserveId, uint256 amount, address onBehalfOf) returns (uint256, uint256)",
  "function withdraw(uint256 reserveId, uint256 amount, address onBehalfOf) returns (uint256, uint256)",
  "function getUserSuppliedAssets(uint256 reserveId, address user) view returns (uint256)",
])
const ERC20_ABI = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
])

export type LendExecutionDeps = {
  hubAssets(): readonly LendHubAssetRef[] | null
  feeRecipient(walletId: string, chainId: number): string | undefined
  chain(chainId: number): BorrowChain | null
  wallet(chainId: number): Promise<BorrowWallet | null>
  state(): LendSystemState
  onConfirmed?(): void
  rules?: FeeRules
  now?: () => number
}

type PlannedLend = { feeAction: "supply" | "withdraw"; calls: Call[]; amount: bigint }

class ActionError extends Error {}

/** A whole-token amount in base units (float input from the action page). */
function toUnits(amount: number, decimals: number): bigint {
  if (!Number.isFinite(amount) || amount <= 0) return 0n
  return parseUnits(amount.toFixed(decimals), decimals)
}

/** The one lend reserve a supply goes to: the asset's reserve that is neither paused nor frozen; an error when none or several are. */
function supplyReserve(asset: LendHubAssetRef) {
  const open = asset.lendReserves.filter((r) => !r.paused && !r.frozen)
  if (open.length === 0) throw new ActionError("This asset cannot be supplied right now.")
  if (open.length > 1) throw new ActionError("This asset has more than one Lend Spoke; supply is not available here yet.")
  return open[0]!
}

function planSupply(asset: LendHubAssetRef, account: Address, amount: bigint): PlannedLend {
  const reserve = supplyReserve(asset)
  const spoke = reserve.spoke as Address
  return {
    feeAction: "supply",
    amount,
    calls: [
      { to: asset.underlying as Address, data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [spoke, amount] }) },
      {
        to: spoke,
        data: encodeFunctionData({ abi: LEND_SPOKE_ABI, functionName: "supply", args: [BigInt(reserve.reserveId), amount, account] }),
      },
    ],
  }
}

/**
 * Withdraws `requested` from the asset's lend reserves, largest supply first, each at most what it holds now. A reserve
 * the request empties is withdrawn with the maximum amount, which the Spoke caps to the whole supply at execution, so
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
  const order = held.filter((r) => r.supplied > 0n).sort((a, b) => (a.supplied > b.supplied ? -1 : a.supplied < b.supplied ? 1 : 0))
  if (order.length === 0) throw new ActionError("Nothing is supplied to withdraw.")
  const calls: Call[] = []
  let left = requested
  for (const r of order) {
    if (left <= 0n) break
    const take = r.supplied < left ? r.supplied : left
    calls.push({
      to: r.spoke as Address,
      data: encodeFunctionData({ abi: LEND_SPOKE_ABI, functionName: "withdraw", args: [BigInt(r.reserveId), take === r.supplied ? maxUint256 : take, account] }),
    })
    left -= take
  }
  if (left > 0n) throw new ActionError("The amount exceeds your supplied balance.")
  return { feeAction: "withdraw", calls, amount: requested }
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
    if (intent.actionType === "deposit") {
      supplyReserve(asset)
      const balance = await chain.readContract({
        address: asset.underlying as Address, abi: ERC20_ABI, functionName: "balanceOf", args: [account],
      }) as bigint
      if (requested > balance) validationErrors.push("The amount exceeds your wallet balance.")
      else after = metrics(supplied + requested, principal + tokens(requested))
    } else if (requested > supplied || tokens(requested) > maxWithdrawable) {
      validationErrors.push("The amount exceeds your available withdrawal.")
    } else {
      const remaining = supplied - requested
      after = metrics(remaining, principal * tokens(remaining) / tokens(supplied))
    }
    return { intent, allowed: validationErrors.length === 0, warnings: [], validationErrors, before, after, maxWithdrawable }
  } catch (error) {
    return { intent, allowed: false, warnings: [], validationErrors: [error instanceof ActionError ? error.message : "Could not read this market. Try again."], before: NO_METRICS, after: NO_METRICS }
  }
}

function result(
  deps: LendExecutionDeps,
  intent: LendTransactionIntent,
  status: "success" | "failed",
  hash: string,
  error?: string,
  feeIncluded?: boolean,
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
  const amount = payload?.type === "deposit" ? payload.depositAmount : payload?.type === "withdraw" ? payload.withdrawAmount : 0
  const state = deps.state()
  return {
    preview,
    receipt: { id: intent.id, hash, status, actionType, simulated: false, timestamp, feeIncluded, ...(error ? { error } : {}) },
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
 * Sends a Lend supply or withdrawal to the asset's Lend Spoke in the fee batch (Q-409): the supply, to the asset's one
 * open lend reserve on its chain, with its approval and its fee (10 bps of the amount, in the supplied token) first; the withdrawal, from the asset's lend reserves
 * largest first, with its fee last. Claim is not sent from here. Resolves with a failed result (never throws) for
 * anything the chain or the wallet refuses.
 */
export async function executeLendOnChain(deps: LendExecutionDeps, intent: LendTransactionIntent): Promise<LendActionResult> {
  if (intent.actionType !== "deposit" && intent.actionType !== "withdraw") {
    return result(deps, intent, "failed", "", "This action is not available yet.")
  }
  try {
    const { asset, chain, requested } = resolveIntent(deps, intent)
    const wallet = await deps.wallet(asset.chainId)
    if (!wallet) throw new ActionError("Connect a wallet on this network.")
    if (wallet.account.toLowerCase() !== intent.walletId.toLowerCase()) throw new ActionError("The connected account changed. Review the action again.")

    const plan =
      intent.actionType === "deposit"
        ? planSupply(asset, wallet.account, requested)
        : await planWithdraw(chain, asset, wallet.account, requested)
    const fee = frontendFeeAmount(plan.feeAction, plan.amount, asset.decimals, deps.rules ?? frontendFeeRules(), BigInt(asset.priceUsd8))
    const batch = await buildActionBatch({
      action: plan.feeAction,
      account: wallet.account,
      calls: plan.calls,
      quote: { feeAmount: fee },
      feeToken: asset.underlying as Address,
      chain: {
        ...chain.batchChain(zeroAddress),
        async readFeeRecipient() {
          const address = deps.feeRecipient(intent.walletId, asset.chainId)
          if (!address || !isAddress(address) || address === zeroAddress) throw new ActionError("This market's fee configuration is unavailable.")
          return address
        },
      },
    })
    const sent = await sendActionBatch(plan.feeAction, batch, wallet, undefined, (hash, kind) =>
      recordSentHashes(recordSubmittedIntent, { chainId: asset.chainId, wallet: wallet.account, kind, hashes: [hash] }),
    )

    let hash: Hex | null = null
    let ok = true
    if (sent.kind === "batch") {
      const r = await wallet.waitForCalls(sent.id)
      ok = r.status === "success"
      hash = r.hash
      recordSentHashes(recordSubmittedIntent, { chainId: asset.chainId, wallet: wallet.account, kind: plan.feeAction, hashes: [hash] })
    } else {
      for (const h of sent.hashes) {
        hash = h
        if ((await chain.waitForReceipt(h)) !== "success") {
          ok = false
          break
        }
      }
    }
    if (!ok) return result(deps, intent, "failed", hash ?? "", "The transaction reverted.")
    deps.onConfirmed?.()
    return result(deps, intent, "success", hash ?? "", undefined, sent.feeIncluded)
  } catch (error) {
    if (isUserRejection(error)) return result(deps, intent, "failed", "", "You rejected the transaction.")
    return result(deps, intent, "failed", "", error instanceof ActionError ? error.message : "The transaction failed.")
  }
}
