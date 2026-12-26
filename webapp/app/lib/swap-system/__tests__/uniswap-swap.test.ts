import {
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  parseAbi,
  type Address,
  type Hex,
  type Log,
} from "viem"
import { describe, expect, it, vi } from "vitest"
import { resetWalletStepProgress, walletStepProgress } from "@/app/lib/routers/wallet-steps"
import { STILL_PENDING, STILL_PENDING_UNTRACKED, StillPendingError } from "@/app/lib/routers/send-messages"
import { mapSwapTransactionHistoryToActivityRows } from "@/app/dashboard/swap-activity"
import { ACTION_GAS_UNITS, BATCH_OVERHEAD_GAS_UNITS, actionGasUnits, approvalGasUnits } from "@/app/lib/action-system/network-cost"
import { swapProviderFor } from "@/app/lib/swap-system/providers"
import {
  QUOTER_V2_ABI,
  UNISWAP_PROVIDER_NAME,
  createUniswapSwapProvider,
  type UniswapPool,
  type UniswapSwapConfig,
  type UniswapToken,
} from "@/app/lib/swap-system/providers/uniswap"
import { UNIVERSAL_ROUTER_ABI } from "@/app/lib/swap-system/providers/universal-router"
import { planUniswapSwapSteps, sendUniswapSwap, type UniswapExecutionDeps } from "@/app/lib/swap-system/uniswap-execution"
import { uniswapSwapConfig } from "@/app/lib/swap-system/use-swap-session"
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import { V4_QUOTER_ABI } from "@/app/lib/loop-system/v4-quoter"
import { sandboxSwapCalls } from "@/app/lib/sandbox-mode/swap-bridge"
import { MockSwapProvider } from "@sandbox/app/lib/swap-system/quote-provider"

const SEPOLIA = 11155111
/** Ethereum Sepolia's Universal Router (UR 2.0), as the ops chat reported it. */
const UR: Address = "0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b"
const PERMIT2: Address = "0x000000000022D473030F116dDEE9F6B43aC78BA3"
const V4_QUOTER: Address = "0x61B3f2011A92d183C7dbaDBdA940a7555Ccf9227"
const V3_QUOTER: Address = "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3"
const USDC: Address = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"
const GHO: Address = "0xc4bF5CbDaBE595361438F8c6a187bDc330539c60"
const USDT: Address = "0xaA8E23Fb1079EA71e0a56F48a2aA51851D8433D0"
const ZERO: Address = "0x0000000000000000000000000000000000000000"
const WALLET: Address = "0x00000000000000000000000000000000000000aa"
const FEE_RECIPIENT: Address = "0x00000000000000000000000000000000000000fe"

const TOKENS: Record<string, UniswapToken> = {
  usdc: { symbol: "USDC", address: USDC, decimals: 6, isNative: false },
  gho: { symbol: "GHO", address: GHO, decimals: 18, isNative: false },
  usdt: { symbol: "USDT", address: USDT, decimals: 6, isNative: false },
  eth: { symbol: "ETH", address: ZERO, decimals: 18, isNative: true },
}

const POOLS: UniswapPool[] = [
  { venue: "uniswap-v4", currency0: USDC, currency1: GHO, fee: 100, tickSpacing: 1, hooks: ZERO },
  { venue: "uniswap-v4", currency0: ZERO, currency1: USDC, fee: 500, tickSpacing: 10, hooks: ZERO },
  { venue: "uniswap-v3", token0: USDC, token1: GHO, fee: 500 },
  { venue: "uniswap-v3", token0: USDT, token1: USDC, fee: 100 },
]

function config(overrides: Partial<UniswapSwapConfig> = {}): UniswapSwapConfig {
  return {
    chainId: SEPOLIA,
    universalRouter: UR,
    permit2: PERMIT2,
    v4Quoter: V4_QUOTER,
    v3Quoter: V3_QUOTER,
    pools: POOLS,
    token: (assetId) => TOKENS[assetId] ?? null,
    fee: () => ({ recipient: FEE_RECIPIENT, bips: 10 }),
    ...overrides,
  }
}

