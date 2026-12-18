import { actionDeadlineSeconds } from "@/app/lib/settings/app-settings"
import { encodeFunctionData, isAddress, parseAbi, type Address, type Hex } from "viem"
import { recordSentHashes, recordSubmittedIntent, type IntentRecorder } from "@/app/lib/intents/record-intent"
import type { FeeRules } from "@/app/lib/fees/front-end-fee"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
import { NO_NFT_PERMIT, lpVaultNftPermit, planLpVaultNftPermit } from "@/app/lib/routers/permits"
import { buildPull, planPullSteps, type RouterCall, type RouterChain, type RouterReads, type RouterWallet } from "@/app/lib/routers/pull"
import { TRANSACTION_STEP, type WalletStep } from "@/app/lib/routers/wallet-steps"
import { ROUTERS_UNAVAILABLE, routerAddresses, type RouterAddresses } from "@/app/lib/routers/router-addresses"
import { RouterCallRejectedError, sendRouterCall } from "@/app/lib/routers/send"
import type { ChainBorrowRefs, ChainMarketRef, PledgeableLp } from "@/app/lib/borrow-system/chain-refs"
import type { ActionResult, TransactionActionType, TransactionIntent, TransactionPreview } from "@/app/lib/borrow-system/contracts"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model"
import {
  borrowRouterLegs,
  CurrentActionError,
  encodeBorrowRouterCall,
  planCurrentBorrowAction,
  receivedLabel,
  type BorrowRouterCall,
} from "./current-actions"

/** How long a sent action and its signatures stay valid on chain (Settings → Transaction deadline). */
export { actionDeadlineSeconds }
/** A pledge may take every LP NFT of the market when they fall short of the amount by at most this much (bps), for a value that moved since it was shown. */
const PLEDGE_SHORTFALL_BPS = 100n

export { ROUTERS_UNAVAILABLE }

/** What sending reads from the account's chain. */
export type BorrowChain = RouterChain

/** The connected wallet on the account's chain. */
export type BorrowWallet = RouterWallet

export type BorrowExecutionDeps = {
  refs(wallet: string): ChainBorrowRefs | null
  /** The wallet's LP NFTs that a market accepts (for a pledge). */
  lps?(wallet: string): readonly PledgeableLp[]
  chain(chainId: number): BorrowChain | null
  wallet(chainId: number): Promise<BorrowWallet | null>
  state(): BorrowSystemState
  /** The chain's routers; defaults to the manifest's, as Convex serves them. */
  routers?(chainId: number): RouterAddresses | null
  onConfirmed?(pledgedMarket?: ChainMarketRef, wallet?: string): void
  rules?: FeeRules
  now?: () => number
  /** Reports each sent transaction to Convex; defaults to `recordSubmittedIntent`, which does nothing without a session. */
  recordIntent?: IntentRecorder
  /** The Permit2 nonce of a signature (random by default). */
  permit2Nonce?: () => bigint
}

/**
 * Whole LP positions covering `target`: the smallest one that covers it alone, else the largest first until they do.
 * Null when all of them together fall short.
 */
export function pickCovering<T>(items: readonly T[], value: (item: T) => bigint, target: bigint): T[] | null {
  const asc = [...items].sort((a, b) => (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0))
  const single = asc.find((item) => value(item) >= target)
  if (single) return [single]
  const picked: T[] = []
  let sum = 0n
  for (const item of asc.reverse()) {
    picked.push(item)
    sum += value(item)
    if (sum >= target) return picked
  }
  return null
}

/**
 * The LP NFTs a pledge of `amountUsd6` in the market `poolSlug` takes: only `positionKey`'s when given, else whole NFTs
 * covering the amount (pickCovering), else every NFT of the market when they fall short by at most
 * PLEDGE_SHORTFALL_BPS. Null when the wallet's NFTs cannot cover it.
 */
