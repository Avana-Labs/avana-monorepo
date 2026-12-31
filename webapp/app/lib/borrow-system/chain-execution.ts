import { actionDeadlineSeconds } from "@/app/lib/settings/app-settings"
import type { Address, Hex, Log } from "viem"
import { recordSentHashes, recordSubmittedIntent, type IntentRecorder } from "@/app/lib/intents/record-intent"
import type { FeeRules } from "@/app/lib/fees/front-end-fee"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
import { NO_NFT_PERMIT, lpVaultNftPermit, planLpVaultNftPermit } from "@/app/lib/routers/permits"
import { buildPull, planPullSteps, type RouterChain, type RouterReads, type RouterWallet } from "@/app/lib/routers/pull"
import type { CallMode } from "@/app/lib/routers/atomic-batch"
import { TRANSACTION_STEP, walletWindows, type WalletStep } from "@/app/lib/routers/wallet-steps"
import { ROUTERS_UNAVAILABLE, routerAddresses, routersMissing, type RouterAddresses } from "@/app/lib/routers/router-addresses"
import { RouterCallRejectedError, sendRouterCall } from "@/app/lib/routers/send"
import { executedTokenAmount } from "@/app/lib/routers/token-transfers"
import { PLEDGE_REVERTED, sendMessageOf } from "@/app/lib/routers/send-messages"
import type { ChainBorrowRefs, ChainMarketRef, PledgeableLp } from "@/app/lib/borrow-system/chain-refs"
import type { ActionResult, TransactionActionType, TransactionIntent, TransactionPreview } from "@/app/lib/borrow-system/contracts"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model"
import {
  borrowRouterLegs,
  CurrentActionError,
  encodeBorrowRouterCall,
  planCurrentBorrowAction,
  type BorrowRouterCall,
} from "./current-actions"

/** How long a sent action and its signatures stay valid on chain (Settings → Transaction deadline). */
export { actionDeadlineSeconds }
/** A pledge may take every LP NFT of the market when they fall short of the amount by at most this much (bps), for a value that moved since it was shown. */
const PLEDGE_SHORTFALL_BPS = 100n

export { ROUTERS_UNAVAILABLE }

export type BorrowChain = RouterChain

export type BorrowWallet = RouterWallet

export type BorrowExecutionDeps = {
  refs(wallet: string): ChainBorrowRefs | null
  lps?(wallet: string): readonly PledgeableLp[]
  chain(chainId: number): BorrowChain | null
  wallet(chainId: number): Promise<BorrowWallet | null>
  state(): BorrowSystemState
  routers?(chainId: number): RouterAddresses | null
  onConfirmed?(pledgedMarket?: ChainMarketRef, wallet?: string): void
  rules?: FeeRules
  now?: () => number
  recordIntent?: IntentRecorder
  /** The Permit2 nonce of a signature (random by default). */
  permit2Nonce?: () => bigint
}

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
  extra: { chainId?: number; error?: string; executedUsd6?: bigint; executedAmount?: number; feeIncluded?: boolean } = {},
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
 * A borrow's or a repay's amount as its transaction moved it: what reached the wallet plus the fee kept from it, or
 * what left it less the fee, in the debt token, with its dollars at the reserve's price. Nothing when the logs do not
 * show it, so the receipt keeps the reviewed amount.
 */
function executedDebt(
  refs: ChainBorrowRefs,
  chainId: number,
  spoke: string,
  call: BorrowRouterCall,
  logs: readonly Log[],
  wallet: Address,
): { executedAmount?: number; executedUsd6?: bigint } {
  if (call.kind !== "borrow" && call.kind !== "repay") return {}
  const reserve = refs.debtReserves.find(
    (r) => r.chainId === chainId && r.spoke.toLowerCase() === spoke.toLowerCase() && BigInt(r.reserveId) === call.reserveId,
  )
  if (!reserve) return {}
  const units = executedTokenAmount({
    logs,
    wallet,
    token: reserve.asset as Address,
    direction: call.kind === "borrow" ? "in" : "out",
    fee: call.fee,
  })
  if (units === null) return {}
  const scale = 10n ** BigInt(reserve.decimals)
  return {
    executedAmount: Number(units) / Number(scale),
    ...(reserve.priceUsd8 ? { executedUsd6: (units * BigInt(reserve.priceUsd8)) / (100n * scale) } : {}),
  }
}

/**
 * The wallet prompts `executeBorrowOnChain` asks for with `call`, in order, from the same reads and without sending
 * anything: a pledge's NFT permit or approval, the pull's (`planPullSteps`), then the router transaction; a borrow that
 * pledges first lists the pledge's own prompts and its transaction ahead of them. Null when the chain's routers are
 * unknown. `symbolOf` names the pulled tokens.
 */