/** The quoters, mocked: each answers `out` for whatever it is asked, or reverts when `out` is null. */
function quoters(out: { v4: bigint | null; v3: bigint | null }, wraps = true) {
  return {
    readContract: vi.fn(async ({ address, functionName }: { address: Address; functionName: string }) => {
      if (functionName === "deposit") {
        if (!wraps) throw new Error("revert")
        return undefined
      }
      expect(functionName).toBe("quoteExactInput")
      const amount = address === V4_QUOTER ? out.v4 : out.v3
      if (amount === null) throw new Error("revert")
      return address === V4_QUOTER ? [amount, 90_000n] : [amount, [], [], 90_000n]
    }),
  }
}

const request = { walletId: WALLET, chainId: SEPOLIA, inputAssetId: "usdc", outputAssetId: "gho", inputAmount: 100, slippageBps: 50 }

// Ethereum Sepolia swaps go through Uniswap, mainnet stays on CoW, and Sandbox keeps its own engine.
describe("swap provider by network", () => {
  it("is Uniswap on Ethereum Sepolia, CoW on mainnet and none on a local chain", () => {
    expect(swapProviderFor(SEPOLIA)).toBe("uniswap")
    expect(swapProviderFor(1)).toBe("cow-swap")
    expect(swapProviderFor(31337)).toBeNull()
  })

  it("leaves Sandbox on its own engine, even on Sepolia's chain id", async () => {
    const engine = new MockSwapProvider()
    const quote = vi.fn((r: Record<string, unknown>) => engine.getQuote({ ...(r as never), walletId: WALLET }))
    const calls = sandboxSwapCalls({ getQuote: quote, getIndicativeQuote: quote, executeSwap: vi.fn() })
    const answered = await calls.getQuote({ ...request, chainId: SEPOLIA })
    expect(quote).toHaveBeenCalledTimes(1)
    expect(answered.status).toBe("valid")
    expect(answered.provider).not.toBe(UNISWAP_PROVIDER_NAME)
  })
})

describe("Uniswap quotes", () => {
  it("quotes on chain, takes the best route, and sets the minimum from the Settings slippage less the fee", async () => {
    const reads = quoters({ v4: 99_900_000_000_000_000_000n, v3: 99_500_000_000_000_000_000n })
    const provider = createUniswapSwapProvider(config(), reads, () => 1_000)
    const quote = await provider.quote(request)

    expect(reads.readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: V4_QUOTER,
        abi: V4_QUOTER_ABI,
        args: [expect.objectContaining({ exactCurrency: USDC, exactAmount: 100_000_000n })],
      }),
    )
    expect(reads.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: V3_QUOTER, abi: QUOTER_V2_ABI, args: [expect.any(String), 100_000_000n] }),
    )
    expect(quote).toMatchObject({ status: "valid", provider: "Uniswap Router", feeBps: 10, slippageBps: 50, route: ["USDC", "GHO"] })
    // 99.9 GHO out, 0.1 % of it to the fee recipient; the minimum is 0.5 % under the output, less the fee.
    expect(quote.estimatedOutputAmount).toBeCloseTo(99.9 * 0.999, 9)
    expect(quote.minimumOutputAmount).toBeCloseTo(99.9 * 0.995 * 0.999, 9)
    // The router takes 0.1 % of the GHO bought, so the fee is stated in GHO, not in the USDC sold.
    expect(quote.feeAmount).toBeCloseTo(0.0999, 9)
    expect(quote.feeInOutput).toBe(true)
    expect(quote.expiresAt).toBe(1_000 + 60_000)
    const order = provider.orderQuote(quote.id)!
    expect(order.route.venue).toBe("uniswap-v4")
    expect(order.minAmountOut).toBe((99_900_000_000_000_000_000n * 9_950n) / 10_000n)
  })

  it("sells native ETH as the chain's WETH when no pool trades ETH itself, and wraps it first", async () => {
    const WETH: Address = "0x00000000000000000000000000000000000000e7"
    const tokens: Record<string, UniswapToken> = { ...TOKENS, weth: { symbol: "WETH", address: WETH, decimals: 18, isNative: false } }
    const pools: UniswapPool[] = [{ venue: "uniswap-v3", token0: WETH, token1: USDC, fee: 500 }]
    const reads = quoters({ v4: null, v3: 1_500_000n })
    const provider = createUniswapSwapProvider(config({ pools, token: (id) => tokens[id] ?? null }), reads, () => 1_000)
    const quote = await provider.quote({ ...request, inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 0.001 })

    expect(quote.status).toBe("valid")
    const order = provider.orderQuote(quote.id)!
    expect(order.wrap).toBe(true)
    expect(order.sell.address).toBe(WETH)
    expect(order.amountIn).toBe(1_000_000_000_000_000n)
  })

  it("quotes exactly the amount asked: 0.1 GHO is 10^17 base units, not toFixed's 6 more", async () => {
    const reads = quoters({ v4: 99_000n, v3: null })
    const provider = createUniswapSwapProvider(config(), reads, () => 1_000)
    await provider.quote({ ...request, inputAssetId: "gho", outputAssetId: "usdc", inputAmount: 0.1 })
    expect(reads.readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: V4_QUOTER,
        args: [expect.objectContaining({ exactCurrency: GHO, exactAmount: 100_000_000_000_000_000n })],
      }),
    )
  })
})

