import { avanaActionRouterAbi } from "@avana/protocol/abis"
import { decodeFunctionData, getAddress, type Address, type Hex } from "viem"
import { describe, expect, it, vi } from "vitest"
import { DEFAULT_FEE_RULES } from "@/convex/lib/fees"
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import type { SwapContracts } from "@/app/lib/swap-system/onchain-config"
import { encodePoolPath, type ExecutionRoute, type PoolToken } from "@/app/lib/swap-system/providers/onchain-pools"
import { unsupportedSwapQuote, type SwapQuote } from "@/app/lib/swap-system/quote-types"
import {
  isUserRejection,
  minimumOut,
  sendSwap,
  venueRouter,
  type SwapChain,
  type SwapExecutionDeps,
  type SwapWallet,
} from "@/app/lib/swap-system/swap-execution"

const A = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`)
const USER = A(500)
const ACTION_ROUTER = A(70)
const PERMIT2 = getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3")
const USDC: PoolToken = { assetId: "usdc", symbol: "USDC", address: A(10), decimals: 6 }
const WETH: PoolToken = { assetId: "weth", symbol: "WETH", address: A(11), decimals: 18 }
const ETH: PoolToken = { ...WETH, assetId: "eth", symbol: "ETH", isNative: true }
const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1b` as Hex

const ethereum: SwapContracts = {
  chainId: 31337,
  nativeUsdFeed: A(9),
  venues: [{ venue: "uniswap-v3", router: A(1), quoter: A(2) }],
  tokens: [
    { symbol: "USDC", address: USDC.address },
    { symbol: "WETH", address: WETH.address },
  ],
}

// 1,000 USDC in: the 10 bps fee is 1 USDC, the route swaps 999 USDC.
const usdcRoute: ExecutionRoute = { venue: "uniswap-v3", route: { tokens: [USDC, WETH], poolKeys: [500] }, amountIn: 999_000_000n, amountOut: 333_000_000_000_000_000n }

function quote(over: Partial<SwapQuote> = {}): SwapQuote {
  const base = unsupportedSwapQuote({ walletId: "w", chainId: 31337, inputAssetId: "usdc", outputAssetId: "weth", inputAmount: 1_000, slippageBps: 50 })
  return { ...base, id: "q1", status: "valid", provider: "Uniswap v3", estimatedOutputAmount: 0.333, expiresAt: Date.now() + 120_000, ...over }
}

function fakeChain(opts: { routerAllowance?: bigint; permit2Allowance?: bigint; simulates?: boolean; status?: "success" | "reverted" } = {}) {
  const chain: SwapChain = {
    readContract: vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
      if (functionName === "allowance") return args?.[1] === PERMIT2 ? (opts.permit2Allowance ?? 2n ** 255n) : (opts.routerAllowance ?? 0n)
      throw new Error(`unexpected read ${functionName}`)
    }) as never,
    latestBlockTimestamp: async () => 1_000n,
    call: vi.fn(async () => (opts.simulates === false ? { ok: false as const, error: new Error("revert") } : { ok: true as const, data: "0x" as Hex })),
    waitForReceipt: async () => ({ status: opts.status ?? "success", logs: [] }),
  }
  return chain
}

function fakeWallet(sendTransaction = vi.fn(async (_call: { to: Address; data: Hex; value?: bigint }) => "0xswap" as Hex)) {
  const signTypedData = vi.fn(async (_request: { primaryType: string }) => SIG)
  const wallet: SwapWallet = { account: USER, chainId: 31337, sendTransaction, signTypedData }
  return { wallet, sendTransaction, signTypedData }
}

function deps(chain: SwapChain, wallet: SwapWallet | null, route: ExecutionRoute | undefined = usdcRoute, contracts = ethereum): SwapExecutionDeps {
  return {
    contracts,
    assets: SWAP_ASSETS,
    chain,
    wallet: async () => wallet,
    executionRoute: () => route,
    routers: () => ({ chainId: 31337, borrowRouter: A(71), actionRouter: ACTION_ROUTER, permit2: PERMIT2 }),
    rules: DEFAULT_FEE_RULES,
    newId: () => "swap-1",
    permit2Nonce: () => 3n,
  }
}

type SwapCallArgs = readonly [
  { router: Address; path: Hex; amountIn: bigint; minOut: bigint; deadline: bigint; unwrapNative: boolean },
  bigint,
  { permit2: { permitted: { token: Address; amount: bigint }[] }; permits: unknown[] },
]
const decodeSwap = (data: Hex) => {
  const decoded = decodeFunctionData({ abi: avanaActionRouterAbi, data })
  expect(decoded.functionName).toBe("swap")
  return decoded.args as unknown as SwapCallArgs
}

