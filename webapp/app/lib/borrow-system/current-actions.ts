import { aaveAdapterAbi, avanaBorrowRouterAbi, riskModuleAbi, lpVaultAbi } from "@avana/protocol/abis"
import { encodeFunctionData, isAddress, maxUint256, parseAbi, zeroAddress, type Address, type Hex } from "viem"
import { quoteFee, quotePerToken } from "@/convex/lib/fees"
import { frontendFeeAmount, frontendFeeRules, type FeeAction, type FeeRules } from "@/app/lib/fees/front-end-fee"
import type { NftPermit } from "@/app/lib/routers/permits"
import { feeNeededMessage, walletBalance } from "@/app/lib/routers/fee-balance"
import type { PullLeg, RouterPull, RouterReads } from "@/app/lib/routers/pull"
import type { TransactionIntent, TransactionMetricsSnapshot } from "./contracts"
import type { BorrowExecutionDeps } from "./chain-execution"
import { formatTokenAmount } from "@/app/lib/format"
import { adapterFor, type ChainBorrowRefs, type ChainMarketRef } from "./chain-refs"
import { readAccountData, readDebt, readPledgedPositions } from "./current-account"
import type { ChainDebtReserveRef } from "./chain-positions"

const erc20 = parseAbi(["function balanceOf(address owner) view returns (uint256)"])
const wad = 1_000_000_000_000_000_000n
const usdScale = 100_000_000_000_000_000_000n
const ray = 1_000_000_000_000_000_000_000_000_000n
const unit = (decimals: number) => BigInt(`1${"0".repeat(decimals)}`)
/** The app fee's ceiling without a new ARFC (docs/governance/arfc-avana-lp-collateral.md). */
export const FEE_CEILING_BPS = 25n
const NO_GAS = { gasUnits: 0n, baseFeeWei: 0n, priorityFeeWei: 0n, l1FeeWei: 0n, nativeUsd8: 0n } as const

/**
 * One Borrow action as the `AvanaBorrowRouter` call that sends it (contracts/design/routers.md): its arguments, the fee
 * the wallet signs (services/convex/convex/lib/fees.ts) and the token legs its `Pull` takes. A pledge and a collateral
 * withdrawal pay on the LP value in a debt reserve of the market's Spoke (USDC first); a borrow from the amount drawn; a
 * repay in the debt token on the amount repaid; an LP fee claim in each claimed token, from what it collects.
 */
export type BorrowRouterCall =
  | { kind: "pledge"; positionKey: Hex; npm: Address; tokenId: bigint; lpVault: Address; feeReserveId: bigint; fee: bigint; feeToken: Address; feeCap?: bigint }
  | { kind: "borrow"; marketId: bigint; reserveId: bigint; amount: bigint; fee: bigint }
  | { kind: "repay"; marketId: bigint; reserveId: bigint; amount: bigint; fee: bigint; token: Address }
  | {
      kind: "withdrawCollateral"
      positionKey: Hex
      liquidity: bigint
      minAmounts: readonly [bigint, bigint]
      feeReserveId: bigint
      fee: bigint
      feeToken: Address
      /** The most the fee may be: 25 bps of the value moved, in the fee token. */
      feeCap?: bigint
    }
  | { kind: "collectFees"; marketId: bigint; positionKeys: readonly Hex[]; fees: readonly [bigint, bigint] }

/** The `Pull` legs of a call, in the order the router function takes them (the amount, then the fee). */
export function borrowRouterLegs(call: BorrowRouterCall): PullLeg[] {
  switch (call.kind) {
    case "pledge":
    case "withdrawCollateral":
      return [{ token: call.feeToken, amount: call.fee }]
    case "repay":
      return [
        { token: call.token, amount: call.amount },
        { token: call.token, amount: call.fee },
      ]
    default:
      return []
  }
}

