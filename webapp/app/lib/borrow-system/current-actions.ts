import { aaveAdapterAbi, riskModuleAbi, lpVaultAbi } from "@avana/protocol/abis"
import { encodeBorrow, encodeCollectFees, encodePledge, encodeRepay, encodeWithdraw } from "@avana/protocol/calldata"
import { encodeFunctionData, isAddress, maxUint256, parseAbi, zeroAddress, type Address, type Hex } from "viem"
import type { FeeAction } from "@/app/lib/fees/front-end-fee"
import type { Call } from "@/app/lib/fees/fee-batch"
import type { TransactionIntent, TransactionMetricsSnapshot } from "./contracts"
import type { BorrowExecutionDeps } from "./chain-execution"
import { adapterFor, type ChainBorrowRefs } from "./chain-refs"
import { readAccountData, readDebt, readPledgedPositions } from "./current-account"
import type { ChainDebtReserveRef } from "./chain-positions"

const erc20 = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
])
const nft = parseAbi(["function approve(address spender, uint256 tokenId)"])
const wad = 1_000_000_000_000_000_000n
const usdScale = 100_000_000_000_000_000_000n
const ray = 1_000_000_000_000_000_000_000_000_000n
const unit = (decimals: number) => BigInt(`1${"0".repeat(decimals)}`)

export class CurrentActionError extends Error {
  constructor(
    message: string,
    readonly before?: TransactionMetricsSnapshot,
  ) {
    super(message)
  }
}

type Inputs = Pick<BorrowExecutionDeps, "state" | "lps"> & {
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

export async function planCurrentBorrowAction(deps: Inputs, intent: TransactionIntent, refs: ChainBorrowRefs) {
  if (!isAddress(intent.walletId)) throw new CurrentActionError("Connect a wallet to continue.")
  const wallet = intent.walletId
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
  const cf = local.riskConfig.collateralFactorWad
  const threshold = local.riskConfig.liquidationThresholdWad
  const metrics = (collateralUsd6: bigint, totalBorrowedUsd6: bigint) => {
    const capacity = (collateralUsd6 * cf) / wad
    return {
      collateralValueUsd6: collateralUsd6,
      totalBorrowedUsd6,
      borrowCapacityUsd6: capacity,
      availableBorrowCapacityUsd6: capacity > totalBorrowedUsd6 ? capacity - totalBorrowedUsd6 : 0n,
      currentLtvWad: collateralUsd6 > 0n ? (totalBorrowedUsd6 * wad) / collateralUsd6 : 0n,
      healthFactorWad: totalBorrowedUsd6 > 0n ? (collateralUsd6 * threshold) / totalBorrowedUsd6 : null,
    }
  }
  const before = {
    ...metrics(collateralBefore, debtBefore),
    healthFactorWad: !data || data.healthFactor === maxUint256 ? null : data.healthFactor,
  }
  let after = before
  let feeAction: FeeAction | null
  let feeToken = zeroAddress as Address
  let feeUnits = 0n
  let feeReserve: ChainDebtReserveRef | undefined
  /** USD-value basis (6 decimals) of an LP fee claim, paid in the debt stablecoin. */
  let feeValueUsd6 = 0n
  let calls: Call[]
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
      calls = [
        {
          to: lp.npm as Address,
          data: encodeFunctionData({ abi: nft, functionName: "approve", args: [lpVault, lp.tokenId] }),
        },
        { to, data: encodePledge({ positionKey: lp.positionKey }) },
      ]
      break
    }
    case "borrow":
    case "repay": {
      if (!account) throw new CurrentActionError("Pledge collateral in this market first.")
      const reserve = reserves.find((r) => r.assetSlug === (debt?.assetId ?? intent.assetId))
      if (!reserve) throw new CurrentActionError("Choose a debt asset for this market.")
      const reserveId = BigInt(reserve.reserveId)
      const amount = unitsFor(intent.amountUsd6, reserve)
      if (intent.amountUsd6 <= 0n) throw new CurrentActionError("Enter an amount.")
      feeReserve = reserve
      feeToken = reserve.asset as Address
      if (intent.actionType === "borrow") {
        if (amount <= 0n) throw new CurrentActionError("Enter a larger amount.")
        const liquidity = state.assets[reserve.assetSlug]?.snapshot.availableLiquidityUsd6
        if (liquidity !== undefined && liquidity < before.availableBorrowCapacityUsd6)
          before.availableBorrowCapacityUsd6 = liquidity
        if (intent.amountUsd6 > before.availableBorrowCapacityUsd6)
          throw new CurrentActionError("Exceeds available borrowing power.", before)
        after = metrics(collateralBefore, debtBefore + valueOf(amount, reserve))
        feeAction = "borrow"
        feeUnits = amount
        calls = [{ to, data: encodeBorrow({ marketId, reserveId, amount, recipient: wallet }) }]
      } else {
        const owed = await readDebt(chain, account, reserve.reserveId)
        const requested = amount < owed && intent.amountUsd6 < (debt?.debtSharesUsd6 ?? debtBefore) ? amount : owed
        if (requested <= 0n) throw new CurrentActionError("No repayable debt for this amount.")
        const full = requested === owed
        const approval = full ? owed + owed / 200n + 1n : requested
        const balance = (await chain.readContract({
          address: feeToken,
          abi: erc20,
          functionName: "balanceOf",
          args: [wallet],
        })) as bigint
        if (balance < requested) throw new CurrentActionError("The amount exceeds your wallet balance.", before)
        const repaidUsd6 = valueOf(requested, reserve)
        after = metrics(collateralBefore, debtBefore > repaidUsd6 ? debtBefore - repaidUsd6 : 0n)
        feeAction = "repay"
        feeUnits = requested
        const repayLimit = approval < balance ? approval : balance
        calls = [
          { to: feeToken, data: encodeFunctionData({ abi: erc20, functionName: "approve", args: [to, repayLimit] }) },
          { to, data: encodeRepay({ marketId, reserveId, amount: repayLimit, wallet }) },
        ]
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
      if (liquidity > 0n) {
        await chain.readContract({
          address: to,
          abi: aaveAdapterAbi,
          functionName: "withdraw",
          account: wallet,
          args: [position.key, liquidity, amount0Min, amount1Min, wallet],
        })
      }
      calls = [
        {
          to,
          data: encodeWithdraw({ positionKey: position.key, liquidity, amount0Min, amount1Min, recipient: wallet }),
        },
      ]
      break
    }
    case "claim": {
      if (!account || !reward?.positionKey || rewards.length !== 1)
        throw new CurrentActionError("Select one LP position to collect fees.")
      feeAction = "claimFees"
      feeValueUsd6 = reward.claimableUsd6
      calls = [{ to, data: encodeCollectFees({ marketId, positionKeys: [reward.positionKey] }) }]
      break
    }
    default:
      throw new CurrentActionError("This action is not available here.")
  }
  return {
    market,
    chainId: market.chainId,
    spoke: market.spoke,
    calls,
    feeAction,
    feeToken,
    feeUnits,
    feeReserve,
    feeValueUsd6,
    before,
    after,
  }
}
