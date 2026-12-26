import { describe, expect, it } from "vitest"
import { encodeAbiParameters, encodeEventTopics, parseAbi, type Address, type Hex, type Log } from "viem"

import { executedTokenAmount } from "@/app/lib/routers/token-transfers"

const TRANSFER = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"])
const FEE_PAID = parseAbi([
  "event FeePaid(address indexed wallet, bytes4 indexed action, address indexed token, uint256 amount, address recipient)",
])

const wallet = "0x1111111111111111111111111111111111111111" as Address
const router = "0x2222222222222222222222222222222222222222" as Address
const treasury = "0x3333333333333333333333333333333333333333" as Address
const usdc = "0x4444444444444444444444444444444444444444" as Address

function log(address: Address, topics: Hex[], data: Hex): Log {
  return { address, topics, data, blockHash: null, blockNumber: null, logIndex: null, transactionHash: null, transactionIndex: null, removed: false } as unknown as Log
}

const transfer = (from: Address, to: Address, value: bigint) =>
  log(usdc, encodeEventTopics({ abi: TRANSFER, eventName: "Transfer", args: { from, to } }) as Hex[], encodeAbiParameters([{ type: "uint256" }], [value]))

const feePaid = (amount: bigint) =>
  log(
    router,
    encodeEventTopics({ abi: FEE_PAID, eventName: "FeePaid", args: { wallet, action: "0x12345678", token: usdc } }) as Hex[],
    encodeAbiParameters([{ type: "uint256" }, { type: "address" }], [amount, treasury]),
  )

describe("executedTokenAmount", () => {
  it("leaves out the buffer a full repay gets back", () => {
    // Debt 1000, pulled 1000 + 1000/200 + 1 with a fee of 1 on top; the router returns what the debt did not take.
    const logs = [transfer(wallet, router, 1_006n), transfer(router, treasury, 1n), transfer(router, wallet, 5n)]
    expect(executedTokenAmount({ logs, wallet, token: usdc, direction: "out", fee: 1n })).toBe(1_000n)
  })

  it("uses the fee the router logged over the planned one", () => {
    const logs = [transfer(wallet, router, 1_002n), transfer(router, treasury, 2n), feePaid(2n)]
    expect(executedTokenAmount({ logs, wallet, token: usdc, direction: "out", fee: 5n })).toBe(1_000n)
  })

  it("adds the fee kept from what reached the wallet", () => {
    const logs = [transfer(router, treasury, 3n), transfer(router, wallet, 997n), feePaid(3n)]
    expect(executedTokenAmount({ logs, wallet, token: usdc, direction: "in", fee: 3n })).toBe(1_000n)
  })

  it("is null when nothing moved", () => {
    expect(executedTokenAmount({ logs: [], wallet, token: usdc, direction: "out", fee: 1n })).toBeNull()
  })
})