export function selectPledgeLps(
  lps: readonly PledgeableLp[],
  market: { chainId: number; marketId: string; integrationId?: number },
  amountUsd6: bigint,
  positionKey?: string,
): PledgeableLp[] | null {
  const owned = lps.filter(
    (lp) =>
      lp.chainId === market.chainId &&
      lp.marketId === market.marketId &&
      (market.integrationId === undefined || lp.integrationId === market.integrationId),
  )
  if (positionKey) {
    const one = owned.find((lp) => lp.positionKey.toLowerCase() === positionKey.toLowerCase())
    return one ? [one] : null
  }
  if (owned.length === 0) return null
  const total = owned.reduce((s, lp) => s + lp.valueUsd6, 0n)
  return (
    pickCovering(owned, (lp) => lp.valueUsd6, amountUsd6) ??
    (total * 10_000n >= amountUsd6 * (10_000n - PLEDGE_SHORTFALL_BPS) ? owned : null)
  )
}

/** The position key a pledge intent carries: the one LP NFT that covers the amount, if one does. */
export function pledgePositionKey(
  refs: ChainBorrowRefs | null,
  lps: readonly PledgeableLp[],
  poolSlug: string,
  amountUsd6: bigint,
): `0x${string}` | undefined {
  const market = refs?.markets?.find((m) => m.poolSlug === poolSlug)
  const picked = market && amountUsd6 > 0n ? selectPledgeLps(lps, market, amountUsd6) : null
  return picked?.length === 1 ? picked[0]!.positionKey : undefined
}

const NO_METRICS = {
  collateralValueUsd6: 0n,
  borrowCapacityUsd6: 0n,
  availableBorrowCapacityUsd6: 0n,
  totalBorrowedUsd6: 0n,
  currentLtvWad: 0n,
  healthFactorWad: null,
}

function result(
  deps: BorrowExecutionDeps,
  intent: TransactionIntent,
  status: "success" | "failed",
  hash: string,
  extra: { chainId?: number; error?: string; executedUsd6?: bigint; feeIncluded?: boolean; receivedLabel?: string } = {},
): ActionResult {
  const timestamp = deps.now?.() ?? Date.now()
  const actionType: TransactionActionType = intent.actionType
  const preview: TransactionPreview = {
    intent,
    allowed: status === "success",
    warnings: [],
    validationErrors: extra.error ? [extra.error] : [],
    riskLabel: "safe",
    before: NO_METRICS,
    after: NO_METRICS,
  }
  const { executedUsd6, ...receiptFields } = extra
  const receipt = { id: intent.id, hash, status, actionType, simulated: false, timestamp, ...receiptFields }
  return {
    preview,
    receipt,
    result: receipt,
    historyItem: {
      id: intent.id,
      intentId: intent.id,
      walletId: intent.walletId,
      ...(intent.marketId ? { marketId: intent.marketId } : {}),
      ...(intent.assetId ? { assetId: intent.assetId } : {}),
      kind: actionType,
      status,
      requestedAmountUsd6: intent.amountUsd6,
      executedAmountUsd6: status === "success" ? (executedUsd6 ?? intent.amountUsd6) : 0n,
      simulated: false,
      timestamp,
      hash,
    },
    state: deps.state(),
  }
}

/**
 * The wallet prompts `executeBorrowOnChain` asks for with `call`, in order, from the same reads and without sending
 * anything: a pledge's NFT permit or approval, the pull's (`planPullSteps`), then the router transaction. Null when the
 * chain's routers are unknown. `symbolOf` names the pulled tokens.
 */