describe("Uniswap config from the manifest", () => {
  const contracts = {
    chainId: SEPOLIA,
    tokens: [
      { symbol: "USDC", address: USDC },
      { symbol: "GHO", address: GHO },
    ],
    feeRecipient: FEE_RECIPIENT,
    venues: [{ venue: "uniswap-v4", router: UR, quoter: V4_QUOTER }],
    pools: POOLS.slice(0, 1),
  }

  it("reads the Universal Router and V4Quoter from the uniswap-v4 venue and Permit2 from the routers", () => {
    const resolved = uniswapSwapConfig(contracts, SWAP_ASSETS, { permit2: PERMIT2, feeBps: () => 10 })!
    expect(resolved).toMatchObject({ universalRouter: UR, permit2: PERMIT2, v4Quoter: V4_QUOTER, v3Quoter: null })
    expect(resolved.pools).toEqual(POOLS.slice(0, 1))
    expect(resolved.token("eth")).toMatchObject({ address: ZERO, isNative: true })
    expect(resolved.token("gho")).toMatchObject({ address: GHO, decimals: 18 })
    expect(resolved.fee()).toEqual({ recipient: FEE_RECIPIENT, bips: 10 })
    // The swap contracts' own Permit2 wins once the manifest serves it.
    expect(uniswapSwapConfig({ ...contracts, permit2: USDT }, SWAP_ASSETS, { permit2: PERMIT2, feeBps: () => 10 })?.permit2).toBe(USDT)
  })
})

const TRANSFER = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"])

function transferLog(token: Address, to: Address, value: bigint): Log {
  return {
    address: token,
    topics: encodeEventTopics({ abi: TRANSFER, eventName: "Transfer", args: { from: UR, to } }),
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  } as unknown as Log
}

/** A Sepolia chain and wallet, mocked: no Permit2 approval yet, an empty Permit2 allowance with nonce 7. */
function sending(received: bigint) {
  const sent: { to: Address; data: Hex; value?: bigint }[] = []
  const chain = {
    readContract: vi.fn(async ({ address, functionName }: { address: Address; functionName: string }) => {
      if (functionName === "allowance" && address === PERMIT2) return [0n, 0, 7]
      if (functionName === "allowance") return 0n
      throw new Error(`unexpected read ${functionName}`)
    }),
    latestBlockTimestamp: vi.fn(async () => 1_000n),
    call: vi.fn(async () => ({ ok: true as const, data: "0x" as Hex })),
    waitForReceipt: vi.fn(async () => ({ status: "success" as const, logs: [transferLog(GHO, WALLET, received)] })),
    getCode: vi.fn(async () => "0x" as Hex),
  }
  const wallet = {
    account: WALLET,
    chainId: SEPOLIA,
    sendTransaction: vi.fn(async (call: { to: Address; data: Hex; value?: bigint }) => {
      sent.push(call)
      return `0x${String(sent.length).padStart(64, "0")}` as Hex
    }),
    signTypedData: vi.fn(async () => `0x${"11".repeat(65)}` as Hex),
  }
  return { chain, wallet, sent }
}

