import { decodeFunctionData, parseAbi, type Address, type Hex } from "viem"
import { describe, expect, it } from "vitest"
import { plainFeeTransfer } from "@/app/lib/borrow-system/chain-execution"
import type { BorrowRouterCall } from "@/app/lib/borrow-system/current-actions"

const USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" as Address
const RECIPIENT = "0x00000000000000000000000000000000000000fe"
const pledge = (fee: bigint, feeCap?: bigint): BorrowRouterCall => ({
  kind: "pledge",
  positionKey: `0x${"11".repeat(32)}` as Hex,
  npm: USDC,
  tokenId: 1n,
  lpVault: USDC,
  feeReserveId: 0n,
  fee,
  feeToken: USDC,
  ...(feeCap !== undefined ? { feeCap } : {}),
})

describe("plainFeeTransfer", () => {
  it("pays a pledge's fee as a plain transfer and leaves no fee in the router call", () => {
    const out = plainFeeTransfer(pledge(1_000n, 2_500n), RECIPIENT)!
    expect(out.call.fee).toBe(0n)
    expect(out.transfer.to).toBe(USDC)
    const decoded = decodeFunctionData({ abi: parseAbi(["function transfer(address,uint256)"]), data: out.transfer.data })
    expect(decoded.args).toEqual([RECIPIENT, 1_000n])
  })

  it("refuses a fee above its cap", () => {
    expect(() => plainFeeTransfer(pledge(2_501n, 2_500n), RECIPIENT)).toThrow("above its cap")
  })

  it("keeps the router path with no fee, no recipient or another action", () => {
    expect(plainFeeTransfer(pledge(0n, 2_500n), RECIPIENT)).toBeNull()
    expect(plainFeeTransfer(pledge(1n, 2_500n), undefined)).toBeNull()
    expect(plainFeeTransfer({ kind: "borrow", marketId: 1n, reserveId: 0n, amount: 1n, fee: 1n }, RECIPIENT)).toBeNull()
  })
})