describe("sending a swap through the action router", () => {
  it("swaps in one transaction with the fee in the input token and one Permit2 signature for both legs", async () => {
    const { wallet, sendTransaction, signTypedData } = fakeWallet()
    const record = await sendSwap(deps(fakeChain(), wallet), quote(), "w")
    expect(record).toMatchObject({ status: "confirmed", swapTransactionHash: "0xswap", outputAmount: 0.333 })
    expect(sendTransaction).toHaveBeenCalledTimes(1)
    expect(signTypedData.mock.calls.map((c) => c[0].primaryType)).toEqual(["PermitBatchTransferFrom"])
    const sent = sendTransaction.mock.calls[0]![0]
    expect(sent.to).toBe(ACTION_ROUTER)
    expect(sent.value).toBeUndefined()
    const [call, fee, pull] = decodeSwap(sent.data)
    expect(call).toEqual({
      router: A(1),
      path: encodePoolPath(usdcRoute.route, "uniswap-v3"),
      amountIn: 999_000_000n,
      minOut: minimumOut(usdcRoute.amountOut, 50),
      deadline: 1_600n,
      unwrapNative: false,
    })
    expect(fee).toBe(1_000_000n)
    expect(pull.permit2.permitted).toEqual([
      { token: USDC.address, amount: 999_000_000n },
      { token: USDC.address, amount: 1_000_000n },
    ])
  })

  it("needs no signature when the router already has the allowance", async () => {
    const { wallet, sendTransaction, signTypedData } = fakeWallet()
    await sendSwap(deps(fakeChain({ routerAllowance: 2n ** 255n }), wallet), quote(), "w")
    expect(signTypedData).not.toHaveBeenCalled()
    expect(decodeSwap(sendTransaction.mock.calls[0]![0].data)[2].permit2.permitted).toEqual([])
  })

  it("approves Permit2 once for a token without EIP-2612 and records it apart from the swap", async () => {
    const recordIntent = vi.fn(async (_args: { chainId: number; wallet: string; txHash: Hex; kind: string }) => {})
    const sendTransaction = vi.fn(async (call: { to: Address }) => (call.to === USDC.address ? ("0xapprove" as Hex) : ("0xswap" as Hex)))
    const { wallet } = fakeWallet(sendTransaction)
    const record = await sendSwap({ ...deps(fakeChain({ permit2Allowance: 0n }), wallet), recordIntent }, quote(), "w")
    expect(sendTransaction.mock.calls.map((c) => c[0].to)).toEqual([USDC.address, ACTION_ROUTER])
    expect(record).toMatchObject({ status: "confirmed", swapTransactionHash: "0xswap", approvalTransactionHash: "0xapprove" })
    expect(recordIntent.mock.calls.map((c) => c[0].kind)).toEqual(["approve", "swap"])
  })

  it("sends native ETH in as value, the amount plus the fee, with no pull", async () => {
    const { wallet, sendTransaction, signTypedData } = fakeWallet()
    const route: ExecutionRoute = { venue: "uniswap-v3", route: { tokens: [ETH, USDC], poolKeys: [500] }, amountIn: 999_000_000_000_000_000n, amountOut: 3_000_000_000n }
    await sendSwap(deps(fakeChain(), wallet, route), quote({ inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 1 }), "w")
    expect(signTypedData).not.toHaveBeenCalled()
    const sent = sendTransaction.mock.calls[0]![0]
    expect(sent.value).toBe(10n ** 18n)
    const [call, fee, pull] = decodeSwap(sent.data)
    expect(call.path.slice(0, 42).toLowerCase()).toBe(WETH.address.toLowerCase())
    expect(fee).toBe(1_000_000_000_000_000n)
    expect(pull.permit2.permitted).toEqual([])
  })

  it("unwraps native ETH out to the wallet", async () => {
    const { wallet, sendTransaction } = fakeWallet()
    await sendSwap(deps(fakeChain(), wallet), quote({ outputAssetId: "eth" }), "w")
    expect(decodeSwap(sendTransaction.mock.calls[0]![0].data)[0].unwrapNative).toBe(true)
  })

  it("uses the manifest's Slipstream router on Base", () => {
    const base: SwapContracts = { ...ethereum, chainId: 31338, venues: [{ venue: "slipstream", router: A(21), quoter: A(22) }] }
    expect(venueRouter(base, "slipstream")).toBe(A(21))
    expect(venueRouter(base, "uniswap-v3")).toBeNull()
  })

  it("takes the slippage off the quoted output, rounded down", () => {
    expect(minimumOut(1_000_001n, 50)).toBe(995_000n)
  })

  it("never sends an expired quote, a quote whose amount moved, or one on a chain without routers", async () => {
    const { wallet, sendTransaction } = fakeWallet()
    expect(await sendSwap(deps(fakeChain(), wallet), quote({ expiresAt: Date.now() - 1 }), "w")).toMatchObject({
      status: "expired",
      failureReason: "Quote expired before submission.",
    })
    expect((await sendSwap(deps(fakeChain(), wallet), quote({ inputAmount: 2_000 }), "w")).status).toBe("failed")
    expect((await sendSwap({ ...deps(fakeChain(), wallet), routers: () => null }, quote(), "w")).status).toBe("failed")
    expect(sendTransaction).not.toHaveBeenCalled()
  })

  it("sends nothing when the router call does not simulate, and reports a revert", async () => {
    const { wallet, sendTransaction } = fakeWallet()
    expect(await sendSwap(deps(fakeChain({ simulates: false }), wallet), quote(), "w")).toMatchObject({ status: "failed" })
    expect(sendTransaction).not.toHaveBeenCalled()
    expect(await sendSwap(deps(fakeChain({ status: "reverted" }), wallet), quote(), "w")).toMatchObject({
      status: "failed",
      failureReason: "Swap transaction reverted.",
    })
  })

  it("reports a rejected signature as rejected", async () => {
    const { wallet } = fakeWallet()
    wallet.signTypedData = async () => {
      throw Object.assign(new Error("denied"), { cause: { code: 4001 } })
    }
    const record = await sendSwap(deps(fakeChain(), wallet), quote(), "w")
    expect(record).toMatchObject({ status: "rejected", failureReason: "User rejected swap." })
    expect(isUserRejection({ name: "UserRejectedRequestError" })).toBe(true)
  })
})