describe("sending a Uniswap swap", () => {
  it("approves Permit2 once, signs the router's allowance and executes the permit and the v4 swap", async () => {
    const provider = createUniswapSwapProvider(config(), quoters({ v4: 99_900_000_000_000_000_000n, v3: null }))
    const quote = await provider.quote(request)
    const { chain, wallet, sent } = sending(99_800_000_000_000_000_000n)
    const deps: UniswapExecutionDeps = {
      chainId: SEPOLIA,
      chain,
      wallet: async () => wallet,
      provider,
      config: { universalRouter: UR, permit2: PERMIT2 },
      deadlineSeconds: 900,
      recordIntent: vi.fn(async () => undefined),
    }
    const record = await sendUniswapSwap(deps, { ...quote, expiresAt: Number.MAX_SAFE_INTEGER }, WALLET)

    expect(record).toMatchObject({ status: "confirmed", provider: "Uniswap Router", approvalTransactionHash: expect.any(String) })
    expect(record.outputAmount).toBeCloseTo(99.8, 9)
    // First the one-time approval of Permit2, then the router call.
    expect(sent).toHaveLength(2)
    expect(sent[0]!.to).toBe(USDC)
    expect(sent[1]!.to).toBe(UR)
    expect(sent[1]!.value).toBeUndefined()
    expect(wallet.signTypedData).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: { name: "Permit2", chainId: SEPOLIA, verifyingContract: PERMIT2 },
        primaryType: "PermitSingle",
        message: {
          details: { token: USDC, amount: 100_000_000n, expiration: 1_900, nonce: 7 },
          spender: UR,
          sigDeadline: 1_900n,
        },
      }),
    )
    const { args } = decodeFunctionData({ abi: UNIVERSAL_ROUTER_ABI, data: sent[1]!.data })
    expect(args[0]).toBe("0x0a10")
    expect(args[2]).toBe(1_900n)
  })

  it("pays a native ETH input as the call's value, with no approval or signature", async () => {
    const provider = createUniswapSwapProvider(config(), quoters({ v4: 3_000_000_000n, v3: null }))
    const quote = await provider.quote({ ...request, inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 1 })
    const { chain, wallet, sent } = sending(0n)
    const record = await sendUniswapSwap(
      {
        chainId: SEPOLIA,
        chain,
        wallet: async () => wallet,
        provider,
        config: { universalRouter: UR, permit2: PERMIT2 },
        deadlineSeconds: 900,
        recordIntent: vi.fn(async () => undefined),
      },
      { ...quote, expiresAt: Number.MAX_SAFE_INTEGER },
      WALLET,
    )
    expect(record.status).toBe("confirmed")
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: UR, value: 1_000_000_000_000_000_000n })
    expect(wallet.signTypedData).not.toHaveBeenCalled()
    const { args } = decodeFunctionData({ abi: UNIVERSAL_ROUTER_ABI, data: sent[0]!.data })
    expect(args[0]).toBe("0x10")
    // The swap's input currency is v4's native currency.
    const [, params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], args[1]![0]!)
    expect(decodeAbiParameters([{ type: "address" }, { type: "uint256" }], params[1]!)).toEqual([ZERO, 1_000_000_000_000_000_000n])
  })

  // Check 112: a wallet without batches gets the same wait and simulation as a batching one.
  it("waits for the wallet's pending transactions, then simulates, before a direct swap is sent", async () => {
    const provider = createUniswapSwapProvider(config(), quoters({ v4: 3_000_000_000n, v3: null }))
    const quote = await provider.quote({ ...request, inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 1 })
    const { chain, wallet, sent } = sending(0n)
    const order: string[] = []
    const settlePending = vi.fn(async () => void order.push("settled"))
    chain.call.mockImplementation(async () => {
      order.push("simulated")
      return { ok: true as const, data: "0x" as Hex }
    })
    wallet.sendTransaction.mockImplementation(async (call) => {
      order.push("sent")
      sent.push(call)
      return `0x${"03".repeat(32)}` as Hex
    })
    const deps: UniswapExecutionDeps = {
      chainId: SEPOLIA,
      chain: { ...chain, settlePending },
      wallet: async () => wallet,
      provider,
      config: { universalRouter: UR, permit2: PERMIT2 },
      deadlineSeconds: 900,
      recordIntent: vi.fn(async () => undefined),
    }
    const record = await sendUniswapSwap(deps, { ...quote, expiresAt: Number.MAX_SAFE_INTEGER }, WALLET)
    expect(record.status).toBe("confirmed")
    expect(settlePending).toHaveBeenCalledWith(WALLET)
    expect(order).toEqual(["settled", "simulated", "sent"])
  })

  it("sends nothing when the direct swap would revert on the chain's new state", async () => {
    const provider = createUniswapSwapProvider(config(), quoters({ v4: 3_000_000_000n, v3: null }))
    const quote = await provider.quote({ ...request, inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 1 })
    const { chain, wallet, sent } = sending(0n)
    chain.call.mockImplementation(async () => ({ ok: false as const, error: new Error("V4TooLittleReceived") }) as never)
    const record = await sendUniswapSwap(
      {
        chainId: SEPOLIA,
        chain,
        wallet: async () => wallet,
        provider,
        config: { universalRouter: UR, permit2: PERMIT2 },
        deadlineSeconds: 900,
        recordIntent: vi.fn(async () => undefined),
      },
      { ...quote, expiresAt: Number.MAX_SAFE_INTEGER },
      WALLET,
    )
    expect(record.status).toBe("failed")
    expect(sent).toEqual([])
    expect(wallet.sendTransaction).not.toHaveBeenCalled()
  })
})

