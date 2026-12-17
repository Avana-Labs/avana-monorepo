import { formatUnits, zeroAddress, type Address, type Hex } from "viem"
import { amountToUnits } from "@/app/lib/action-system/amount-input"
import { V4_QUOTER_ABI } from "@/app/lib/loop-system/v4-quoter"
import type { RouterReads } from "@/app/lib/routers/pull"
import type { SwapQuote, SwapQuoteRequest } from "../quote-types"
import type { SwapQuoteProvider } from "./types"
import { encodeV3Path, type OutputFee, type V4PathKey } from "./universal-router"

/**
 * Swap quotes on Ethereum Sepolia from Uniswap (A11, Josue): CoW's Sepolia solvers do not quote the tokens minted for
 * the testnet, so there the swap form routes through the Universal Router and the pools Avana deployed. Mainnet stays
 * on CoW (`cow-swap.ts`), and Sandbox keeps its own engine.
 *
 * A quote is read on chain: the V4Quoter for v4 pools, QuoterV2 for v3 pools, over every route the manifest's pools
 * give for the pair (direct, or through one other token in the same venue). The best output wins. Its minimum is the
 * output less the Settings slippage (A1), and Avana's front-end fee is a portion of the output taken by the router.
 */

export const UNISWAP_PROVIDER_NAME = "Uniswap"
/** Seconds a quote is shown before it is quoted again. */
export const UNISWAP_QUOTE_DISPLAY_SECONDS = 60
/** Ethereum Sepolia: swaps go through the Universal Router there, never CoW. */
export const UNISWAP_SWAP_CHAIN_IDS: readonly number[] = [11155111]
/** v4's currency for native ETH. */
export const NATIVE_CURRENCY: Address = zeroAddress

/** #4: a testnet "WETH" may be a plain test token with no deposit(), so wrapping would revert the whole batch.
 * A zero-value deposit() call succeeds on real WETH and reverts on such a token. Cached per address. */
const wrapSupport = new Map<string, Promise<boolean>>()
const WETH_DEPOSIT_ABI = [{ type: "function", name: "deposit", stateMutability: "payable", inputs: [], outputs: [] }] as const
export function canWrap(reads: Pick<RouterReads, "readContract">, weth: Address): Promise<boolean> {
  const key = weth.toLowerCase()
  let found = wrapSupport.get(key)
  if (!found) {
    found = (reads.readContract({ address: weth, abi: WETH_DEPOSIT_ABI, functionName: "deposit" } as never) as Promise<unknown>).then(
      () => true,
      () => false,
    )
    wrapSupport.set(key, found)
  }
  return found
}

export function uniswapSwapsOn(chainId: number): boolean {
  return UNISWAP_SWAP_CHAIN_IDS.includes(chainId)
}

/** A pool the swap may route through, as the manifest lists it. */
export type UniswapPool =
  | { venue: "uniswap-v4"; currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address }
  | { venue: "uniswap-v3"; token0: Address; token1: Address; fee: number }

/** A swap asset as Uniswap trades it: v4's currency for native ETH, else its token. */
export type UniswapToken = { symbol: string; address: Address; decimals: number; isNative: boolean }

export type UniswapSwapConfig = {
  chainId: number
  universalRouter: Address
  permit2: Address
  /** The chain's V4Quoter; null without one (no v4 route is quoted). */
  v4Quoter: Address | null
  /** The chain's QuoterV2; null without one (no v3 route is quoted). */
  v3Quoter: Address | null
  pools: readonly UniswapPool[]
  /** The swap asset's token on the chain, or null when the manifest does not list it. */
  token(assetId: string): UniswapToken | null
  /** Avana's front-end fee on a swap now, or null for none. */
  fee(): OutputFee | null
  /** #4: the keeper that fills ETH sells when the chain's WETH cannot be wrapped; null for none. */
  ethFillKeeper?: Address | null
}

/** A route through the pools: a v4 path from the input currency, or a v3 path of tokens and fees. */
export type UniswapRoute =
  | { venue: "uniswap-v4"; currencyIn: Address; currencyOut: Address; path: V4PathKey[] }
  | { venue: "uniswap-v3"; tokens: Address[]; fees: number[]; path: Hex }