/** The calldata of a call to the borrow router through `adapter`. */
export function encodeBorrowRouterCall(adapter: Address, call: BorrowRouterCall, pull: RouterPull, nft: NftPermit): Hex {
  switch (call.kind) {
    case "pledge":
      return encodeFunctionData({
        abi: avanaBorrowRouterAbi,
        functionName: "pledge",
        args: [adapter, call.positionKey, nft, call.feeReserveId, call.fee, pull],
      })
    case "borrow":
      return encodeFunctionData({
        abi: avanaBorrowRouterAbi,
        functionName: "borrow",
        args: [adapter, call.marketId, call.reserveId, call.amount, call.fee],
      })
    case "repay":
      return encodeFunctionData({
        abi: avanaBorrowRouterAbi,
        functionName: "repay",
        args: [adapter, call.marketId, call.reserveId, call.amount, call.fee, pull],
      })
    case "withdrawCollateral":
      return encodeFunctionData({
        abi: avanaBorrowRouterAbi,
        functionName: "withdrawCollateral",
        args: [adapter, call.positionKey, call.liquidity, call.minAmounts, call.feeReserveId, call.fee, pull],
      })
    case "collectFees":
      return encodeFunctionData({
        abi: avanaBorrowRouterAbi,
        functionName: "collectFees",
        args: [adapter, call.marketId, call.positionKeys, call.fees],
      })
  }
}

export class CurrentActionError extends Error {
  constructor(
    message: string,
    readonly before?: TransactionMetricsSnapshot,
  ) {
    super(message)
  }
}

type Inputs = Pick<BorrowExecutionDeps, "state" | "lps" | "rules"> & {
  chain(chainId: number): Pick<NonNullable<ReturnType<BorrowExecutionDeps["chain"]>>, "readContract"> | null
}

function unitsFor(usd6: bigint, reserve: ChainDebtReserveRef) {
  const price = BigInt(reserve.priceUsd8 ?? "0")
  if (price <= 0n) throw new CurrentActionError("A current price is required for this asset.")
  return (usd6 * unit(reserve.decimals) * 100n) / price
}

function valueOf(units: bigint, reserve: ChainDebtReserveRef) {
  return (units * BigInt(reserve.priceUsd8 ?? "0")) / (100n * unit(reserve.decimals))
}

/**
 * The LP-value fee of a pledge, a collateral withdrawal or added liquidity (the value moved, USD): paid in a priced debt
 * reserve of the market's Spoke, USDC first, as `IAvanaBorrowRouter` caps it on the oracle value. Added liquidity is
 * charged as the pledge of what it adds. Zero (in the Spoke's first reserve) when no reserve is priced or the value is
 * zero.
 */
export function lpValueFee(rules: FeeRules, action: "pledge" | "withdrawCollateral", valueUsd6: bigint, reserves: readonly ChainDebtReserveRef[]) {
  const reserve = feeReserves(reserves)[0] ?? reserves[0]
  if (!reserve) throw new CurrentActionError("Choose a debt asset for this market.")
  return lpValueFeeIn(rules, action, valueUsd6, reserve)
}

/** The debt reserves an LP-value fee can be paid in, USDC first. */
const feeReserves = (reserves: readonly ChainDebtReserveRef[]) =>
  reserves
    .filter((r) => r.priceUsd8)
    .sort((a, b) => Number(b.assetSlug.endsWith("usdc")) - Number(a.assetSlug.endsWith("usdc")))

/**
 * `lpValueFee` in a reserve the wallet can pay: USDC, else another debt asset of the market's Spoke (GHO). When it
 * holds none of them, the reason names the fee and its token instead of a failed transaction.
 */
async function payableLpValueFee(
  chain: RouterReads,
  wallet: Address,
  rules: FeeRules,
  action: "pledge" | "withdrawCollateral",
  valueUsd6: bigint,
  reserves: readonly ChainDebtReserveRef[],
) {
  const first = lpValueFee(rules, action, valueUsd6, reserves)
  if (first.fee === 0n) return first
  const options = feeReserves(reserves)
  const balances = await Promise.all(options.map((r) => walletBalance(chain, wallet, r.asset as Address)))
  for (const [i, reserve] of options.entries()) {
    const quoted = lpValueFeeIn(rules, action, valueUsd6, reserve)
    // An unread balance leaves the answer to the simulation.
    if (balances[i] === null || balances[i]! >= quoted.fee) return quoted
  }
  const reserve = options[0]!
  throw new CurrentActionError(feeNeededMessage(first.fee, reserve.decimals, (reserve.assetSlug.split("-").at(-1) ?? "").toUpperCase()))
}