export async function planBorrowWalletSteps(args: {
  chain: RouterReads
  owner: Address
  chainId: number
  call: BorrowRouterCall
  routers?: (chainId: number) => RouterAddresses | null
  symbolOf?: (token: Address) => string | undefined
}): Promise<WalletStep[] | null> {
  const { chain, owner, chainId, call } = args
  const routers = (args.routers ?? routerAddresses)(chainId)
  if (!routers) return null
  const nft =
    call.kind === "pledge"
      ? await planLpVaultNftPermit({ chain, owner, chainId, router: routers.borrowRouter, npm: call.npm, tokenId: call.tokenId, lpVault: call.lpVault })
      : []
  const pull = await planPullSteps({
    chain,
    owner,
    chainId,
    spender: routers.borrowRouter,
    permit2: routers.permit2,
    legs: borrowRouterLegs(call),
    ...(args.symbolOf ? { symbolOf: args.symbolOf } : {}),
  })
  return [...nft, ...pull, TRANSACTION_STEP]
}

const erc20Transfer = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"])

/**
 * A pledge's or a collateral withdrawal's fee as a plain `transfer` to `recipient`, and the router call with no fee
 * left in it. Null when there is no fee, no recipient, or another action. Throws when the fee is above its cap (25 bps
 * of the value moved), the ceiling the router would have enforced.
 */
export function plainFeeTransfer(call: BorrowRouterCall, recipient: string | undefined): { transfer: RouterCall; call: BorrowRouterCall } | null {
  if (call.kind !== "pledge" && call.kind !== "withdrawCollateral") return null
  if (call.fee === 0n || !recipient || !isAddress(recipient)) return null
  if (call.feeCap === undefined || call.fee > call.feeCap) throw new CurrentActionError("The app fee is above its cap.")
  return {
    transfer: {
      to: call.feeToken,
      data: encodeFunctionData({ abi: erc20Transfer, functionName: "transfer", args: [recipient, call.fee] }),
    },
    call: { ...call, fee: 0n },
  }
}

/**
 * Sends a pledge, a borrow, a repay, a collateral withdrawal or an LP fee claim as one call to the `AvanaBorrowRouter`,
 * the front-end fee inside it (contracts/design/routers.md): at most one signature (the fee's or the repay's token
 * pull by Permit2 or EIP-2612, and for a pledge the NFT permit for the LPVault) and one transaction, simulated before
 * the wallet sends it. Resolves with a failed result (never throws) for anything the chain or the wallet refuses.
 */
