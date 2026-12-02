import { describe, expect, it, vi } from "vitest"
import { decodeFunctionData, parseAbi, type Address, type Hex } from "viem"
import { readRouterAllowances, revokeRouterAllowance } from "@/app/lib/routers/router-allowances"

const OWNER = "0x00000000000000000000000000000000000000a1" as Address
const BORROW = "0x00000000000000000000000000000000000000b1" as Address
const ACTION = "0x00000000000000000000000000000000000000b2" as Address
const USDC = "0x00000000000000000000000000000000000000c1" as Address
const WETH = "0x00000000000000000000000000000000000000c2" as Address
const BROKEN = "0x00000000000000000000000000000000000000c3" as Address
const routers = { chainId: 1, borrowRouter: BORROW, actionRouter: ACTION }

type ReadArgs = { address: Address; functionName: string; args?: readonly unknown[] }

function chain(allowances: Record<string, bigint>, symbols: Record<string, string>) {
  return vi.fn(async ({ address, functionName, args }: ReadArgs) => {
    if (address === BROKEN) throw new Error("not an ERC-20")
    if (functionName === "symbol") return symbols[address] ?? "?"
    return allowances[`${address}:${(args?.[1] as string) ?? ""}`] ?? 0n
  })
}

describe("readRouterAllowances", () => {
  it("lists only non-zero allowances, per router, with each token's symbol, and reads a repeated token once", async () => {
    const read = chain({ [`${USDC}:${BORROW}`]: 5n, [`${WETH}:${ACTION}`]: 7n }, { [USDC]: "USDC", [WETH]: "WETH" })
    const rows = await readRouterAllowances({ read: read as never, owner: OWNER, routers, tokens: [USDC, WETH, USDC.toUpperCase().replace("0X", "0x") as Address, BROKEN] })
    expect(rows).toEqual([
      { chainId: 1, token: USDC, symbol: "USDC", router: "borrow", spender: BORROW, allowance: 5n },
      { chainId: 1, token: WETH, symbol: "WETH", router: "action", spender: ACTION, allowance: 7n },
    ])
    // Three distinct tokens × two routers, then one symbol per token found.
    expect(read.mock.calls.filter(([a]) => a.functionName === "allowance")).toHaveLength(6)
    expect(read.mock.calls.filter(([a]) => a.functionName === "symbol")).toHaveLength(2)
  })
})

describe("revokeRouterAllowance", () => {
  it("sends approve(router, 0) to the token and waits for it", async () => {
    const sent: { to: Address; data: Hex }[] = []
    const wallet = { account: OWNER, chainId: 1, signTypedData: vi.fn(), sendTransaction: vi.fn(async (call: { to: Address; data: Hex }) => (sent.push(call), "0x01" as Hex)) }
    const waitForReceipt = vi.fn(async () => ({ status: "success" as const, logs: [] }))
    await expect(revokeRouterAllowance({ chain: { waitForReceipt }, wallet, token: USDC, spender: BORROW })).resolves.toBe("0x01")
    expect(sent[0]!.to).toBe(USDC)
    const decoded = decodeFunctionData({ abi: parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]), data: sent[0]!.data })
    expect([String(decoded.args[0]).toLowerCase(), decoded.args[1]]).toEqual([BORROW, 0n])
    expect(waitForReceipt).toHaveBeenCalledWith("0x01")
  })

  it("throws when the revoke reverts", async () => {
    const wallet = { account: OWNER, chainId: 1, signTypedData: vi.fn(), sendTransaction: vi.fn(async () => "0x02" as Hex) }
    await expect(
      revokeRouterAllowance({ chain: { waitForReceipt: async () => ({ status: "reverted" as const, logs: [] }) }, wallet, token: USDC, spender: BORROW }),
    ).rejects.toThrow(/reverted/)
  })
})