function lpValueFeeIn(rules: FeeRules, action: "pledge" | "withdrawCollateral", valueUsd6: bigint, reserve: ChainDebtReserveRef) {
  const fee =
    reserve.priceUsd8 && valueUsd6 > 0n
      ? quoteFee(rules, {
          action,
          basis: { kind: "lpValue", valueUsd8: valueUsd6 * 100n, decimals: reserve.decimals, priceUsd8: BigInt(reserve.priceUsd8) },
          gas: NO_GAS,
        }).feeAmount
      : 0n
  // The ceiling the router enforces on chain (25 bps of the value moved), checked here too: a fee paid as a plain
  // transfer in the same batch never reaches the router's check.
  const feeCap = reserve.priceUsd8 && valueUsd6 > 0n
    ? (valueUsd6 * 100n * FEE_CEILING_BPS * unit(reserve.decimals)) / (10_000n * BigInt(reserve.priceUsd8))
    : 0n
  return { fee, feeReserveId: BigInt(reserve.reserveId), feeToken: reserve.asset as Address, feeCap }
}

/** One Borrow action, planned: its router call and the account before and after it. */
export type CurrentBorrowPlan = {
  market: ChainMarketRef
  chainId: number
  spoke: string
  adapter: Address
  call: BorrowRouterCall
  feeAction: FeeAction
  before: TransactionMetricsSnapshot
  after: TransactionMetricsSnapshot
  received: readonly [bigint, bigint] | null
  /** The pledge the same batch sends ahead of a borrow (Home Borrow with a wallet LP). */
  pledge: Extract<BorrowRouterCall, { kind: "pledge" }> | null
}

