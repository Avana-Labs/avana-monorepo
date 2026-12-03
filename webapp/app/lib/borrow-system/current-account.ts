import { aaveV4SpokeAbi, lpVaultAbi } from "@avana/protocol/abis"
import type { Address, Hex } from "viem"
import type { BorrowChain } from "./chain-execution"
import type { ChainBorrowAccountRef } from "./chain-positions"

type Reader = Pick<BorrowChain, "readContract">

export type AccountData = {
  totalCollateralValue: bigint
  totalDebtValueRay: bigint
  healthFactor: bigint
  avgCollateralFactor: bigint
}

export function readAccountData(chain: Reader, account: ChainBorrowAccountRef) {
  return chain.readContract({
    address: account.spoke as Address,
    abi: aaveV4SpokeAbi,
    functionName: "getUserAccountData",
    args: [account.proxy],
  }) as Promise<AccountData>
}

export function readDebt(chain: Reader, account: ChainBorrowAccountRef, reserveId: string) {
  return chain.readContract({
    address: account.spoke as Address,
    abi: aaveV4SpokeAbi,
    functionName: "getUserTotalDebt",
    args: [BigInt(reserveId), account.proxy],
  }) as Promise<bigint>
}

export function readDrawnShares(chain: Reader, account: ChainBorrowAccountRef, reserveId: string) {
  return (chain.readContract({
    address: account.spoke as Address, abi: aaveV4SpokeAbi, functionName: "getUserPosition",
    args: [BigInt(reserveId), account.proxy],
  }) as Promise<{ drawnShares: bigint }>).then((position) => position.drawnShares)
}

export type PositionRecord = {
  account: Address
  marketId: bigint
  liquidity: bigint
  credit: bigint
}

export async function readPledgedPositions(chain: Reader, vault: Address, account: ChainBorrowAccountRef) {
  const keys = await chain.readContract({
    address: vault, abi: lpVaultAbi, functionName: "positionsOf", args: [account.proxy],
  }) as readonly Hex[]
  const records = await Promise.all(keys.map(async (key) => ({
    key,
    record: await chain.readContract({ address: vault, abi: lpVaultAbi, functionName: "getPosition", args: [key] }) as PositionRecord,
  })))
  return records.filter(({ record }) =>
    record.account.toLowerCase() === account.proxy.toLowerCase() && record.marketId.toString() === account.marketId,
  )
}
