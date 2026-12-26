import type { CallMode } from "@/app/lib/routers/atomic-batch"
import { isAddress, type Address } from "viem"
import type { ChainBorrowRefs, PledgeableLp } from "@/app/lib/borrow-system/chain-refs"
import type {
  TransactionIntent,
  TransactionMetricsSnapshot,
  TransactionPreview,
  TransactionRiskLabel,
} from "@/app/lib/borrow-system/contracts"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model"
import { planBorrowWalletSteps, type BorrowChain } from "@/app/lib/borrow-system/chain-execution"
import type { RouterAddresses } from "@/app/lib/routers/router-addresses"
import type { WalletStep } from "@/app/lib/routers/wallet-steps"
import type { TokenFigure } from "@/app/lib/action-system/wallet-flow"
import { CurrentActionError, planCurrentBorrowAction } from "./current-actions"
import { RISKY_HEALTH_FACTOR } from "@/app/lib/health/health-factor-bands"

/**
 * Previews of a borrow, a repay, a pledge, a collateral withdrawal or a fee collection at the latest block, in the shape
 * the action pages already read: the router call the executor would send (`planCurrentBorrowAction`), its before and
 * after from the Spoke's own account data and the LP vault, and the wallet prompts sending it asks for.
 */

export type BorrowPreviewDeps = {
  refs(wallet: string): ChainBorrowRefs | null
  /** The wallet's LP NFTs a market accepts (`pledgeableLps`), for the value of the NFT a pledge sends. */
  lps?(wallet: string): readonly PledgeableLp[]
  chain(chainId: number): Pick<BorrowChain, "readContract" | "latestBlockTimestamp"> | null
  state(): BorrowSystemState
  /** The chain's routers, for the wallet prompts; defaults to the manifest's. */
  routers?(chainId: number): RouterAddresses | null
  /** How the connected wallet takes an action's calls (`walletCallMode`); signatures when not given. */
  callMode?(chainId: number): Promise<CallMode | null>
}

/** Health factors below these are shown as danger and warning (WAD). */
const DANGER_HF = 1_100_000_000_000_000_000n
// "Risky" starts where it does on every page (1.50).
const WARNING_HF = BigInt(Math.round(RISKY_HEALTH_FACTOR * 100)) * 10n ** 16n

const EMPTY: TransactionMetricsSnapshot = {
  collateralValueUsd6: 0n,
  borrowCapacityUsd6: 0n,
  availableBorrowCapacityUsd6: 0n,
  totalBorrowedUsd6: 0n,
  currentLtvWad: 0n,
  healthFactorWad: null,
}

function riskLabel(hf: bigint | null): TransactionRiskLabel {
  if (hf === null) return "safe"
  if (hf < DANGER_HF) return "danger"
  if (hf < WARNING_HF) return "warning"
  return "safe"
}

function blocked(intent: TransactionIntent, reason: string): TransactionPreview {
  return {
    intent,
    allowed: false,
    warnings: [],
    validationErrors: [reason],
    riskLabel: "safe",
    before: EMPTY,
    after: EMPTY,
  }
}

/** The token's symbol: a listed pool token's own, else the tail of its debt reserve's slug. */
function symbolIn(refs: ChainBorrowRefs, chainId: number, token: Address): string | undefined {
  const lower = token.toLowerCase()
  for (const market of refs.markets ?? []) {
    if (market.chainId !== chainId) continue
    const index = market.tokens?.findIndex((entry) => entry.toLowerCase() === lower) ?? -1
    const symbol = index >= 0 ? market.tokenSymbols?.[index] : undefined
    if (symbol) return symbol
  }
  // A debt reserve's slug is Spoke-scoped and ends with its token ("chain-31337-uni-v3-stable-usdc"): name the token.
  const reserve = refs.debtReserves.find((r) => r.chainId === chainId && r.asset.toLowerCase() === lower)
  const tail = reserve?.assetSlug.split("-").at(-1)
  return tail ? tail.toUpperCase() : undefined
}