describe("a Uniswap swap from a wallet that sends atomic batches", () => {
  it("stays pending, never failed, when its batch is unsettled after the whole wait, and records its hash", async () => {
    const provider = createUniswapSwapProvider(config(), quoters({ v4: 99_900_000_000_000_000_000n, v3: null }))
    const quote = await provider.quote(request)
    const { chain, wallet } = sending(99_800_000_000_000_000_000n)
    const HASH = `0x${"ef".repeat(32)}` as Hex
    const batching = {
      ...wallet,
      batch: {
        mode: "atomic" as const,
        queued: [],
        after: [],
        sendCalls: vi.fn(async () => "batch-1"),
        waitForCalls: vi.fn(async () => Promise.reject(new StillPendingError(HASH))),
      },
    }
    const recordIntent = vi.fn(async () => undefined)
    const record = await sendUniswapSwap(
      {
        chainId: SEPOLIA,
        chain: { ...chain, simulateCalls: vi.fn(async () => ({ ok: true as const, data: "0x" as Hex })) },
        wallet: async () => batching,
        provider,
        config: { universalRouter: UR, permit2: PERMIT2 },
        deadlineSeconds: 900,
        recordIntent,
      },
      { ...quote, expiresAt: Number.MAX_SAFE_INTEGER },
      WALLET,
    )
    expect(record).toMatchObject({ status: "swap_pending", swapTransactionHash: HASH, failureReason: STILL_PENDING })
    expect(recordIntent).toHaveBeenCalledWith(expect.objectContaining({ txHash: HASH, kind: "swap" }))
    expect(mapSwapTransactionHistoryToActivityRows([record])[0]?.status).toBe("pending")
  })

  it("stays pending, never failed, when its batch is unsettled after the whole wait with no hash known", async () => {
    const provider = createUniswapSwapProvider(config(), quoters({ v4: 99_900_000_000_000_000_000n, v3: null }))
    const quote = await provider.quote(request)
    const { chain, wallet } = sending(99_800_000_000_000_000_000n)
    const batching = {
      ...wallet,
      batch: {
        mode: "atomic" as const,
        queued: [],
        after: [],
        sendCalls: vi.fn(async () => "batch-1"),
        waitForCalls: vi.fn(async () => Promise.reject(new StillPendingError())),
      },
    }
    const recordIntent = vi.fn(async () => undefined)
    const record = await sendUniswapSwap(
      {
        chainId: SEPOLIA,
        chain: { ...chain, simulateCalls: vi.fn(async () => ({ ok: true as const, data: "0x" as Hex })) },
        wallet: async () => batching,
        provider,
        config: { universalRouter: UR, permit2: PERMIT2 },
        deadlineSeconds: 900,
        recordIntent,
      },
      { ...quote, expiresAt: Number.MAX_SAFE_INTEGER },
      WALLET,
    )
    expect(record).toMatchObject({ status: "swap_pending", failureReason: STILL_PENDING_UNTRACKED })
    expect(recordIntent).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "swap" }))
    expect(mapSwapTransactionHistoryToActivityRows([record])[0]?.status).toBe("pending")
  })

  it("is one batch: the exact input transferred to the router, then the swap paid from it, with no approval or signature", async () => {
    const provider = createUniswapSwapProvider(config(), quoters({ v4: 99_900_000_000_000_000_000n, v3: null }))
    const quote = await provider.quote(request)
    const { chain, wallet, sent } = sending(99_800_000_000_000_000_000n)
    const batches: { to: Address; data: Hex; value?: bigint }[][] = []
    const batching = {
      ...wallet,
      batch: {
        mode: "atomic" as const,
        queued: [],
        after: [],
        sendCalls: vi.fn(async (calls: readonly { to: Address; data: Hex; value?: bigint }[]) => (batches.push([...calls]), "batch-1")),
        waitForCalls: vi.fn(async () => ({ status: "success" as const, hashes: [`0x${"cd".repeat(32)}` as Hex] })),
      },
    }
    const simulateCalls = vi.fn(async () => ({ ok: true as const, data: "0x" as Hex }))
    const record = await sendUniswapSwap(
      {
        chainId: SEPOLIA,
        chain: { ...chain, simulateCalls },
        wallet: async () => batching,
        provider,
        config: { universalRouter: UR, permit2: PERMIT2 },
        deadlineSeconds: 900,
        recordIntent: vi.fn(async () => undefined),
      },
      { ...quote, expiresAt: Number.MAX_SAFE_INTEGER },
      WALLET,
    )
    expect(record.status).toBe("confirmed")
    expect(sent).toEqual([])
    expect(wallet.signTypedData).not.toHaveBeenCalled()
    expect(batches).toHaveLength(1)
    expect(batches[0]!.map((c) => c.to)).toEqual([USDC, UR])
    const transfer = decodeFunctionData({ abi: parseAbi(["function transfer(address to, uint256 amount)"]), data: batches[0]![0]!.data })
    expect(transfer.args).toEqual([UR, 100_000_000n])
    // One V4_SWAP command, no PERMIT2_PERMIT: the router settles from its own balance.
    const { args } = decodeFunctionData({ abi: UNIVERSAL_ROUTER_ABI, data: batches[0]![1]!.data })
    expect(args[0]).toBe("0x10")
  })
})