export async function executeBorrowOnChain(deps: BorrowExecutionDeps, intent: TransactionIntent): Promise<ActionResult> {
  const refs = deps.refs(intent.walletId)
  if (!refs) return result(deps, intent, "failed", "", { error: "Your accounts are still loading." })

  let chainId: number | undefined
  try {
    const plan = await planCurrentBorrowAction(deps, intent, refs)
    chainId = plan.chainId
    const routers = (deps.routers ?? routerAddresses)(plan.chainId)
    if (!routers) throw new CurrentActionError(ROUTERS_UNAVAILABLE)
    const wallet = await deps.wallet(plan.chainId)
    if (!wallet || wallet.account.toLowerCase() !== intent.walletId.toLowerCase()) {
      throw new CurrentActionError("Connect the selected wallet on this network.")
    }
    const chain = deps.chain(plan.chainId)
    if (!chain) throw new CurrentActionError("This network is unavailable.")
    const recorder = deps.recordIntent ?? recordSubmittedIntent
    const record = (kind: string) => (hash: Hex) =>
      recordSentHashes(recorder, { chainId: plan.chainId, wallet: wallet.account, kind, hashes: [hash] })

    const deadline = (await chain.latestBlockTimestamp()) + actionDeadlineSeconds()
    // A pledge or a collateral withdrawal in a batch pays its fee as a plain ERC-20 transfer to the fee recipient, in
    // the same `wallet_sendCalls` batch: no allowance for the router, which wallets flag as an unnecessary permission.
    const feeRecipient = refs.feeRecipients?.find((r) => r.chainId === plan.chainId)?.recipient
    if (plan.pledge) {
      // Home Borrow with a wallet LP: the pledge goes first, in the wallet's batch with the borrow (one confirmation),
      // as Loop sends an unpledged NFT; a wallet without batches sends it as its own transaction first.
      const pledgeFee = plainFeeTransfer(plan.pledge, wallet.batch ? feeRecipient : undefined)
      if (pledgeFee) wallet.batch!.queued.push(pledgeFee.transfer)
      const pledgeCall = pledgeFee ? pledgeFee.call : plan.pledge
      if (pledgeCall.kind !== "pledge") throw new CurrentActionError("Select an eligible LP position.")
      const pledgeNft = await lpVaultNftPermit({
        chain,
        wallet,
        router: routers.borrowRouter,
        npm: pledgeCall.npm,
        tokenId: pledgeCall.tokenId,
        lpVault: pledgeCall.lpVault,
        deadline,
        onApproval: record("approve"),
      })
      const pledgePull = await buildPull({
        chain,
        wallet,
        spender: routers.borrowRouter,
        permit2: routers.permit2,
        legs: borrowRouterLegs(pledgeCall),
        deadline,
        ...(deps.permit2Nonce ? { nonce: deps.permit2Nonce } : {}),
        onApproval: record("approve"),
      })
      const pledgeTx = { to: routers.borrowRouter, data: encodeBorrowRouterCall(plan.adapter as Address, pledgeCall, pledgePull, pledgeNft) }
      if (wallet.batch) wallet.batch.queued.push(pledgeTx)
      else {
        const pledged = await sendRouterCall({ chain, wallet, call: pledgeTx, onSubmitted: record("pledge") })
        if (pledged.status !== "success") return result(deps, intent, "failed", pledged.hash, { chainId, error: "The pledge reverted." })
      }
    }
    const plainFee = plainFeeTransfer(plan.call, wallet.batch ? feeRecipient : undefined)
    if (plainFee) wallet.batch!.queued.push(plainFee.transfer)
    const call = plainFee ? plainFee.call : plan.call
    const nft =
      call.kind === "pledge"
        ? await lpVaultNftPermit({
            chain,
            wallet,
            router: routers.borrowRouter,
            npm: call.npm,
            tokenId: call.tokenId,
            lpVault: call.lpVault,
            deadline,
            onApproval: record("approve"),
          })
        : NO_NFT_PERMIT
    const pull = await buildPull({
      chain,
      wallet,
      spender: routers.borrowRouter,
      permit2: routers.permit2,
      legs: borrowRouterLegs(call),
      deadline,
      ...(deps.permit2Nonce ? { nonce: deps.permit2Nonce } : {}),
      onApproval: record("approve"),
    })
    const sent = await sendRouterCall({
      chain,
      wallet,
      call: { to: routers.borrowRouter, data: encodeBorrowRouterCall(plan.adapter as Address, call, pull, nft) },
      onSubmitted: record(plan.feeAction),
    })
    if (sent.status !== "success") return result(deps, intent, "failed", sent.hash, { chainId, error: "The transaction reverted." })
    deps.onConfirmed?.(intent.actionType === "deposit" ? plan.market : undefined, wallet.account)
    const collateralChange = plan.after.collateralValueUsd6 - plan.before.collateralValueUsd6
    const lpAction = call.kind === "pledge" || call.kind === "withdrawCollateral"
    const received = call.kind === "withdrawCollateral" ? receivedLabel(plan.market, plan.received) : null
    return result(deps, intent, "success", sent.hash, {
      chainId,
      feeIncluded: true,
      ...(received ? { receivedLabel: received } : {}),
      ...(lpAction ? { executedUsd6: collateralChange < 0n ? -collateralChange : collateralChange } : {}),
    })
  } catch (error) {
    if (isUserRejection(error))
      return result(deps, intent, "failed", "", { ...(chainId ? { chainId } : {}), error: "You rejected the transaction." })
    const message =
      error instanceof CurrentActionError || error instanceof RouterCallRejectedError ? error.message : "The transaction failed."
    return result(deps, intent, "failed", "", { ...(chainId ? { chainId } : {}), error: message })
  }
}