/** A quote the provider answered, kept so that the swap sent is the one quoted. */
export type UniswapOrderQuote = {
  route: UniswapRoute
  sell: UniswapToken
  buy: UniswapToken
  amountIn: bigint
  /** The route's output before the fee. */
  amountOut: bigint
  /** `amountOut` less the slippage: what the swap must give, before the fee. */
  minAmountOut: bigint
  /** `minAmountOut` less the fee: what the wallet must receive. */
  minReceived: bigint
  fee: OutputFee | null
  /**
   * Native ETH sold through the chain's WETH: no pool trades ETH itself (Sepolia's pools are ERC-20s), so the swap
   * wraps the amount first, in the same batch, and sells WETH (16 Dec live check: ETH → USDC read "Pair unavailable").
   */
  wrap?: boolean
  /** #4: ETH sold to the keeper, which pays the token from its stock (eth-fill.ts); one plain transaction. */
  keeperFill?: boolean
}

export type UniswapSwapProvider = SwapQuoteProvider & {
  orderQuote(quoteId: string): UniswapOrderQuote | undefined
}

/** QuoterV2's exact-input quote; it reverts internally to compute the result, so it is read with eth_call. */
export const QUOTER_V2_ABI = [
  {
    type: "function",
    name: "quoteExactInput",
    stateMutability: "view",
    inputs: [
      { name: "path", type: "bytes" },
      { name: "amountIn", type: "uint256" },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96AfterList", type: "uint160[]" },
      { name: "initializedTicksCrossedList", type: "uint32[]" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const

/** Routes tried per quote, at most: each is one quoter read. */
const MAX_ROUTES = 16
/** Quotes whose route is kept for sending; older ones are dropped first. */
const KEPT_QUOTES = 32

const lower = (value: string) => value.toLowerCase()
const same = (a: string, b: string) => lower(a) === lower(b)

/** The input amount in base units, from the digits it prints as: 0.1 is 10^17 wei, never toFixed's 6 wei more. */
function toUnits(amount: number, decimals: number): bigint {
  return amountToUnits(amount, decimals)
}

const hookData: Hex = "0x"

/** The other currency of a v4 pool that holds `currency`, or null. */
function v4Other(pool: Extract<UniswapPool, { venue: "uniswap-v4" }>, currency: Address): Address | null {
  if (same(pool.currency0, currency)) return pool.currency1
  if (same(pool.currency1, currency)) return pool.currency0
  return null
}

function v3Other(pool: Extract<UniswapPool, { venue: "uniswap-v3" }>, token: Address): Address | null {
  if (same(pool.token0, token)) return pool.token1
  if (same(pool.token1, token)) return pool.token0
  return null
}

/**
 * Every route for the pair, direct first: in v4 over the pools' currencies (native ETH as itself), and in v3 between
 * ERC-20s only, since the router would wrap ETH into its own WETH, which may not be the testnet's. One intermediate
 * token at most, and never a route that mixes venues.
 */
export function uniswapRoutes(pools: readonly UniswapPool[], sell: UniswapToken, buy: UniswapToken): UniswapRoute[] {
  const routes: UniswapRoute[] = []
  const v4 = pools.filter((pool): pool is Extract<UniswapPool, { venue: "uniswap-v4" }> => pool.venue === "uniswap-v4")
  const v3 = pools.filter((pool): pool is Extract<UniswapPool, { venue: "uniswap-v3" }> => pool.venue === "uniswap-v3")
  const key = (pool: (typeof v4)[number], next: Address): V4PathKey => ({
    intermediateCurrency: next,
    fee: pool.fee,
    tickSpacing: pool.tickSpacing,
    hooks: pool.hooks,
    hookData,
  })

  for (const pool of v4) {
    if (v4Other(pool, sell.address) && same(v4Other(pool, sell.address)!, buy.address)) {
      routes.push({ venue: "uniswap-v4", currencyIn: sell.address, currencyOut: buy.address, path: [key(pool, buy.address)] })
    }
  }
  const erc20 = !sell.isNative && !buy.isNative
  if (erc20) {
    for (const pool of v3) {
      const other = v3Other(pool, sell.address)
      if (other && same(other, buy.address)) {
        const tokens = [sell.address, buy.address]
        routes.push({ venue: "uniswap-v3", tokens, fees: [pool.fee], path: encodeV3Path(tokens, [pool.fee]) })
      }
    }
  }
  for (const first of v4) {
    const middle = v4Other(first, sell.address)
    if (!middle || same(middle, buy.address)) continue
    for (const second of v4) {
      if (second === first || !same(v4Other(second, middle) ?? "", buy.address)) continue
      routes.push({
        venue: "uniswap-v4",
        currencyIn: sell.address,
        currencyOut: buy.address,
        path: [key(first, middle), key(second, buy.address)],
      })
    }
  }
  if (erc20) {
    for (const first of v3) {
      const middle = v3Other(first, sell.address)
      if (!middle || same(middle, buy.address)) continue
      for (const second of v3) {
        if (second === first || !same(v3Other(second, middle) ?? "", buy.address)) continue
        const tokens = [sell.address, middle, buy.address]
        const fees = [first.fee, second.fee]
        routes.push({ venue: "uniswap-v3", tokens, fees, path: encodeV3Path(tokens, fees) })
      }
    }
  }
  return routes.slice(0, MAX_ROUTES)
}

/** A route's output for `amountIn` by its venue's quoter; null when the chain has no quoter for it or the read fails. */
async function quoteRoute(
  reads: Pick<RouterReads, "readContract">,
  config: Pick<UniswapSwapConfig, "v4Quoter" | "v3Quoter">,
  route: UniswapRoute,
  amountIn: bigint,
): Promise<bigint | null> {
  try {
    if (route.venue === "uniswap-v4") {
      if (!config.v4Quoter) return null
      const [amountOut] = (await reads.readContract({
        address: config.v4Quoter,
        abi: V4_QUOTER_ABI,
        functionName: "quoteExactInput",
        args: [{ exactCurrency: route.currencyIn, path: route.path, exactAmount: amountIn }],
      })) as readonly [bigint, bigint]
      return amountOut > 0n ? amountOut : null
    }
    if (!config.v3Quoter) return null
    const [amountOut] = (await reads.readContract({
      address: config.v3Quoter,
      abi: QUOTER_V2_ABI,
      functionName: "quoteExactInput",
      args: [route.path, amountIn],
    })) as readonly [bigint, ...unknown[]]
    return amountOut > 0n ? amountOut : null
  } catch {
    // No liquidity on that route for the amount: the quoter reverts.
    return null
  }
}

/** `value` less `bps` basis points, rounded down. */
const lessBps = (value: bigint, bps: number) => (value * BigInt(10_000 - bps)) / 10_000n

function emptyQuote(request: SwapQuoteRequest, now: number, status: SwapQuote["status"]): SwapQuote {
  return {
    id: `quote-${request.inputAssetId}-${request.outputAssetId}-${now}`,
    status,
    provider: UNISWAP_PROVIDER_NAME,
    chainId: request.chainId,
    inputAssetId: request.inputAssetId,
    outputAssetId: request.outputAssetId,
    inputAmount: request.inputAmount,
    estimatedOutputAmount: 0,
    minimumOutputAmount: 0,
    exchangeRate: 0,
    feeAmount: 0,
    feeBps: 0,
    priceImpactPct: 0,
    slippageBps: request.slippageBps,
    networkFeeUsd: 0,
    expiresAt: now,
    createdAt: now,
    route: [],
    ...(status === "unsupported" ? { rejectionReason: "unsupported_pair" as const } : {}),
  }
}

/** The symbols a route passes through, for the record ("USDC → GHO" or "ETH → USDC → GHO"). */
function routeSymbols(order: UniswapOrderQuote, symbolOf: (address: Address) => string | undefined): string[] {
  const middle =
    order.route.venue === "uniswap-v4"
      ? order.route.path.slice(0, -1).map((hop) => hop.intermediateCurrency)
      : order.route.tokens.slice(1, -1)
  return [order.sell.symbol, ...middle.map((address) => symbolOf(address) ?? address), order.buy.symbol]
}

export function createUniswapSwapProvider(
  config: UniswapSwapConfig,
  reads: Pick<RouterReads, "readContract">,
  clock: () => number = Date.now,
  symbolOf: (address: Address) => string | undefined = () => undefined,
): UniswapSwapProvider {
  const kept = new Map<string, UniswapOrderQuote>()
  let sequence = 0
  return {
    id: "uniswap",
    name: UNISWAP_PROVIDER_NAME,
    orderQuote: (quoteId) => kept.get(quoteId),
    async quote(request) {
      const now = clock()
      const sell = config.token(request.inputAssetId)
      const buy = config.token(request.outputAssetId)
      if (request.chainId !== config.chainId || !uniswapSwapsOn(config.chainId) || !sell || !buy) {
        return emptyQuote(request, now, "unsupported")
      }
      if (same(sell.address, buy.address)) return emptyQuote(request, now, "unsupported")
      const amountIn = toUnits(request.inputAmount, sell.decimals)
      if (amountIn === 0n) return emptyQuote(request, now, "idle")
      const bestRoute = async (from: UniswapToken) => {
        const routes = uniswapRoutes(config.pools, from, buy)
        const quoted = await Promise.all(routes.map(async (route) => ({ route, amountOut: await quoteRoute(reads, config, route, amountIn) })))
        return quoted.reduce<{ route: UniswapRoute; amountOut: bigint } | null>(
          (winner, entry) =>
            entry.amountOut !== null && (!winner || entry.amountOut > winner.amountOut)
              ? { route: entry.route, amountOut: entry.amountOut }
              : winner,
          null,
        )
      }
      let best = await bestRoute(sell)
      let soldToken = sell
      let wrap = false
      // No pool trades native ETH itself: sell the chain's WETH, wrapped in the same batch.
      const weth = sell.isNative ? config.token("weth") : null
      let keeperFill = false
      if (!best && weth && !weth.isNative && !same(weth.address, buy.address)) {
        const viaWeth = await bestRoute(weth)
        if (viaWeth && (await canWrap(reads, weth.address))) {
          best = viaWeth
          soldToken = weth
          wrap = true
        } else if (viaWeth && config.ethFillKeeper) {
          // #4: the test WETH has no deposit(); the keeper fills the sell from its stock at this route's price.
          best = viaWeth
          soldToken = weth
          keeperFill = true
        }
      }
      if (!best) return emptyQuote(request, now, "unsupported")

      // The keeper pays the route's price with no front-end fee taken on chain.
      const fee = keeperFill ? null : config.fee()
      const feeBps = fee?.bips ?? 0
      const minAmountOut = lessBps(best.amountOut, request.slippageBps)
      const order: UniswapOrderQuote = {
        route: best.route,
        sell: soldToken,
        buy,
        ...(wrap ? { wrap: true } : {}),
        ...(keeperFill ? { keeperFill: true } : {}),
        amountIn,
        amountOut: best.amountOut,
        minAmountOut,
        minReceived: lessBps(minAmountOut, feeBps),
        fee,
      }
      const id = `uniswap-${request.inputAssetId}-${request.outputAssetId}-${now}-${++sequence}`
      kept.set(id, order)
      if (kept.size > KEPT_QUOTES) kept.delete(kept.keys().next().value!)
      const out = Number(formatUnits(lessBps(best.amountOut, feeBps), buy.decimals))
      return {
        id,
        status: "valid",
        provider: UNISWAP_PROVIDER_NAME,
        chainId: request.chainId,
        inputAssetId: request.inputAssetId,
        outputAssetId: request.outputAssetId,
        inputAmount: request.inputAmount,
        estimatedOutputAmount: out,
        minimumOutputAmount: Number(formatUnits(order.minReceived, buy.decimals)),
        exchangeRate: request.inputAmount > 0 ? out / request.inputAmount : 0,
        // The app reads the fee in the input token, as for CoW: the same share of the amount sold.
        feeAmount: (request.inputAmount * feeBps) / 10_000,
        feeBps,
        // Quotes carry no market price; the Swap page measures the impact against USD prices.
        priceImpactPct: 0,
        slippageBps: request.slippageBps,
        networkFeeUsd: 0,
        expiresAt: now + UNISWAP_QUOTE_DISPLAY_SECONDS * 1000,
        createdAt: now,
        route: routeSymbols(order, symbolOf),
      }
    },
  }
}