/** The fees of a planned action in the tokens it pays them in: a borrow that pledges first pays both. */
function planFees(refs: ChainBorrowRefs, plan: Awaited<ReturnType<typeof planCurrentBorrowAction>>): TokenFigure[] {
  const figure = (reserve: ChainBorrowRefs["debtReserves"][number] | undefined, fee: bigint): TokenFigure[] => {
    if (!reserve || fee <= 0n) return []
    const amount = Number(fee) / 10 ** reserve.decimals
    return [
      {
        symbol: symbolIn(refs, plan.chainId, reserve.asset as Address) ?? "",
        amount,
        usd: (amount * Number(reserve.priceUsd8 ?? "0")) / 1e8,
      },
    ]
  }
  const inSpoke = refs.debtReserves.filter((r) => r.chainId === plan.chainId && r.spoke.toLowerCase() === plan.spoke.toLowerCase())
  const byId = (id: bigint) => inSpoke.find((r) => BigInt(r.reserveId) === id)
  const { call, pledge } = plan
  return [
    ...(pledge ? figure(byId(pledge.feeReserveId), pledge.fee) : []),
    ...(call.kind === "pledge" || call.kind === "withdrawCollateral" ? figure(byId(call.feeReserveId), call.fee) : []),
    ...(call.kind === "borrow" || call.kind === "repay" ? figure(byId(call.reserveId), call.fee) : []),
  ].filter((fee) => fee.symbol)
}

/** The tokens a part Remove returns, in pool-token order. */
function planReceives(plan: Awaited<ReturnType<typeof planCurrentBorrowAction>>): TokenFigure[] {
  return (plan.received ?? []).flatMap((units, i) => {
    const symbol = plan.market.tokenSymbols?.[i]
    const decimals = plan.market.tokenDecimals?.[i]
    return symbol && decimals !== undefined ? [{ symbol, amount: Number(units) / 10 ** decimals, usd: 0 }] : []
  })
}

/**
 * The wallet prompts of a planned action (`planBorrowWalletSteps`), its tokens named by their debt reserve. Best effort:
 * null when they cannot be read, and the review then lists none.
 */
async function previewWalletSteps(
  deps: BorrowPreviewDeps,
  refs: ChainBorrowRefs,
  owner: string,
  plan: Awaited<ReturnType<typeof planCurrentBorrowAction>>,
): Promise<WalletStep[] | null> {
  const chain = deps.chain(plan.chainId)
  if (!chain || !isAddress(owner)) return null
  const symbolOf = (token: Address) => symbolIn(refs, plan.chainId, token)
  try {
    return await planBorrowWalletSteps({
      chain,
      owner,
      chainId: plan.chainId,
      call: plan.call,
      pledge: plan.pledge,
      ...(deps.routers ? { routers: deps.routers } : {}),
      symbolOf,
      calls: (await deps.callMode?.(plan.chainId)) ?? null,
    })
  } catch {
    return null
  }
}

/**
 * The preview of an action at the latest block. Never throws: a failed read, a missing reference or an action the
 * account cannot take comes back not allowed, with the reason in `validationErrors`.
 */
export async function previewBorrowOnChain(
  deps: BorrowPreviewDeps,
  intent: TransactionIntent,
): Promise<TransactionPreview> {
  const refs = deps.refs(intent.walletId)
  if (!refs) return blocked(intent, "Your positions are still loading.")
  try {
    const plan = await planCurrentBorrowAction(deps, intent, refs)
    const { before, after } = plan
    const warnings = intent.actionType === "deposit" ? ["This action pledges the entire selected LP position."] : []
    const walletSteps = await previewWalletSteps(deps, refs, intent.walletId, plan)
    return {
      intent,
      allowed: true,
      warnings,
      validationErrors: [],
      riskLabel: riskLabel(after.healthFactorWad),
      before,
      after,
      ...(walletSteps ? { walletSteps } : {}),
      fees: planFees(refs, plan),
      receives: planReceives(plan),
    }
  } catch (error) {
    if (error instanceof CurrentActionError && error.before) {
      return { ...blocked(intent, error.message), before: error.before, after: error.before }
    }
    return blocked(intent, error instanceof CurrentActionError ? error.message : "Could not read this market. Try again.")
  }
}