export async function planCurrentBorrowAction(deps: Inputs, intent: TransactionIntent, refs: ChainBorrowRefs): Promise<CurrentBorrowPlan> {
  if (!isAddress(intent.walletId)) throw new CurrentActionError("Connect a wallet to continue.")
  const wallet = intent.walletId
  const rules = deps.rules ?? frontendFeeRules()
  const state = deps.state()
  const positions = state.accounts[intent.walletId]
  const collateral = positions?.collateralPositions.find((p) => p.id === intent.positionId)
  const debt = positions?.debtPositions.find((p) => p.id === intent.debtPositionId)
  const rewards = intent.payload?.type === "claim" ? intent.payload.rewardPositionIds : []
  const reward = positions?.rewardPositions.find((p) => rewards.includes(p.id))
  const marketSlug = intent.marketId ?? collateral?.marketId ?? debt?.marketId ?? reward?.marketId
  const market = refs.markets?.find((m) => m.poolSlug === marketSlug)
  if (!market) throw new CurrentActionError("Choose a market.")
  const adapter = adapterFor(refs, market)
  const chain = deps.chain(market.chainId)
  if (!adapter || !chain) throw new CurrentActionError("The market's deployment is unavailable.")
  const to = adapter.aaveAdapter as Address
  const lpVault = adapter.lpVault as Address
  let account = refs.accounts.find(
    (a) => a.chainId === market.chainId && a.integrationId === market.integrationId && a.marketId === market.marketId,
  )
  const local = state.markets[market.poolSlug]
  if (!local) throw new CurrentActionError("The market is still loading.")
  const marketId = BigInt(market.marketId)
  if (!account && intent.actionType !== "deposit") {
    const proxy = (await chain.readContract({
      address: to,
      abi: aaveAdapterAbi,
      functionName: "accountOf",
      args: [wallet, marketId],
    })) as Address
    if (proxy !== zeroAddress) account = { ...market, proxy }
  }
  const data = account ? await readAccountData(chain, account) : null
  const collateralBefore = (data?.totalCollateralValue ?? 0n) / usdScale
  const debtBefore = (data?.totalDebtValueRay ?? 0n) / (usdScale * ray)
  // The Spoke's own collateral factor for this account (the dynamic configs its positions hold), which Aave V4 uses
  // for both the borrow limit and liquidation; the market's configured factors before the account has collateral.
  const spokeFactor = data && data.avgCollateralFactor > 0n ? data.avgCollateralFactor : null
  const cf = spokeFactor ?? local.riskConfig.collateralFactorWad
  const threshold = spokeFactor ?? local.riskConfig.liquidationThresholdWad
  const metrics = (collateralUsd6: bigint, totalBorrowedUsd6: bigint) => {
    const capacity = (collateralUsd6 * cf) / wad
    return {
      collateralValueUsd6: collateralUsd6,
      totalBorrowedUsd6,
      borrowCapacityUsd6: capacity,
      availableBorrowCapacityUsd6: capacity > totalBorrowedUsd6 ? capacity - totalBorrowedUsd6 : 0n,
      currentLtvWad: collateralUsd6 > 0n ? (totalBorrowedUsd6 * wad) / collateralUsd6 : 0n,
      healthFactorWad: totalBorrowedUsd6 > 0n ? (collateralUsd6 * threshold) / totalBorrowedUsd6 : null,
      liquidationValueUsd6: (collateralUsd6 * threshold) / wad,
    }
  }
  const before = {
    ...metrics(collateralBefore, debtBefore),
    healthFactorWad: !data || data.healthFactor === maxUint256 ? null : data.healthFactor,
  }
  let after = before
  let feeAction: FeeAction
  let call: BorrowRouterCall
  /** The pledge the same batch sends ahead of a borrow (Home Borrow with a wallet LP); null otherwise. */
  let pledged: CurrentBorrowPlan | null = null
  /** What a removed LP pays out, in pool-token order. */
  let received: readonly [bigint, bigint] | null = null
  const reserves = refs.debtReserves.filter(
    (r) => r.chainId === market.chainId && r.spoke.toLowerCase() === market.spoke.toLowerCase(),
  )

  switch (intent.actionType) {
    case "deposit": {
      const candidates =
        deps
          .lps?.(wallet)
          .filter(
            (p) =>
              p.chainId === market.chainId &&
              p.integrationId === market.integrationId &&
              p.marketId === market.marketId,
          ) ?? []
      const lp = intent.positionKey
        ? candidates.find((p) => p.positionKey.toLowerCase() === intent.positionKey?.toLowerCase())
        : candidates
            .filter((p) => p.valueUsd6 >= intent.amountUsd6)
            .sort((a, b) => (a.valueUsd6 < b.valueUsd6 ? -1 : 1))[0]
      if (!lp || intent.amountUsd6 <= 0n) throw new CurrentActionError("Select an eligible LP position.")
      const [pool, lower, upper] = (await chain.readContract({
        address: lpVault,
        abi: lpVaultAbi,
        functionName: "positionInfo",
        args: [lp.positionKey],
      })) as readonly [Hex, number, number, bigint]
      const route = (await chain.readContract({
        address: adapter.riskModule as Address,
        abi: riskModuleAbi,
        functionName: "routeOf",
        args: [pool, lower, upper],
      })) as bigint
      if (route !== marketId) throw new CurrentActionError("This LP position belongs to a different range market.")
      const credit = (await chain.readContract({
        address: lpVault,
        abi: lpVaultAbi,
        functionName: "previewCredit",
        args: [marketId, lp.positionKey],
      })) as bigint
      const price = local.snapshot.lpTokenPriceUsd6
      if (credit <= 0n || price <= 0n || market.vaultDecimals === undefined)
        throw new CurrentActionError("Collateral credit is unavailable.")
      const creditUsd = (credit * price) / unit(market.vaultDecimals)
      after = metrics(collateralBefore + creditUsd, debtBefore)
      feeAction = "pledge"
      call = {
        kind: "pledge",
        positionKey: lp.positionKey,
        npm: lp.npm as Address,
        tokenId: lp.tokenId,
        lpVault,
        ...(await payableLpValueFee(chain, wallet, rules, "pledge", creditUsd, reserves)),
      }
      break
    }
    case "borrow":
    case "repay": {
      // Home Borrow with an LP still in the wallet: the same batch pledges it first, so the borrow is planned on the
      // collateral after that pledge (the Pledge's own plan, reused).
      if (intent.actionType === "borrow" && intent.pledgePositionKey) {
        const { pledgePositionKey, ...rest } = intent
        pledged = await planCurrentBorrowAction(deps, { ...rest, actionType: "deposit", positionKey: pledgePositionKey, amountUsd6: 1n }, refs)
      }
      if (!account && !pledged) throw new CurrentActionError("Pledge collateral in this market first.")
      const reserve = reserves.find((r) => r.assetSlug === (debt?.assetId ?? intent.assetId))
      if (!reserve) throw new CurrentActionError("Choose a debt asset for this market.")
      const reserveId = BigInt(reserve.reserveId)
      const amount = unitsFor(intent.amountUsd6, reserve)
      if (intent.amountUsd6 <= 0n) throw new CurrentActionError("Enter an amount.")
      const token = reserve.asset as Address
      const feeOn = (action: "borrow" | "repay", units: bigint) =>
        frontendFeeAmount(action, units, reserve.decimals, rules, BigInt(reserve.priceUsd8 ?? "0"))
      if (intent.actionType === "borrow") {
        if (amount <= 0n) throw new CurrentActionError("Enter a larger amount.")
        const collateralUsd6 = pledged ? pledged.after.collateralValueUsd6 : collateralBefore
        const room = pledged ? metrics(collateralUsd6, debtBefore) : before
        const liquidity = state.assets[reserve.assetSlug]?.snapshot.availableLiquidityUsd6
        if (liquidity !== undefined && liquidity < room.availableBorrowCapacityUsd6)
          room.availableBorrowCapacityUsd6 = liquidity
        if (intent.amountUsd6 > room.availableBorrowCapacityUsd6)
          throw new CurrentActionError("Exceeds available borrowing power.", room)
        after = metrics(collateralUsd6, debtBefore + valueOf(amount, reserve))
        feeAction = "borrow"
        call = { kind: "borrow", marketId, reserveId, amount, fee: feeOn("borrow", amount) }
      } else {
        if (!account) throw new CurrentActionError("Pledge collateral in this market first.")
        const owed = await readDebt(chain, account, reserve.reserveId)
        // An amount within 5 bps of the debt is a full repay (#25): the "Outstanding debt" figure was read a moment ago
        // and interest has grown since, so repaying it exactly left dust (health 59.2M, "Repay debt first" on Remove).
        // A full repay pulls the debt plus a buffer and the router returns what the debt does not take.
        const nearFull = amount * 10_000n >= owed * 9_995n
        const requested = amount < owed && !nearFull && intent.amountUsd6 < (debt?.debtSharesUsd6 ?? debtBefore) ? amount : owed
        if (requested <= 0n) throw new CurrentActionError("No repayable debt for this amount.")
        const full = requested === owed
        const approval = full ? owed + owed / 200n + 1n : requested
        const balance = (await chain.readContract({
          address: token,
          abi: erc20,
          functionName: "balanceOf",
          args: [wallet],
        })) as bigint
        const fee = feeOn("repay", requested)
        if (balance < requested + fee) throw new CurrentActionError("The amount exceeds your wallet balance.", before)
        const repaidUsd6 = valueOf(requested, reserve)
        after = metrics(collateralBefore, debtBefore > repaidUsd6 ? debtBefore - repaidUsd6 : 0n)
        feeAction = "repay"
        // What the debt does not take goes back to the wallet; the fee is pulled on top.
        const repayLimit = approval < balance - fee ? approval : balance - fee
        call = { kind: "repay", marketId, reserveId, amount: repayLimit, fee, token }
      }
      break
    }
    case "withdraw": {
      if (!account || !collateral?.positionKey) throw new CurrentActionError("Select the LP position to withdraw.")
      const records = await readPledgedPositions(chain, lpVault, account)
      const position = records.find((r) => r.key.toLowerCase() === collateral.positionKey?.toLowerCase())
      if (!position) throw new CurrentActionError("This position is no longer pledged.")
      const bps = intent.payload?.type === "removeCollateral" ? (intent.payload.percentBps ?? 10_000) : 10_000
      if (!Number.isInteger(bps) || bps <= 0 || bps > 10_000) {
        throw new CurrentActionError("Enter a valid withdrawal percentage.")
      }
      const liquidity = bps === 10_000 ? 0n : (position.record.liquidity * BigInt(bps)) / 10_000n
      if (bps < 10_000 && liquidity === 0n) throw new CurrentActionError("Enter a larger withdrawal percentage.")
      let creditRemoved = position.record.credit
      let amount0Min = 0n
      let amount1Min = 0n
      if (liquidity === 0n) {
        // The whole position: what it pays out is read for the receipt only (the call itself takes no minimums).
        received = await chain
          .readContract({
            address: lpVault,
            abi: lpVaultAbi,
            functionName: "removeLiquidity",
            account: to,
            args: [position.key, position.record.liquidity, 0n, 0n, wallet],
          })
          .then((out) => [(out as readonly bigint[])[1] ?? 0n, (out as readonly bigint[])[2] ?? 0n] as const)
          .catch(() => null)
      }
      if (liquidity > 0n) {
        const [removed, amount0, amount1] = (await chain.readContract({
          address: lpVault,
          abi: lpVaultAbi,
          functionName: "removeLiquidity",
          account: to,
          args: [position.key, liquidity, 0n, 0n, wallet],
        })) as readonly [bigint, bigint, bigint]
        if (amount0 === 0n && amount1 === 0n) throw new CurrentActionError("This withdrawal is too small.")
        creditRemoved = removed
        received = [amount0, amount1]
        amount0Min = (amount0 * 99n) / 100n
        amount1Min = (amount1 * 99n) / 100n
      }
      const credit = records.reduce((sum, r) => sum + r.record.credit, 0n)
      const remaining = credit > 0n ? collateralBefore - (collateralBefore * creditRemoved) / credit : 0n
      after = metrics(remaining, debtBefore)
      if (after.healthFactorWad !== null && after.healthFactorWad < wad) {
        throw new CurrentActionError("Repay the debt before withdrawing this position.", before)
      }
      feeAction = "withdrawCollateral"
      const removedUsd = collateralBefore > remaining ? collateralBefore - remaining : 0n
      if (liquidity > 0n) {
        await chain.readContract({
          address: to,
          abi: aaveAdapterAbi,
          functionName: "withdraw",
          account: wallet,
          args: [position.key, liquidity, amount0Min, amount1Min, wallet],
        })
      }
      call = {
        kind: "withdrawCollateral",
        positionKey: position.key,
        liquidity,
        minAmounts: [amount0Min, amount1Min],
        ...(await payableLpValueFee(chain, wallet, rules, "withdrawCollateral", removedUsd, reserves)),
      }
      break
    }
    case "claim": {
      if (!account || !reward?.positionKey || rewards.length !== 1)
        throw new CurrentActionError("Select one LP position to collect fees.")
      feeAction = "claimFees"
      // What the collection pays now, simulated from the wallet: the fee is taken from each token in that token.
      const [amounts0, amounts1] = (await chain.readContract({
        address: to,
        abi: aaveAdapterAbi,
        functionName: "collectFees",
        account: wallet,
        args: [marketId, [reward.positionKey]],
      })) as readonly [readonly bigint[], readonly bigint[]]
      call = {
        kind: "collectFees",
        marketId,
        positionKeys: [reward.positionKey],
        fees: claimFees(rules, refs, market, [sum(amounts0), sum(amounts1)]),
      }
      break
    }
    default:
      throw new CurrentActionError("This action is not available here.")
  }
  return {
    market,
    chainId: market.chainId,
    spoke: market.spoke,
    adapter: to,
    call,
    feeAction,
    before,
    after,
    received,
    pledge: pledged?.call.kind === "pledge" ? pledged.call : null,
  }
}