export async function planBorrowWalletSteps(args: {
  chain: RouterReads
  owner: Address
  chainId: number
  call: BorrowRouterCall
  /** The pledge sent ahead of a borrow (Home Borrow with a wallet LP). */
  pledge?: Extract<BorrowRouterCall, { kind: "pledge" }> | null
  routers?: (chainId: number) => RouterAddresses | null
  symbolOf?: (token: Address) => string | undefined
  /** The wallet's call mode (atomic-batch.ts): setup as calls, never a signature. */
  calls?: CallMode | null
}): Promise<WalletStep[] | null> {
  const { chain, owner, chainId, call, calls } = args
  const routers = (args.routers ?? routerAddresses)(chainId)
  if (!routers) return null
  const prompts = async (one: BorrowRouterCall): Promise<WalletStep[]> => [
    ...(one.kind === "pledge"
      ? await planLpVaultNftPermit({ chain, owner, chainId, router: routers.borrowRouter, npm: one.npm, tokenId: one.tokenId, lpVault: one.lpVault, calls })
      : []),
    ...(await planPullSteps({
      chain,
      owner,
      chainId,
      spender: routers.borrowRouter,
      permit2: routers.permit2,
      legs: borrowRouterLegs(one),
      ...(args.symbolOf ? { symbolOf: args.symbolOf } : {}),
      calls,
    })),
  ]
  const pledge: WalletStep[] = args.pledge ? [...(await prompts(args.pledge)), { kind: "transaction", purpose: "pledge" }] : []
  return walletWindows([...pledge, ...(await prompts(call)), TRANSACTION_STEP], calls)
}

/**
 * Sends a pledge, a borrow, a repay, a collateral withdrawal or an LP fee claim as one call to the `AvanaBorrowRouter`,
 * the front-end fee inside it (contracts/design/routers.md), simulated before the wallet sends it. A wallet with a call
 * queue signs nothing: the NFT's approval of the LPVault and exact token approvals of the router go out with the call,
 * in one atomic batch (one window) or one after another. Otherwise at most one signature (the fee's or the repay's
 * token pull by Permit2 or EIP-2612, and for a pledge the NFT permit for the LPVault) and one transaction. Resolves
 * with a failed result (never throws) for anything the chain or the wallet refuses.
 */
export async function executeBorrowOnChain(deps: BorrowExecutionDeps, intent: TransactionIntent): Promise<ActionResult> {
  const refs = deps.refs(intent.walletId)
  if (!refs) return result(deps, intent, "failed", "", { error: "Your accounts are still loading." })

  let chainId: number | undefined
  // A pledge sent as its own transaction is on chain even when the borrow after it fails: the positions are read again.
  let pledgedApart: (() => void) | null = null
  try {
    const plan = await planCurrentBorrowAction(deps, intent, refs)
    chainId = plan.chainId
    const routers = (deps.routers ?? routerAddresses)(plan.chainId)
    if (!routers) throw new CurrentActionError(routersMissing())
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
    if (plan.pledge) {
      // The deployed BorrowRouter has no call that pledges and borrows at once: an atomic wallet sends the pledge in the
      // batch with the borrow (one window); any other wallet sends it as its own transaction first.
      const pledgeCall = plan.pledge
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
      if (wallet.batch?.mode === "atomic") wallet.batch.queued.push({ ...pledgeTx, step: { kind: "transaction", purpose: "pledge" } })
      else {
        const pledged = await sendRouterCall({ chain, wallet, call: pledgeTx, onSubmitted: record("pledge") })
        if (pledged.status !== "success") return result(deps, intent, "failed", pledged.hash, { chainId, error: PLEDGE_REVERTED })
        pledgedApart = () => deps.onConfirmed?.(plan.market, wallet.account)
      }
    }
    const call = plan.call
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
    if (sent.status !== "success") {
      pledgedApart?.()
      return result(deps, intent, "failed", sent.hash, { chainId, error: "The transaction reverted." })
    }
    // A borrow that pledged first opened the account too: its market is named, so the next read finds the new account.
    deps.onConfirmed?.(intent.actionType === "deposit" || plan.pledge ? plan.market : undefined, wallet.account)
    const collateralChange = plan.after.collateralValueUsd6 - plan.before.collateralValueUsd6
    const lpAction = call.kind === "pledge" || call.kind === "withdrawCollateral"
    return result(deps, intent, "success", sent.hash, {
      chainId,
      feeIncluded: true,
      ...(lpAction ? { executedUsd6: collateralChange < 0n ? -collateralChange : collateralChange } : {}),
      ...executedDebt(refs, plan.chainId, plan.spoke, call, sent.logs, wallet.account),
    })
  } catch (error) {
    pledgedApart?.()
    if (isUserRejection(error))
      return result(deps, intent, "failed", "", { ...(chainId ? { chainId } : {}), error: "You rejected the transaction." })
    const message =
      error instanceof CurrentActionError || error instanceof RouterCallRejectedError
        ? error.message
        : (sendMessageOf(error) ?? "The transaction failed.")
    return result(deps, intent, "failed", "", { ...(chainId ? { chainId } : {}), error: message })
  }
}