describe("wrapping ETH before a swap", () => {
  it("reads the wrap done only once its block says it landed", async () => {
    const WETH: Address = "0x00000000000000000000000000000000000000e7"
    const tokens: Record<string, UniswapToken> = { ...TOKENS, weth: { symbol: "WETH", address: WETH, decimals: 18, isNative: false } }
    const pools: UniswapPool[] = [{ venue: "uniswap-v3", token0: WETH, token1: USDC, fee: 500 }]
    const provider = createUniswapSwapProvider(config({ pools, token: (id) => tokens[id] ?? null }), quoters({ v4: null, v3: 1_500_000n }), () => 1_000)
    const quote = await provider.quote({ ...request, inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 0.001 })
    const { chain, wallet } = sending(1_500_000n)
    chain.waitForReceipt.mockResolvedValueOnce({ status: "reverted" as never, logs: [] })
    resetWalletStepProgress()
    const record = await sendUniswapSwap(
      { chainId: SEPOLIA, chain, wallet: async () => wallet, provider, config: { universalRouter: UR, permit2: PERMIT2 }, deadlineSeconds: 900, recordIntent: vi.fn(async () => undefined) },
      { ...quote, expiresAt: Number.MAX_SAFE_INTEGER },
      WALLET,
    )
    expect(record.status).toBe("failed")
    expect(walletStepProgress().filter((event) => event.purpose === "wrap").map((event) => event.phase)).toEqual(["waiting"])
    resetWalletStepProgress()
  })
})