/** A removed LP's payout as the receipt reads it: "250.03 USDC + 249.94 USDT"; null when a token is unnamed. */
export function receivedLabel(
  market: Pick<ChainMarketRef, "tokenSymbols" | "tokenDecimals">,
  received: readonly [bigint, bigint] | null,
): string | null {
  if (!received) return null
  const parts = received.map((amount, i) => {
    const symbol = market.tokenSymbols?.[i]
    const decimals = market.tokenDecimals?.[i]
    return symbol && decimals !== undefined ? `${formatTokenAmount(Number(amount) / 10 ** decimals)} ${symbol}` : null
  })
  return parts.every(Boolean) ? parts.join(" + ") : null
}

const sum = (values: readonly bigint[]) => values.reduce((total, value) => total + value, 0n)

/**
 * The fee of an LP fee claim, one per pool token, in that token (`quotePerToken`, `AvanaBorrowRouter.collectFees`'
 * `fees[2]`): the default 10 bps of 120 USDC and 0.05 WETH collected is 0.12 USDC and 0.00005 WETH. Each token's USD cap
 * uses its served price when there is one.
 */
export function claimFees(
  rules: FeeRules,
  refs: Pick<ChainBorrowRefs, "tokenPrices">,
  market: { chainId: number; tokens?: readonly string[]; tokenDecimals?: readonly number[] },
  collected: readonly [bigint, bigint],
): readonly [bigint, bigint] {
  const priceOf = (token: string | undefined) =>
    BigInt(
      refs.tokenPrices?.find((p) => p.chainId === market.chainId && p.token.toLowerCase() === token?.toLowerCase())?.priceUsd8 ??
        "0",
    )
  const [fee0, fee1] = quotePerToken(
    rules,
    "claimFees",
    collected.map((amount, i) => ({
      kind: "amount" as const,
      amount,
      decimals: market.tokenDecimals?.[i] ?? 18,
      priceUsd8: priceOf(market.tokens?.[i]),
    })),
    NO_GAS,
  )
  return [fee0?.feeAmount ?? 0n, fee1?.feeAmount ?? 0n]
}
