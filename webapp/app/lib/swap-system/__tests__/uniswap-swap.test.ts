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
import { swapProviderFor } from "@/app/lib/swap-system/providers"
import {
  QUOTER_V2_ABI,
  UNISWAP_PROVIDER_NAME,
  createUniswapSwapProvider,
  uniswapRoutes,
  type UniswapPool,
  type UniswapSwapConfig,
  type UniswapToken,
} from "@/app/lib/swap-system/providers/uniswap"
import { UNIVERSAL_ROUTER_ABI } from "@/app/lib/swap-system/providers/universal-router"
import { sendUniswapSwap, type UniswapExecutionDeps } from "@/app/lib/swap-system/uniswap-execution"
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

// A11 (Josue): Ethereum Sepolia swaps go through Uniswap, mainnet stays on CoW, and Sandbox keeps its own engine.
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
  it("lists the direct routes first, in v4 and v3, then the ones through one other token in the same venue", () => {
    const routes = uniswapRoutes(POOLS, TOKENS.usdt!, TOKENS.gho!)
    // No direct USDT/GHO pool; v3 reaches GHO through USDC, and v4 has no USDT pool at all.
    expect(routes).toHaveLength(1)
    expect(routes[0]).toMatchObject({ venue: "uniswap-v3", tokens: [USDT, USDC, GHO], fees: [100, 500] })
    const direct = uniswapRoutes(POOLS, TOKENS.usdc!, TOKENS.gho!)
    expect(direct.map((route) => route.venue)).toEqual(["uniswap-v4", "uniswap-v3"])
    // Native ETH trades in v4 only: the router would wrap it into its own WETH for v3.
    const fromEth = uniswapRoutes(POOLS, TOKENS.eth!, TOKENS.gho!)
    expect(fromEth).toHaveLength(1)
    expect(fromEth[0]).toMatchObject({ venue: "uniswap-v4", currencyIn: ZERO })
    if (fromEth[0]!.venue === "uniswap-v4") expect(fromEth[0]!.path.map((hop) => hop.intermediateCurrency)).toEqual([USDC, GHO])
  })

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
    expect(quote).toMatchObject({ status: "valid", provider: "Uniswap", feeBps: 10, slippageBps: 50, route: ["USDC", "GHO"] })
    // 99.9 GHO out, 0.1 % of it to the fee recipient; the minimum is 0.5 % under the output, less the fee.
    expect(quote.estimatedOutputAmount).toBeCloseTo(99.9 * 0.999, 9)
    expect(quote.minimumOutputAmount).toBeCloseTo(99.9 * 0.995 * 0.999, 9)
    expect(quote.feeAmount).toBeCloseTo(0.1, 9)
    expect(quote.expiresAt).toBe(1_000 + 60_000)
    const order = provider.orderQuote(quote.id)!
    expect(order.route.venue).toBe("uniswap-v4")
    expect(order.minAmountOut).toBe((99_900_000_000_000_000_000n * 9_950n) / 10_000n)
  })

  it("sells native ETH as the chain's WETH when no pool trades ETH itself, and wraps it first (16 Dec live check)", async () => {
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

  it("#4: answers unsupported for ETH when the chain's WETH is a test token with no deposit()", async () => {
    const WETH: Address = "0x00000000000000000000000000000000000000e8"
    const tokens: Record<string, UniswapToken> = { ...TOKENS, weth: { symbol: "WETH", address: WETH, decimals: 18, isNative: false } }
    const pools: UniswapPool[] = [{ venue: "uniswap-v3", token0: WETH, token1: USDC, fee: 500 }]
    const provider = createUniswapSwapProvider(config({ pools, token: (id) => tokens[id] ?? null }), quoters({ v4: null, v3: 1_500_000n }, false), () => 1_000)
    const quote = await provider.quote({ ...request, inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 0.001 })
    expect(quote.status).toBe("unsupported")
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

  it("answers unsupported off Sepolia, without a route, or when every quoter reverts; idle for zero", async () => {
    const reads = quoters({ v4: null, v3: null })
    const provider = createUniswapSwapProvider(config(), reads)
    expect((await provider.quote({ ...request, chainId: 1 })).status).toBe("unsupported")
    expect((await provider.quote({ ...request, outputAssetId: "wbtc" })).status).toBe("unsupported")
    expect((await provider.quote(request)).status).toBe("unsupported")
    expect((await provider.quote({ ...request, inputAmount: 0 })).status).toBe("idle")
    expect((await createUniswapSwapProvider(config({ pools: [] }), reads).quote(request)).status).toBe("unsupported")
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

  it("is null while the manifest names no Universal Router or no Permit2", () => {
    expect(uniswapSwapConfig({ ...contracts, venues: [] }, SWAP_ASSETS, { permit2: PERMIT2, feeBps: () => 10 })).toBeNull()
    expect(uniswapSwapConfig(contracts, SWAP_ASSETS, { permit2: null, feeBps: () => 10 })).toBeNull()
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

    expect(record).toMatchObject({ status: "confirmed", provider: "Uniswap", approvalTransactionHash: expect.any(String) })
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

  it("sends a batching wallet's Permit2 approval, the router's Permit2 allowance and the swap as one batch", async () => {
    const provider = createUniswapSwapProvider(config(), quoters({ v4: 99_900_000_000_000_000_000n, v3: null }))
    const quote = await provider.quote(request)
    const { chain, wallet, sent } = sending(99_800_000_000_000_000_000n)
    const sendCalls = vi.fn(async (_calls: readonly { to: Address; data: Hex }[]) => "batch-1")
    const batching = { ...wallet, batch: { queued: [], sendCalls, waitForCalls: async () => ({ status: "success" as const, hashes: [`0x${"02".repeat(32)}` as Hex] }) } }
    const record = await sendUniswapSwap(
      {
        chainId: SEPOLIA,
        chain,
        wallet: async () => batching,
        provider,
        config: { universalRouter: UR, permit2: PERMIT2 },
        deadlineSeconds: 900,
        recordIntent: vi.fn(async () => undefined),
      },
      { ...quote, expiresAt: Number.MAX_SAFE_INTEGER },
      WALLET,
    )
    expect(record).toMatchObject({ status: "confirmed", swapTransactionHash: `0x${"02".repeat(32)}` })
    expect(record.outputAmount).toBeCloseTo(99.8, 9)
    expect(sent).toEqual([])
    expect(wallet.signTypedData).not.toHaveBeenCalled()
    const calls = sendCalls.mock.calls[0]![0]
    expect(calls.map((c) => c.to)).toEqual([USDC, PERMIT2, UR])
    expect(decodeFunctionData({ abi: parseAbi(["function approve(address,uint256)"]), data: calls[0]!.data }).args).toEqual([PERMIT2, 100_000_000n])
    expect(
      decodeFunctionData({ abi: parseAbi(["function approve(address,address,uint160,uint48)"]), data: calls[1]!.data }).args,
    ).toEqual([USDC, UR, 100_000_000n, 1_900])
    // No PERMIT2_PERMIT command: the router uses the allowance set in the batch.
    expect(decodeFunctionData({ abi: UNIVERSAL_ROUTER_ABI, data: calls[2]!.data }).args[0]).toBe("0x10")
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

  it("keeps a Permit2 allowance that already covers the swap, with no signature", async () => {
    const provider = createUniswapSwapProvider(config(), quoters({ v4: 99_900_000_000_000_000_000n, v3: null }))
    const quote = await provider.quote(request)
    const { chain, wallet, sent } = sending(1n)
    chain.readContract.mockImplementation(async ({ address, functionName }) => {
      if (functionName === "allowance" && address === PERMIT2) return [10n ** 30n, 2_000_000_000, 8]
      return 10n ** 30n
    })
    await sendUniswapSwap(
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
    expect(wallet.signTypedData).not.toHaveBeenCalled()
    expect(sent).toHaveLength(1)
    expect(decodeFunctionData({ abi: UNIVERSAL_ROUTER_ABI, data: sent[0]!.data }).args[0]).toBe("0x10")
  })
})

// #4 (Josue: "Build keeper fill"): with a test WETH that has no deposit(), ETH is sold to the keeper in one transaction.
describe("ETH sell filled by the keeper", () => {
  const KEEPER: Address = "0x00000000000000000000000000000000000000ee"
  const WETH: Address = "0x00000000000000000000000000000000000000e9"
  const tokens: Record<string, UniswapToken> = { ...TOKENS, weth: { symbol: "WETH", address: WETH, decimals: 18, isNative: false } }
  const pools: UniswapPool[] = [{ venue: "uniswap-v3", token0: WETH, token1: USDC, fee: 500 }]

  it("quotes through the keeper, sends one plain transaction with the order, and confirms when the token lands", async () => {
    const provider = createUniswapSwapProvider(
      config({ pools, token: (id) => tokens[id] ?? null, ethFillKeeper: KEEPER }),
      quoters({ v4: null, v3: 1_500_000n }, false),
      () => 1_000,
    )
    const quote = await provider.quote({ ...request, inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 0.001 })
    expect(quote.status).toBe("valid")
    expect(provider.orderQuote(quote.id)!.keeperFill).toBe(true)

    let balance = 0n
    const { chain, wallet, sent } = sending(0n)
    chain.readContract.mockImplementation(async () => balance)
    chain.waitForReceipt.mockImplementation(async () => {
      balance = 1_490_000n
      return { status: "success" as const, logs: [] }
    })
    const record = await sendUniswapSwap(
      {
        chainId: SEPOLIA,
        chain,
        wallet: async () => wallet,
        provider,
        config: { universalRouter: UR, permit2: PERMIT2, ethFillKeeper: KEEPER },
        keeperFillPollMs: 1,
        keeperFillWaitMs: 10,
        recordIntent: vi.fn(async () => undefined),
      },
      { ...quote, expiresAt: Number.MAX_SAFE_INTEGER },
      WALLET,
    )
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: KEEPER, value: 1_000_000_000_000_000n })
    expect(sent[0]!.data.startsWith("0x6176666c")).toBe(true)
    expect(record.status).toBe("confirmed")
    expect(record.outputAmount).toBeCloseTo(1.49, 6)
  })

  it("stays unsupported without a keeper", async () => {
    const provider = createUniswapSwapProvider(config({ pools, token: (id) => tokens[id] ?? null }), quoters({ v4: null, v3: 1_500_000n }, false), () => 1_000)
    expect((await provider.quote({ ...request, inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 0.001 })).status).toBe("unsupported")
  })
})