describe("a batch the wallet turns down", () => {
  it("never sends the transfer to the router on its own: the swap goes the Permit2 way instead", async () => {
    const provider = createUniswapSwapProvider(config(), quoters({ v4: 99_900_000_000_000_000_000n, v3: null }))
    const quote = await provider.quote(request)
    const { chain, wallet, sent } = sending(99_800_000_000_000_000_000n)
    const refusing = {
      ...wallet,
      batch: {
        mode: "atomic" as const,
        queued: [],
        after: [],
        sendCalls: vi.fn(async () => {
          throw Object.assign(new Error("Atomic batch unsupported"), { code: 5760 })
        }),
        waitForCalls: vi.fn(),
      },
    }
    const record = await sendUniswapSwap(
      {
        chainId: SEPOLIA,
        chain: { ...chain, simulateCalls: vi.fn(async () => ({ ok: true as const, data: "0x" as Hex })) },
        wallet: async () => refusing,
        provider,
        config: { universalRouter: UR, permit2: PERMIT2 },
        deadlineSeconds: 900,
        recordIntent: vi.fn(async () => undefined),
      },
      { ...quote, expiresAt: Number.MAX_SAFE_INTEGER },
      WALLET,
    )
    expect(record.status).toBe("confirmed")
    expect(refusing.batch.sendCalls).toHaveBeenCalledTimes(1)
    // Permit2's approval, then the swap with its PERMIT2_PERMIT: no transfer to the router ever.
    expect(sent.map((call) => call.to)).toEqual([USDC, UR])
    expect(decodeFunctionData({ abi: ERC20_APPROVE, data: sent[0]!.data }).functionName).toBe("approve")
    expect(decodeFunctionData({ abi: UNIVERSAL_ROUTER_ABI, data: sent[1]!.data }).args[0]).toBe("0x0a10")
    expect(wallet.signTypedData).toHaveBeenCalledTimes(1)
    expect(refusing.batch.queued).toEqual([])
    // The card is told the prompts of the Permit2 way before they come.
    const replan = walletStepProgress().find((event) => event.replan)?.replan
    expect(replan?.map((step) => step.kind)).toEqual(["approve", "signature", "transaction"])
    expect(replan?.[0]).toMatchObject({ token: USDC, symbol: "USDC" })
    resetWalletStepProgress()
  })
})

describe("the swap's planned wallet prompts", () => {
  const order = { sell: TOKENS.usdc!, amountIn: 100_000_000n }
  const reads = (toPermit2: bigint, permit2Allowance: bigint) => ({
    readContract: vi.fn(async ({ address }: { address: Address }) => (address === PERMIT2 ? [permit2Allowance, 2_000, 0] : toPermit2)) as never,
    call: vi.fn(async () => ({ ok: true as const, data: "0x" as Hex })),
    latestBlockTimestamp: vi.fn(async () => 1_000n),
  })
  const plan = (chain: ReturnType<typeof reads>, mode: "atomic" | "sequential" | null, extra: Partial<typeof order> & { wrap?: boolean } = {}) =>
    planUniswapSwapSteps({ chain, account: WALLET, order: { ...order, ...extra }, permit2: PERMIT2, router: UR, symbol: "USDC", mode })

  it("is one window for a batching wallet, the wrap folded in", async () => {
    const batched = await plan(reads(0n, 0n), "atomic")
    expect(batched).toHaveLength(1)
    expect(batched[0]).toMatchObject({ kind: "transaction", batched: true })
    const wrapped = await plan(reads(0n, 0n), "atomic", { wrap: true })
    expect(wrapped).toHaveLength(1)
    expect(wrapped[0]).toMatchObject({ kind: "transaction", batched: true })
  })

  it("costs a batched swap with its transfer to the router and the batch's own gas", async () => {
    const batched = await plan(reads(0n, 0n), "atomic")
    expect(actionGasUnits("swap", { walletSteps: batched })).toBe(
      ACTION_GAS_UNITS.swap + approvalGasUnits("swap") + BATCH_OVERHEAD_GAS_UNITS,
    )
    const wrapped = await plan(reads(0n, 0n), "atomic", { wrap: true })
    expect(actionGasUnits("swap", { walletSteps: wrapped })).toBe(
      ACTION_GAS_UNITS.swap + 2 * approvalGasUnits("swap") + BATCH_OVERHEAD_GAS_UNITS,
    )
  })

  it("lists the wrap, Permit2's approval, the signature and the swap for a wallet that signs", async () => {
    expect(await plan(reads(0n, 0n), null, { wrap: true })).toEqual([
      { kind: "transaction", purpose: "wrap" },
      { kind: "approve", token: USDC, symbol: "USDC", oneTime: true },
      { kind: "signature" },
      { kind: "transaction" },
    ])
    // Permit2 approved and its allowance still covering the amount: the swap alone.
    expect(await plan(reads(2n ** 160n, 100_000_000n), null)).toEqual([{ kind: "transaction" }])
  })
})

const ERC20_APPROVE = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"])
